import { useId } from "react";

/**
 * The Noteral app icon: a cream Newsreader "N" on the terracotta accent.
 * Same drawing as build/appicon.svg (without its outer margin and shadow),
 * so the title bar, splash and About match the installed app's icon. Below
 * 32 px it switches to a heavier, larger N that stays legible.
 */
const GLYPH = {
  regular: { d: "M226.9 95.8V1235.6L60 1312.1V1350H506.9L1268.1 301L1200.3 230.1V1254.2L1034.2 1309V1350H1458.5V1309L1306.9 1254.2V-11H1166.7L291.2 1208.2L332.8 1243V95.8L498.9 41V0H75.4V41Z", transform: "translate(182.2 614.7) scale(0.30272 -0.30272)" },
  small: { d: "M218.9 98.8V1231.5L52 1312V1350H550.8L1283.5 321.8L1207.3 265V1251.2L1044.5 1307.7V1350H1467.6V1307.7L1319.7 1251.2V-7.6H1138.2L284.9 1208.2L330.3 1242.4V98.8L493 42.2V0H71.1V42.2Z", transform: "translate(163.0 632.0) scale(0.32776 -0.32776)" },
};

export function AppMark({ size = 46, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  const glyph = size < 32 ? GLYPH.small : GLYPH.regular;
  return (
    <svg className={className ? `app-mark ${className}` : "app-mark"} width={size} height={size} viewBox="0 0 824 824" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c3624a" />
          <stop offset="1" stopColor="#9c4431" />
        </linearGradient>
        <linearGradient id={`${id}sheen`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.16" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}ink`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffaf5" />
          <stop offset="1" stopColor="#f6e6dc" />
        </linearGradient>
      </defs>
      <rect width="824" height="824" rx="185.4" fill={`url(#${id}bg)`} />
      <rect width="824" height="824" rx="185.4" fill={`url(#${id}sheen)`} />
      <rect x="1.5" y="1.5" width="821" height="821" rx="183.9" fill="none" stroke="#fff" strokeOpacity="0.14" strokeWidth="3" />
      <path transform={glyph.transform} d={glyph.d} fill={`url(#${id}ink)`} />
    </svg>
  );
}
