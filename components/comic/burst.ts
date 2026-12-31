/** The outline of an action burst, in a 200 × 120 box. */
export const BURST = (() => {
  const n = 28;
  return Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n - 0.2;
    const r = (i % 2 ? 0.8 : 1) * (1 - 0.09 * (((i * 3) % 4) / 3));
    return `${(100 + 97 * r * Math.sin(a)).toFixed(0)} ${(60 - 57 * r * Math.cos(a)).toFixed(0)}`;
  }).join("L");
})();

/** Fewer, longer points: legible at the size of a calendar square. */
export const POW =
  "81 5L108 21L140 9L145 31L184 32L166 52L195 66L161 76L171 98L133 94L119 115L92 99L60 111L55 89L16 88L34 68L5 54L39 44L29 22L67 26";
