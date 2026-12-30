// Apply the saved theme BEFORE the page is drawn (no white flash).
// Default is dark; see src/theme/theme.tsx.
// A separate file, not an inline <script>: the Content-Security-Policy
// (nginx/security-headers.conf) only allows scripts from our own origin, and
// inline scripts are exactly what injected (XSS) code would look like.
try {
  if (localStorage.getItem('teamflow-theme') !== 'light') document.documentElement.classList.add('dark')
} catch {
  document.documentElement.classList.add('dark')
}
