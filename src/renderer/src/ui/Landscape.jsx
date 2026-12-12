import { useId } from "react";

// A small, theme-aware book illustration. Each copy owns its own hatch pattern.
export default function Landscape() {
  const hatch = useId();
  return <svg className="jiva-landscape" viewBox="0 0 360 124" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse">
        <path d="M-1 1 1-1M0 4 4 0M3 5 5 3" stroke="currentColor" strokeWidth=".8" />
      </pattern>
    </defs>
    <circle cx="222" cy="46" r="33" fill="var(--rail-accent)" />
    <g stroke="currentColor" strokeLinecap="round">
      <path opacity=".34" d="M114 44h48m-33-5h18m119-11h26m-19 5h36M37 75h31m-17-5h8" />
      <path strokeWidth="1.6" d="M145 24q5-1 8 4 2-7 9-9m5 14q3-2 6 1 1-5 6-6m-56 2q4-2 7 1 2-4 6-5" />
    </g>
    <path d="M45 98 81 80l10 1 34-19 12 4 26-13 11 4 9-3 40 22 26-13 7 2 26-14 17 9 9-2 25 16 12 24Z" fill="var(--accent-soft)" />
    <path d="M45 98 81 80l10 1 34-19 12 4 26-13 11 4 9-3 40 22 26-13 7 2 26-14 17 9 9-2 25 16" stroke="currentColor" opacity=".45" />
    <path d="m163 53-17 17-31 13 27 3 29-26 3-3Zm119-2-24 24-20 9 36-7 14-22Z" fill={`url(#${hatch})`} opacity=".44" />
    <path d="M31 102q61-28 91-27c39 0 54 8 83 11 62 5 86-33 135-6l10 27H31Z" fill="var(--panel)" />
    <path d="M31 102q61-28 91-27c39 0 54 8 83 11 62 5 86-33 135-6l10 27H31Z" fill="currentColor" opacity=".21" />
    <path d="M4 112q42-4 73-15c46-18 85-13 142 2 52 14 76 5 126 10l-1 6H4Z" fill="var(--panel)" />
    <path d="M4 112q42-4 73-15c46-18 85-13 142 2 52 14 76 5 126 10" stroke="currentColor" />
    <path d="M27 111q36-4 67-15c35-11 71-6 103 2l-29 1-39 12Z" fill={`url(#${hatch})`} opacity=".7" />
    <path fill="currentColor" d="M100 115c63-3 99-25 151-21 39 2 69 14 106 21Z" />
    <g fill="currentColor">
      {[[252, 96, .46], [265, 97, .7], [284, 101, 1], [302, 105, .75], [317, 108, .44]].map(([x, y, scale]) =>
        <path key={x} transform={`translate(${x} ${y}) scale(${scale})`}
          d="M-1 0v-12l-12 3 8-13-6 2 7-12-5 2 6-12-4 2 7-22 7 22-4-2 6 12-5-2 7 12-6-2 8 13-12-3V0Z" />)}
    </g>
    <path stroke="currentColor" strokeLinecap="round" d="M2 115h350m-318 5h70m116 0h93" opacity=".55" />
  </svg>;
}
