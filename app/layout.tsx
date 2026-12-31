import type { Metadata, Viewport } from 'next';
import { Bangers, Figtree, Grandstander, Inter, Shantell_Sans } from 'next/font/google';
import { cookies } from 'next/headers';
import { Toaster } from '@/components/ui/sonner';
import { ChatWindow } from '@/components/chat-window';
import { Nav } from '@/components/nav';
import { PullToRefresh } from '@/components/pull-to-refresh';
import { InkDefs } from '@/components/comic/ink';
import { NavProgress } from '@/components/nav-progress';
import { ThemeProvider } from '@/components/theme-provider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SafeAreaDebug } from '@/components/safe-area-debug';
import { NAV_PREF_SCRIPT } from '@/lib/nav-layout';
import { LOOK_COOKIE, parseLook } from '@/lib/look';
import { MASK_PREF_SCRIPT } from '@/lib/mask';
import { connection } from 'next/server';
import { TableConfigProvider } from '@/components/table-config';
import * as db from '@/lib/db';
import './globals.css';
import './comic.css';

// The Wise pairing: Inter for everything, figures included (with tabular numerals, see
// `.font-mono` in globals.css), and a heavy display face for the brand moments only, which
// here means page titles, the wordmark and the net-worth figure.
//
// `opsz` matters: the design loads Inter's full variable font, whose optical-size axis
// switches large text (24px figures, the net-worth hero) to the tighter "Display" cut.
// Without the axis every size renders in the text cut and looks loose next to the design.
const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin', 'vietnamese'],
  axes: ['opsz'],
});

// The display face. Wise's own Wise Sans is proprietary, and the "Sans" file shipped with
// the design is a plain Helvetica-style bold, too thin for Wise's chunky display voice.
// Figtree at 900 is the nearest free match: heavy, friendly, with a tight fit.
// Figtree has no ₫, so the automatic Arial fallback is switched off. That way the dong
// sign falls through to Inter at 900 (the next face in `--font-display`) and stays as heavy
// as the digits beside it instead of dropping to a light Arial glyph.
const display = Figtree({
  variable: '--font-wise',
  subsets: ['latin', 'latin-ext'],
  weight: '900',
  adjustFontFallback: false,
  fallback: [],
});

// The comic-book look's three faces (`app/comic.css`): lettering, words, and figures. Figures
// get their own because a 7 in the lettering reads as a 1. Not preloaded, so the classic
// look never downloads them.
const comicLettering = Bangers({
  variable: '--font-comic-lettering',
  subsets: ['latin', 'vietnamese'],
  weight: '400',
  preload: false,
});
const comicWords = Shantell_Sans({
  variable: '--font-comic-words',
  subsets: ['latin', 'vietnamese'],
  style: ['normal', 'italic'],
  preload: false,
});
const comicFigures = Grandstander({
  variable: '--font-comic-figures',
  subsets: ['latin', 'vietnamese'],
  style: ['normal', 'italic'],
  preload: false,
});

export const metadata: Metadata = {
  title: 'Netlens',
  description: 'Netlens tracking and visualization',
  // Launch standalone (no Safari chrome) when added to the iOS Home Screen.
  appleWebApp: {
    capable: true,
    title: 'Netlens',
    statusBarStyle: 'default',
  },
};

export const viewport: Viewport = {
  // Extend under the system UI so we control the safe areas ourselves — required for
  // env(safe-area-inset-*) to report the iPhone notch/home-indicator AND the window
  // controls (traffic lights) that iPadOS 26 overlays on a windowed/split web app.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#e8ebe6' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0f0c' },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Every table's saved layout, one `meta` read, so tables render in it from the first paint.
  await connection();
  const [tableConfigs, cookieStore] = await Promise.all([db.tableConfigs(), cookies()]);
  const look = parseLook(cookieStore.get(LOOK_COOKIE)?.value);
  return (
    <html
      lang='en'
      suppressHydrationWarning
      data-look={look === 'comic' ? look : undefined}
      className={`${inter.variable} ${display.variable} ${comicLettering.variable} ${comicWords.variable} ${comicFigures.variable} h-full antialiased`}
    >
      <head>
        {/* Stamps the saved sidebar width on <html> before first paint — the rail is pure
            CSS keyed off `data-nav-collapsed`, so without this a collapsed rail would flash
            open on every load. Same trick next-themes uses for the theme class. */}
        <script dangerouslySetInnerHTML={{ __html: NAV_PREF_SCRIPT }} />
        {/* Same trick for "Hide amounts": with the mask on, the figures must never paint. */}
        <script dangerouslySetInnerHTML={{ __html: MASK_PREF_SCRIPT }} />
      </head>
      <body className='min-h-full flex flex-col'>
        <ThemeProvider>
          <TableConfigProvider configs={tableConfigs}>
            <TooltipProvider delay={200} closeDelay={0}>
              {process.env.NODE_ENV !== 'production' && <SafeAreaDebug />}
              {/* The blur "Hide amounts" puts on figures a chart draws in SVG (`app/globals.css`).
                  WebKit ignores `filter: blur()` on SVG text and only honours a reference to
                  an SVG filter, so the figures sat in the clear on every iPhone. Sized to zero
                  rather than `display: none`, which unhooks the reference in some engines. The
                  region is padded well past the label's box, or the blur is cut off square. */}
              <svg aria-hidden width='0' height='0' className='absolute'>
                <filter id='mask-blur' x='-50%' y='-150%' width='200%' height='400%'>
                  <feGaussianBlur stdDeviation='4' />
                </filter>
              </svg>
              {/* What the comic-book charts are printed with. */}
              {look === 'comic' && <InkDefs />}
              <Nav />
              {/* Mounted here rather than in the nav: the gesture belongs to the page, and
                  this is the one place every route passes through. */}
              <PullToRefresh />
              <NavProgress />
              {/* The design runs the page on the bare field — no artwork behind it. Depth is
                  the surface step from field to panel, so anything laid between the two would
                  only flatten it. */}
              <main className='relative z-10 mx-auto w-full max-w-[1200px] flex-1 pt-5 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:pt-6 pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] sm:pl-[max(1.625rem,env(safe-area-inset-left))] sm:pr-[max(1.625rem,env(safe-area-inset-right))] xl:max-w-[1400px] 2xl:max-w-[1640px]'>
                {children}
              </main>
              {/* Here so it stays open, with its conversation, from page to page. */}
              <ChatWindow />
              <Toaster position='top-center' />
            </TooltipProvider>
          </TableConfigProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
