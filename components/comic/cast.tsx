import * as React from "react";

/**
 * The comic-book look's cast: seven original characters, each standing for one part of your
 * money and drawn from its figures. Decorative (`aria-hidden`): whatever a pose says, the
 * text beside it says too.
 *
 * The heroes: Captain Oink (net worth), The Compounder (savings), Ticker (investments),
 * Terra Plot (real estate). The villains: The Loan, Swipe (credit cards), The Drip
 * (subscriptions).
 *
 * Fixed colours, unlike the rest of the app: these are illustrations, like the logos, and
 * a character looks the same by day and by night.
 */
const INK = "#0e0f0c";

function Art({ box, width, className, children }: { box: string; width: number; className?: string; children: React.ReactNode }) {
  const [, , w, h] = box.split(" ").map(Number);
  return (
    <svg
      aria-hidden
      viewBox={box}
      width={Math.round(width)}
      height={Math.round((width * h) / w)}
      fill="none"
      stroke={INK}
      strokeWidth={5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ maxWidth: "100%", flex: "none", overflow: "visible" }}
    >
      {children}
    </svg>
  );
}

const Dot = ({ x, y, r = 5, fill = INK }: { x: number; y: number; r?: number; fill?: string }) => (
  <circle cx={x} cy={y} r={r} fill={fill} stroke="none" />
);

function Eye({ x, y, rx, ry, dx = 2, dy = 2, r = 5 }: { x: number; y: number; rx: number; ry: number; dx?: number; dy?: number; r?: number }) {
  return (
    <>
      <ellipse cx={x} cy={y} rx={rx} ry={ry} fill="#fff" />
      <Dot x={x + dx} y={y + dy} r={r} />
      <Dot x={x + dx + 1.5} y={y + dy - 2} r={r * 0.32} fill="#fff" />
    </>
  );
}

/** A coloured stroke with an ink outline: tails, chains, tongues. */
const Tube = ({ d, fill, w }: { d: string; fill: string; w: number }) => (
  <>
    <path d={d} strokeWidth={w + 10} />
    <path d={d} stroke={fill} strokeWidth={w} />
  </>
);

/** The ₫ sign, drawn, so it doesn't depend on a font. */
const Dong = ({ x, y, s = 1, stroke = INK }: { x: number; y: number; s?: number; stroke?: string }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`} strokeWidth={3.2} stroke={stroke}>
    <circle cx={-1.5} cy={2} r={4.5} />
    <path d="M3-8v14.5M-1-4.5h8M-6 10.5h10" />
  </g>
);

const Zzz = ({ d }: { d: string }) => <path d={d} strokeWidth={4.5} style={{ stroke: "var(--foreground)" }} />;

/** Net worth. He sweats on a day it fell, but he keeps flying. */
export function CaptainOink({ width, worried = false }: { width: number; worried?: boolean }) {
  return (
    <Art box="-68 0 212 112" width={width}>
      <g strokeWidth={4}>
        <path d="M70 28C30 4-10 26-62 8q10 20-2 34q18 2 14 22C-10 70 20 62 58 46z" fill="#ff5a4f" />
        <path d="M52 34C20 34-10 44-44 42M50 42C24 50-6 56-34 58" strokeWidth={3} />
        <path d="M34 74L-2 84q-9 4-6 11q3 7 12 4L48 86zM90 74h42q9 0 9 7t-9 7L86 88z" fill="#f59d62" />
        <circle cx={50} cy={19} r={14} fill="#ffd11a" />
        <path d="M50 12v9" strokeWidth={3.5} />
        <path d="M17 52C4 46 0 60 9 62S14 46 4 45" />
        <path d="M62 24C34 24 15 38 15 57s19 33 47 33 48-13 48-33S90 24 62 24z" fill="#ffc091" />
        <path d="M20 68q38 22 84 2q-12 18-42 18t-42-20z" fill="#f59d62" stroke="none" />
        <path d="M38 30q12-6 24-6" strokeWidth={7} />
        <path d="M66 27q-3-18 10-19q12 6 10 20z" fill="#f59d62" />
        <path d="M68 41Q88 24 110 36q6 9 0 17q-20 10-38 2q-6-6-4-14z" fill="#d42f2a" />
        <Eye x={82} y={45} rx={9} ry={11} dx={3} r={4.5} />
        <Eye x={99} y={45} rx={8} ry={10} dx={3} r={4.5} />
        <ellipse cx={112} cy={60} rx={11} ry={10} fill="#f59d62" />
        <path d="M109 58v4M115 58v4" strokeWidth={3.5} />
        <ellipse cx={74} cy={63} rx={7} ry={4.5} fill="#ff8f7a" stroke="none" />
        {worried ? (
          <>
            <path d="M86 75q8-8 16-2" />
            <path d="M72 31l12-5M94 25l10 5" strokeWidth={3.5} />
            <path d="M64 28q-8 11 0 13q8-2 0-13z" fill="#7bd9ff" strokeWidth={3} />
          </>
        ) : (
          <path d="M84 67q9 11 19 5" />
        )}
        <path d="M72 82L122 80q9 0 9 8t-9 8L76 96z" fill="#ffc091" />
        <path d="M73 87l3 5" stroke="#ffc091" strokeWidth={9} />
        <circle cx={42} cy={62} r={14} fill="#ffd11a" strokeWidth={3.5} />
        <Dong x={42} y={60.5} s={0.95} />
      </g>
    </Art>
  );
}

/** Savings. The fuller the goal, the more rings on his shell (2 to 6). */
export function Compounder({ width, rings }: { width: number; rings: number }) {
  return (
    <Art box="0 30 264 182" width={width}>
      <path d="M28 168q-20 2-24 16q18 6 34-6M56 164v34q0 8 8 8h22q8 0 8-8v-34zM146 164v34q0 8 8 8h22q8 0 8-8v-34zM188 168c26 2 34-18 34-42l-22-14c-4 18-12 26-26 28z" fill="#a9d18a" />
      <path d="M66 206v-8M76 206v-8M156 206v-8M166 206v-8" strokeWidth={3.5} />
      <path d="M186 150q26 10 42-8q8 12 0 22q-22 14-48 4zM196 166l-8 30l16-8l10 12l2-34z" fill="#4aa8e0" />
      <path d="M186 88c0-26 18-38 38-36s34 18 32 40s-20 32-38 32s-32-12-32-36z" fill="#a9d18a" />
      <path d="M226 116q6 26 22 26q-2-10 4-32z" fill="#fff" />
      <path d="M224 106q14 8 27-3" />
      <Eye x={214} y={86} rx={13} ry={14} dx={3} r={4.5} />
      <Eye x={242} y={86} rx={11} ry={13} dx={3} r={4.5} />
      <path d="M200 84h-10" strokeWidth={4} />
      <Tube d="M200 66q12-12 26-2M234 63q12-6 20 6" fill="#fff" w={4} />
      {Array.from({ length: rings }, (_, k) => {
        const s = 1 - (k * 0.86) / rings;
        const [l, r, top] = [118 - 92 * s, 118 + 92 * s, 158 - 128 * s];
        const fill = k === rings - 1 ? "#ffd11a" : k % 2 ? "#c8f3a9" : "#6cc23a";
        return <path key={k} d={`M${l} 158C${l} ${top} ${r} ${top} ${r} 158z`} fill={fill} />;
      })}
      <rect x={16} y={150} width={204} height={22} rx={11} fill="#e0b65c" />
    </Art>
  );
}

/** Investments and the market news. His tail is a price line: up and green, or down and red. */
export function Ticker({ width, up }: { width: number; up: boolean }) {
  return (
    <Art box="-6 -14 256 228" width={width}>
      {up ? (
        <>
          <path d="M4 34q-6-14 2-28M70 0q-8-8-18-8M128 0q10 8 12 20" strokeWidth={4} style={{ stroke: "var(--foreground)" }} />
          <Tube d="M92 146L64 152L66 174L36 176L36 198L10 202" fill="#6cc23a" w={12} />
          <path d="M116 104C92 40 56 14 14 10C14 62 50 104 104 124z" fill="#cdf0ff" />
          <path d="M34 34q26 34 62 62M20 58q22 26 52 40" strokeWidth={3.5} />
        </>
      ) : (
        <>
          <path d="M206 22q-9 14 0 17q9-3 0-17z" fill="#7bd9ff" strokeWidth={4} />
          <Tube d="M92 146L62 142L58 166L30 166L24 190L2 192" fill="#ff5a4f" w={12} />
          <path d="M112 112C76 104 42 118 26 152C62 164 96 152 118 130z" fill="#cdf0ff" />
        </>
      )}
      <path d="M126 152l-6 20M140 148v22" strokeWidth={4.5} />
      <path d="M146 72C110 84 82 116 78 150C120 166 176 144 186 100z" fill="#38b6ee" />
      <circle cx={160} cy={72} r={35} fill="#38b6ee" />
      <path d="M134 100q28 16 54-6q0 34-34 48q-22-14-20-42z" fill="#ffd11a" />
      <path d="M144 118l8-8l8 10l12-14" strokeWidth={4} />
      <path d="M126 60q8-30 38-26l-4 14q-20-2-26 16z" fill="#d42f2a" />
      {up ? (
        <>
          <path d="M138 108C146 58 122 18 92 2C76 46 88 92 122 122z" fill="#fff" />
          <path d="M100 26q2 44 24 74M116 34q8 30 12 54" strokeWidth={3.5} />
          <path d="M192 58L246 38Q226 66 194 78z" fill="#ffa15c" />
          <path d="M194 69L232 50" strokeWidth={3.5} />
          <Eye x={172} y={66} rx={13} ry={15} dx={4} dy={1} r={5.5} />
          <path d="M178 96q10 2 14-6" />
        </>
      ) : (
        <>
          <path d="M132 112C104 122 84 150 88 186C122 178 142 152 144 124z" fill="#fff" />
          <path d="M124 130q-20 16-24 38" strokeWidth={3.5} />
          <path d="M190 72L236 108Q204 104 184 90z" fill="#ffa15c" />
          <path d="M188 82L220 100" strokeWidth={3.5} />
          <Eye x={172} y={68} rx={13} ry={15} dy={6} />
          <path d="M156 50l22-8" />
        </>
      )}
    </Art>
  );
}

const House = ({ x, y, s = 1, roof }: { x: number; y: number; s?: number; roof: string }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path d="M-16 0v-22h32V0z" fill="#fff" />
    <path d="M-23-20L0-42L23-20z" fill={roof} />
    <path d="M-5 0v-12H5V0z" fill="#ffd11a" strokeWidth={4} />
  </g>
);

/** Real estate. Awake while you hold land, asleep while you don't. */
export function TerraPlot({ width, awake }: { width: number; awake: boolean }) {
  return (
    <Art box="0 -2 266 236" width={width}>
      <House x={92} y={64} roof="#ff9a9d" />
      <House x={168} y={62} s={0.86} roof="#7bd9ff" />
      <path d="M130 60V34" strokeWidth={7} />
      <circle cx={130} cy={26} r={17} fill="#4fa52a" />
      <path d="M34 230C18 130 60 56 130 56S242 130 226 230z" fill="#c98a52" />
      <path d="M31 188q50 18 100 4t98-2l-2 40H33z" fill="#a8683a" />
      <path d="M70 212h10M112 218h12M168 210h12M196 220h8" />
      <path d="M44 128C56 80 90 54 130 54s76 26 88 74q-12 12-22-4q-10 14-22-2q-10-22-22-24t-22 4t-22-4t-22 24q-12 16-22 2q-10 16-20 4z" fill="#9fe870" />
      <path d="M50 134C14 144 2 194 22 218q14 12 28 0C60 196 64 164 64 146z" fill="#b9743f" />
      {awake ? (
        <>
          <path d="M206 146C232 142 236 122 226 102q-6-14 6-18q18-4 26 16c12 34-8 74-42 82z" fill="#b9743f" />
          <path d="M232 70c-16-20-24-30-24-42a24 24 0 0 1 48 0c0 12-8 22-24 42z" fill="#ff5a4f" />
          <circle cx={232} cy={28} r={9} fill="#fff" />
          <Eye x={108} y={122} rx={13} ry={15} dx={1} r={5.5} />
          <Eye x={152} y={122} rx={13} ry={15} dx={-1} r={5.5} />
          <path d="M112 150q18 16 36 0" />
        </>
      ) : (
        <>
          <path d="M210 134C246 144 258 194 238 218q-14 12-28 0C200 196 196 164 196 146z" fill="#b9743f" />
          <Zzz d="M206 40h18l-18 20h18M232 12h14l-14 16h14" />
          <path d="M96 122q12 10 24 0M140 122q12 10 24 0M122 152q8 5 16 0" />
        </>
      )}
      <ellipse cx={88} cy={146} rx={9} ry={6} fill="#ff8f7a" stroke="none" />
      <ellipse cx={172} cy={146} rx={9} ry={6} fill="#ff8f7a" stroke="none" />
    </Art>
  );
}

/** Loans: an iron scale weight. Draw him smaller as you repay; he's nervous near the end. */
export function TheLoan({ width, worried = false }: { width: number; worried?: boolean }) {
  const handle = "M104 66a26 26 0 1 1 52 0";
  return (
    <Art box="0 24 272 220" width={width}>
      <path d="M84 212v14q-14 0-20 12h46v-26zM176 212v14q14 0 20 12h-46v-26z" fill="#3d4654" />
      <Tube d={handle} fill="#8593a8" w={12} />
      <path d="M88 64h84q9 0 12 9l36 134q3 11-9 11H49q-12 0-9-11L76 73q3-9 12-9z" fill="#5f6f87" />
      <path d="M45 188h170l6 22q0 8-10 8H49q-12 0-9-11z" fill="#3d4654" stroke="none" />
      <path d="M88 64h84q9 0 12 9l36 134q3 11-9 11H49q-12 0-9-11L76 73q3-9 12-9z" />
      <path d="M84 84l-10 38" stroke="#b9c6d8" strokeWidth={8} />
      <Dong x={130} y={204} s={0.9} stroke="#ffd11a" />
      <path d="M58 134C22 134 6 158 12 184q4 18 24 14q16-6 10-22q0-8 8-12z" fill="#5f6f87" />
      <g transform="rotate(8 232 138)">
        <path d="M208 96h50v70q-12 8-25 0t-25 0z" fill="#fff" />
        <path d="M218 112h30M218 124h30M218 136h18" strokeWidth={4} />
      </g>
      <path d="M202 134C222 130 236 134 244 146q8 16-6 24q-14 6-24-8z" fill="#5f6f87" />
      {worried ? (
        <>
          <Eye x={108} y={130} rx={15} ry={18} dx={0} dy={4} />
          <Eye x={152} y={130} rx={15} ry={18} dx={0} dy={4} />
          <path d="M88 106l22-8M172 106l-22-8M106 170q6-9 12 0t12 0t12 0t12 0" />
          <path d="M206 74q-10 16 0 19q10-3 0-19z" fill="#7bd9ff" strokeWidth={4} />
        </>
      ) : (
        <>
          <path d="M78 112L116 122L112 142Q90 146 80 132zM182 112L144 122L148 142Q170 146 180 132z" fill="#ffd11a" />
          <Dot x={103} y={132} />
          <Dot x={157} y={132} />
          <path d="M72 104L118 118M188 104L142 118" strokeWidth={9} />
          <path d="M98 172q32-16 64 0" />
          <path d="M106 168l4 12l8-15z" fill="#fff" strokeWidth={4} />
        </>
      )}
    </Art>
  );
}

const Plastic = ({ x, y, turn, fill }: { x: number; y: number; turn: number; fill: string }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <rect x={-24} y={-34} width={48} height={66} rx={7} fill={fill} />
    <path d="M-24-18h48" strokeWidth={9} />
  </g>
);

/** Credit cards: a chameleon who turns red, with one more card on his back, near the limit. */
export function Swipe({ width, red }: { width: number; red: boolean }) {
  const [skin, shade] = red ? ["#ff8a6b", "#e0563a"] : ["#b79cff", "#8f6be8"];
  return (
    <Art box="0 22 312 194" width={width}>
      <Tube d="M10 206h262" fill="#b9743f" w={7} />
      <Plastic x={76} y={92} turn={-34} fill="#7bd9ff" />
      <Plastic x={108} y={70} turn={-16} fill="#ffd11a" />
      <Plastic x={144} y={64} turn={2} fill="#ff9a9d" />
      {red && <Plastic x={174} y={72} turn={18} fill="#9fe870" />}
      <Tube d="M70 146C26 138 6 164 18 184C30 200 58 192 54 174C50 164 38 166 38 174" fill={skin} w={17} />
      <path d="M84 160l-8 38h26l6-30zM156 160l4 38h26l-6-40z" fill={shade} />
      <path d="M60 150C64 96 110 78 150 82C176 84 186 96 190 112L186 158C150 178 90 180 60 150z" fill={skin} />
      <path d="M66 128Q120 100 186 126l-1 17Q120 120 62 146z" fill={INK} stroke="none" />
      <rect x={98} y={140} width={28} height={21} rx={4} fill="#ffd11a" strokeWidth={4} />
      <path d="M98 150h28M112 140v21" strokeWidth={3} />
      <path d="M104 164l-4 36h26l2-34zM170 156l12 44h26l-12-48zM172 96C178 58 214 46 236 78L262 118Q264 140 236 144C204 152 170 140 172 96z" fill={skin} />
      <path d="M186 66Q198 30 224 58" fill={shade} />
      <path d="M206 128q28 6 54-8" />
      <circle cx={214} cy={94} r={21} fill={shade} />
      <Eye x={217} y={94} rx={13} ry={13} dx={4} dy={1} />
      <path d="M196 82h32" strokeWidth={7} />
      <Tube d="M252 126C282 132 292 110 288 84" fill="#ff6a8a" w={6} />
      <circle cx={288} cy={66} r={19} fill="#ffd11a" />
      <Dong x={288} y={64} s={1.1} />
    </Art>
  );
}

/** Subscriptions: a tap. Shut off and asleep, dripping, or running. */
export function TheDrip({ width, flow }: { width: number; flow: "off" | "drip" | "stream" }) {
  return (
    <Art box="0 16 262 232" width={width}>
      <rect x={6} y={74} width={24} height={82} rx={6} fill="#8b929c" />
      <path d="M28 88h26v54H28z" fill="#c9d1da" />
      <rect x={84} y={44} width={20} height={36} fill="#8b929c" />
      <rect x={38} y={26} width={112} height={24} rx={12} fill="#ff5a4f" />
      <circle cx={94} cy={38} r={17} fill="#ffd11a" />
      <path d="M48 78h78c46 0 70 26 70 66v20h-48v-8c0-10-6-14-16-14v16H48q-8 0-8-8V86q0-8 8-8z" fill="#c9d1da" />
      <path d="M44 146h84v8H48q-4 0-4-8z" fill="#8b929c" stroke="none" />
      <rect x={140} y={156} width={64} height={18} rx={7} fill="#8b929c" />
      {flow === "off" ? (
        <>
          <path d="M66 118q11 9 22 0M100 118q11 9 22 0M84 142q8 5 16 0" />
          <Zzz d="M150 58h16l-16 18h16M176 32h13l-13 15h13" />
        </>
      ) : (
        <>
          <Eye x={78} y={112} rx={14} ry={15} dx={4} dy={3} />
          <Eye x={110} y={112} rx={14} ry={15} dx={4} dy={3} />
          <path d="M62 104h32M94 104h33" strokeWidth={9} />
          <path d="M80 141q22 12 42-7" />
        </>
      )}
      {flow === "drip" && (
        <>
          <path d="M172 175c-11 16-15 22-15 30a15 15 0 0 0 30 0c0-8-4-14-15-30z" fill="#4aa8e0" />
          <path d="M120 236q52-20 104 0q-52 14-104 0z" fill="#7bd9ff" />
        </>
      )}
      {flow === "stream" && (
        <>
          <path d="M150 172q-6 34 2 62h42q8-30 2-62z" fill="#4aa8e0" />
          <path d="M164 184v40M182 188v30" stroke="#fff" strokeWidth={4} />
          <path d="M62 236q110-34 196 0q-90 20-196 0z" fill="#7bd9ff" />
          <circle cx={100} cy={232} r={10} fill="#ffd11a" />
          <circle cx={226} cy={230} r={10} fill="#ffd11a" />
        </>
      )}
    </Art>
  );
}

/** A sinking fund: a jar filled to its progress (0 to 1). Not one of the cast. */
export function Jar({ width, progress }: { width: number; progress: number }) {
  const clip = React.useId();
  const glass = "M14 22q-6 6-6 14v44q0 12 12 12h40q12 0 12-12V36q0-8-6-14z";
  return (
    <Art box="0 4 80 92" width={width}>
      <g strokeWidth={4}>
        <path d={glass} fill="#eaf8ff" />
        <clipPath id={clip}>
          <path d={glass} />
        </clipPath>
        <g clipPath={`url(#${clip})`}>
          <path d={`M0 ${88 - Math.min(1, Math.max(0, progress)) * 62}q10-6 20 0t20 0t20 0t20 0v80H0z`} fill="#ffd11a" />
        </g>
        <path d={glass} />
        <rect x={12} y={8} width={56} height={14} rx={6} fill="#ffc091" />
        <path d="M18 40v18" stroke="#fff" strokeWidth={5} />
      </g>
    </Art>
  );
}
