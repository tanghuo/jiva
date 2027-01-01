import { useId } from "react";

// Ink and paper share the palette of the active reading theme.
export default function StillLife() {
  const hatch = useId();
  return <svg className="desk-still-life" viewBox="0 0 280 148" aria-hidden="true" fill="none">
    <defs><pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse">
      <path d="M-1 1L1-1M0 4L4 0M3 5L5 3" stroke="currentColor" strokeWidth=".8" />
    </pattern></defs>
    <circle cx="169" cy="68" r="52" fill="var(--rail-accent)" opacity=".78" />
    <g stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
      <path opacity=".36" d="M12 134H267m-225 5h111m27 0h50M14 66h37m-21-5h36m108-42h36m-4 5h14" />
      <ellipse cx="139" cy="130" rx="109" ry="5" fill="currentColor" stroke="none" opacity=".12" />
      <path fill="currentColor" d="M29 111h131v20H29q-5-10 0-20Z" />
      <path fill="var(--panel)" d="M42 114h114q-3 7 0 14H42q-4-7 0-14Z" />
      <path opacity=".55" d="M48 118h53m31 5h21m-99 1h66" />
      <path fill="var(--accent-soft)" d="M147 94H50v17h97q7-9 0-17Z" />
      <path fill="var(--panel)" d="M137 97H52q2 7 0 11h85q3-5 0-11Z" />
      <path d="M63 101h51m7 3h13" opacity=".5" />
      <path fill="var(--rail-accent)" d="m68 101 9 1v16l-5-4-4 4Z" />
      <g transform="rotate(-5 75 84)">
        <rect x="37" y="77" width="102" height="15" rx="3" fill="var(--panel)" />
        <rect x="37" y="77" width="102" height="15" rx="3" fill={`url(#${hatch})`} />
        <path d="M46 77v15m4-15v15m74-15v15m5-15v15" />
        <rect x="65" y="81" width="43" height="7" fill="currentColor" />
      </g>
      <path d="M75 49q-19-4-15 7 3 9 17 7" strokeWidth="3" />
      <path d="M71 44h44q-1 24-12 29H85Q74 68 71 44Z" fill="var(--panel)" />
      <ellipse cx="93" cy="44" rx="22" ry="3" fill="currentColor" />
      <path d="M91 39q-8-4-1-11t-1-11m10 17q-3-3 0-6t2-7" strokeWidth="1.7" opacity=".68" />
      <path d="M76 52q3 13 10 16" strokeWidth="2.8" opacity=".36" />
      <path d="M192 91q10-37 44-65m-40 56q-4-22-20-40m22 32q15-12 42-5m-36-8q2-23 8-36m-1 25 33-8" strokeWidth="1.7" />
      <g fill="currentColor">
        <path d="M215 48q9-29 32-32-7 18-32 32Zm-10-1q-4-23 13-39 1 19-13 39Z" />
        <path d="M222 47q21-16 39-5-13 9-39 5Zm-27 23q-4-30-24-35 2 20 24 35Zm15-2q21-8 37 7-19 2-37-7Z" />
      </g>
      <path fill="var(--panel)" d="M189 64q-6-24-20-29 2 17 20 29Zm14 6q17-10 34-4-17 9-34 4Z" />
      <path fill="var(--accent-soft)" d="M179 78h33l-5 16q26 16 5 37h-35q-18-22 7-37Z" />
      <path d="M179 78h33l-5 16q26 16 5 37h-35q-18-22 7-37Z" fill={`url(#${hatch})`} />
      <path d="M184 94h23m-25-10h28" strokeWidth="2" />
      <path d="M177 108q-4 9 2 15" stroke="var(--panel)" strokeWidth="4" />
    </g>
  </svg>;
}
