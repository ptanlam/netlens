/**
 * Google Apps Script: read purchase confirmation emails and book them in Netlens. Paste into
 * script.google.com, set the two Script Properties below, run `installTrigger` once.
 *
 * - Fund buys (VPBankS, Dragon Capital): confirm the units of a buy already in Netlens
 *   (POST /api/fund-units).
 * - Crypto buys (Binance "Purchase Success"): book the buy, or give its exact coins to the
 *   recurring rule's run already there (POST /api/crypto-buys). Run `backfillBinance` once to
 *   book the receipts from before the script was installed.
 *
 * For another sender, add a branch to `parse()` and its sender to `CONFIG.senders`.
 *
 * Script Properties (Project Settings → Script Properties) — never in this file:
 *   CF_ACCESS_CLIENT_ID      the Access service token's Client ID
 *   CF_ACCESS_CLIENT_SECRET  the Access service token's Client Secret
 * Setup of that token: docs/CLOUDFLARE.md#the-fund-units-api
 */
const CONFIG = {
  url: 'https://netlens.lamphan.com/api/fund-units',
  cryptoUrl: 'https://netlens.lamphan.com/api/crypto-buys',
  // Only the confirmations: every sender mails other things too, and anything this matches
  // that `parse()` can't read is retried (and logged) every run for the whole 14 days.
  window: 'newer_than:14d',
  binance: '(from:binance.com subject:"Binance Purchase Success")',
  senders: [
    '(from:no-reply@vpbanks.com.vn "Khối lượng CCQ đã khớp")',
    '(from:no_reply_t@mkt.dragoncapital.com.vn subject:"Confirmation Of Subscription")',
  ],
  // Ticker → Netlens holding name, only for a ticker Netlens can't place by itself: it matches
  // a Crypto holding by its name ("BTC", "Bitcoin (BTC)") or its CoinGecko id ("bitcoin").
  cryptoHoldings: {
    // BTC: 'Bitcoin',
  },
  doneLabel: 'netlens-done',
};

function run() {
  // Tells Netlens this run happened, so its dashboard can warn when runs stop.
  post({ heartbeat: true, unread: sendAll(runQuery()) });
}

/** Run once by hand: books every Binance receipt of the last ~13 months. Safe to repeat,
 *  since Netlens books each Binance transaction id once. Check `dryRunBackfill` first. */
function backfillBinance() {
  sendAll(backfillQuery());
}

function runQuery() {
  return CONFIG.window + ' -label:' + CONFIG.doneLabel + ' {' + CONFIG.senders.concat(CONFIG.binance).join(' ') + '}';
}

function backfillQuery() {
  return 'newer_than:400d -label:' + CONFIG.doneLabel + ' ' + CONFIG.binance;
}

/** Send every order in the threads `query` finds; returns how many emails it couldn't read. */
function sendAll(query) {
  const props = PropertiesService.getScriptProperties();
  const label = GmailApp.getUserLabelByName(CONFIG.doneLabel) || GmailApp.createLabel(CONFIG.doneLabel);
  let unread = 0;
  // Oldest first (search gives newest first): an order without a date pairs with the oldest
  // awaiting buy, so the emails must be handled in the order the buys were made.
  for (const thread of GmailApp.search(query).reverse()) {
    let allDone = true;
    for (const message of thread.getMessages()) {
      const orders = parse(message.getFrom(), htmlToText(message.getBody()));
      // Unreadable: leave it for you (and a fixed `parse`) rather than file it away unseen.
      if (!orders.length) { console.warn('No order found in: ' + message.getSubject()); allDone = false; unread++; }
      // Each order is sent once, ever: the API pairs an order with the oldest awaiting buy, so
      // re-sending one (when its thread is retried for another email) would confirm the next.
      // shortcut: these keys are never pruned (~30 bytes each); fine for years of weekly buys.
      orders.forEach(function (order, i) {
        const key = 'sent:' + message.getId() + ':' + i;
        if (props.getProperty(key)) return;
        if (confirm(order)) props.setProperty(key, '1');
        else allDone = false;
      });
    }
    // A buy not found yet (not entered in Netlens, or its email came early) is retried next run.
    if (allDone) thread.addLabel(label);
  }
  return unread;
}

/**
 * An email's HTML as one line of text: tags out, entities decoded, whitespace collapsed.
 * Both senders' emails are HTML only, and Gmail's own plain-text rendering of them
 * (`getPlainBody`) is a layout neither the sender nor this script controls.
 */
function htmlToText(html) {
  return html
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(Number(d)); })
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ');
}

/** One email's text (see `htmlToText`) → the orders it confirms: fund units as
 *  [{ instrument, quantity, amount?, date? }], a crypto buy as [{ source, ref, asset, … }]. */
function parse(from, body) {
  // NFC so the accented labels below match however the mail encoded them.
  body = body.normalize('NFC');

  // The domain itself or a subdomain (ses., post., mgmt.), never "binance.com.evil.io".
  if (/[@.]binance\.com>?\s*$/i.test(from)) {
    // "Your purchase of 0.00155013 BTC is successful … Transaction ID: N0182… Date & Time:
    // 2026-12-07 06:07:17 (UTC+0) You paid: Amount: 2000000VND Exchange Rate: … Fee: 0VND
    // You received: Final Amount: 0.00155013BTC". "You paid" is what left your account, fee
    // and all, so it's the cost; the coins are what arrived. A buy paid in anything but ₫ is
    // sent anyway and refused by Netlens, which books ₫ only.
    if (!/Purchase Success/i.test(body) || !/is successful/i.test(body)) return [];
    const ref = (body.match(/Transaction ID\s*:\s*([A-Za-z0-9]+)/i) || [])[1];
    const when = body.match(/Date & Time\s*:\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)\s*\(UTC\s*(?:([+-])(\d{1,2})(?::?(\d{2}))?)?\)/i);
    const paid = body.match(/You paid\s*:\s*Amount\s*:\s*([\d,]+(?:\.\d+)?)\s*([A-Z]{3,5})\b/i);
    const got = body.match(/You received\s*:\s*Final Amount\s*:\s*([\d,]+(?:\.\d+)?)\s*([A-Z0-9]{2,15})\b/i);
    if (!ref || !when || !paid || !got) return [];
    const offset = when[3] ? when[3] + ('0' + when[4]).slice(-2) + ':' + (when[5] || '00') : '+00:00';
    const asset = got[2].toUpperCase();
    const order = {
      source: 'binance',
      ref: ref,
      asset: asset,
      time: when[1] + 'T' + (when[2].length === 5 ? when[2] + ':00' : when[2]) + offset,
      amount: enNumber(paid[1]),
      currency: paid[2].toUpperCase(),
      quantity: enNumber(got[1]),
    };
    if (CONFIG.cryptoHoldings[asset]) order.instrument = CONFIG.cryptoHoldings[asset];
    return [order];
  }

  if (/vpbanks\.com\.vn/i.test(from)) {
    // "…cho kỳ mua ngày 16/10/2026" is the buy's own date, the one Netlens has, so the order
    // pairs with exactly that buy. Labelled lines: "Mã CCQ: VCBF-TBF",
    // "Số tiền Mua CCQ: 1,000,000", "Khối lượng CCQ đã khớp: 26.67".
    if (!/Kết quả giao dịch\s*:\s*Thành công/i.test(body)) return [];
    const date = (body.match(/kỳ mua ngày\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1];
    const instrument = (body.match(/Mã CCQ\s*:\s*([A-Z0-9-]+)/i) || [])[1];
    const amount = (body.match(/Số tiền Mua CCQ\s*:\s*([\d,.]+)/i) || [])[1];
    const units = (body.match(/Khối lượng CCQ đã khớp\s*:\s*([\d,.]+)/i) || [])[1];
    if (!instrument || !units) return [];
    return [{
      instrument: instrument,
      quantity: enNumber(units),
      amount: amount ? enNumber(amount) : undefined,
      date: date ? isoDate(date) : undefined,
    }];
  }

  if (/dragoncapital\.com\.vn/i.test(from)) {
    // The fund is the end of the heading, "QUỸ ĐẦU TƯ CHỨNG KHOÁN NĂNG ĐỘNG DC - DCDS" (or
    // "… TRÁI PHIẾU DC - DCBF"), so any Dragon Capital fund reads the same. Only the heading is
    // searched: the address below it has its own " - ". No code there is unread, not a guess. Each
    // trade is a table row: trading date, registered amount, actual amount, NAV, units. That
    // date is the NAV date (T+1), not the buy's. The buy's date is the Order ID's first six
    // digits, YYMMDD ("261016…" for the 2026-10-16 buy), so the order pairs with
    // exactly that buy. An ID that doesn't start with a date is left unread, not guessed at.
    const heading = (body.match(/CONFIRMATION OF SUBSCRIPTION\s*(.*?)\s*Tên nhà đầu tư/i) || [])[1] || '';
    const instrument = (heading.match(/[-–—(]\s*([A-Z][A-Z0-9]+)\s*\)?$/) || [])[1];
    const id = body.match(/Order ID:\s*(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d+/);
    if (!instrument || !id) return [];
    const date = '20' + id[1] + '-' + id[2] + '-' + id[3];
    const num = '([\\d,]+(?:\\.\\d+)?)';
    const row = new RegExp('\\d{2}/\\d{2}/\\d{4}\\s+' + [num, num, num, num].join('\\s+'), 'g');
    return Array.from(body.matchAll(row), function (m) {
      return { instrument: instrument, amount: enNumber(m[1]), quantity: enNumber(m[4]), date: date };
    });
  }

  return [];
}

/** "9,000,000" → 9000000, "97.65" → 97.65: commas group thousands, the dot is the decimal. */
function enNumber(s) {
  return Number(s.replace(/,/g, ''));
}

/** "16/10/2026" → "2026-10-16". */
function isoDate(dmy) {
  const p = dmy.split('/');
  return p[2] + '-' + p[1] + '-' + p[0];
}

/** True when the order is settled: confirmed now, or nothing left to do for it. */
function confirm(order) {
  if (order.source) {
    // A crypto buy: 404/409 mean no holding (or two) fits its ticker yet, which you can fix,
    // so it's retried. 400 is a bad parse or a non-₫ buy; the same email won't read better.
    const status = post(order, CONFIG.cryptoUrl);
    return !(status === 404 || status === 409 || status >= 500);
  }
  const code = post(order);
  if (code === 200) return true;
  if (code === 404) return false;
  return true; // 400/409: a bad parse or already confirmed; retrying the same email won't help.
}

/** POST `body` to the API (`url`, else the fund-units one) and return the status code.
 *  Throws when Access turns the token away, which stops the run, and Apps Script then
 *  emails you that the trigger failed. */
function post(body, url) {
  const props = PropertiesService.getScriptProperties();
  const id = (props.getProperty('CF_ACCESS_CLIENT_ID') || '').trim();
  const secret = (props.getProperty('CF_ACCESS_CLIENT_SECRET') || '').trim();
  if (!id || !secret) throw new Error('Set the CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET Script Properties.');
  const res = UrlFetchApp.fetch(url || CONFIG.url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(body),
    headers: {
      'CF-Access-Client-Id': id,
      'CF-Access-Client-Secret': secret,
    },
    // A rejected token is a redirect to the Access login page: surface it, don't follow it.
    followRedirects: false,
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const location = res.getHeaders()['Location'] || res.getHeaders()['location'];
  console.log(code, JSON.stringify(body), location ? 'redirect to ' + location : res.getContentText().slice(0, 300));
  if (code === 302 || code === 401 || code === 403)
    // A redirect to the Access login page means the token wasn't accepted for this path: the
    // policy's action must be Service Auth (not Allow), on an Access app for this exact path.
    throw new Error('Cloudflare Access rejected the service token (' + code + '). See docs/CLOUDFLARE.md#the-fund-units-api.');
  return code;
}

/** Test: log what `run` would send from your real inbox, without sending or labelling. An
 *  email it can't read logs the start of its text, the text `parse` has to match. */
function dryRun(query) {
  for (const thread of GmailApp.search(typeof query === 'string' ? query : runQuery()).reverse()) {
    for (const message of thread.getMessages()) {
      const body = htmlToText(message.getBody());
      const orders = parse(message.getFrom(), body);
      console.log(message.getDate() + ' | ' + message.getSubject() + '\n' +
        (orders.length ? JSON.stringify(orders) : 'NO ORDER, text:\n' + body.slice(0, 2000)));
    }
  }
}

/** `dryRun` for what `backfillBinance` would send. */
function dryRunBackfill() {
  dryRun(backfillQuery());
}

/** Run once: checks the inbox every 15 minutes. */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(15).create();
}
