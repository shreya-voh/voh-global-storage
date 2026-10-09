/** The app mark: a stack of layers (the archive) with a small lock. Inline SVG, so nothing is downloaded. */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" role="img" aria-label="VOH Global Storage">
      <rect width="48" height="48" rx="12" fill="url(#g)" />
      <path d="M24 9 8 17l16 8 16-8-16-8Z" fill="#ffffff" fillOpacity=".95" />
      <path d="m8 24 16 8 16-8" stroke="#ffffff" strokeOpacity=".8" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m8 31 16 8 16-8" stroke="#ffffff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0b3b44" />
        </linearGradient>
      </defs>
    </svg>
  );
}
