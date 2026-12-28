// TeamFlow's own mark: three stacked bars (cards in a column) in a rounded square
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" role="img" aria-label="TeamFlow">
      <rect width="36" height="36" rx="10" fill="#2f6ff0" />
      <rect x="9" y="9" width="18" height="4" rx="2" fill="#ffffff" />
      <rect x="9" y="16" width="13" height="4" rx="2" fill="#ffffff" opacity="0.85" />
      <rect x="9" y="23" width="8" height="4" rx="2" fill="#ffffff" opacity="0.7" />
    </svg>
  )
}
