import { createContext, useContext } from 'react'

// Light / dark theme state, shared through React context.
//  - The choice is stored in localStorage (THEME_STORAGE_KEY); default = dark.
//  - index.html applies it before React starts (no white flash on load).
//  - CSS reacts to class="dark" on <html> (see index.css), so most components
//    need nothing. Charts read `theme` because SVG attributes need real colours.

export type Theme = 'light' | 'dark'
export const THEME_STORAGE_KEY = 'teamflow-theme'

export interface ThemeContextValue {
  theme: Theme
  toggleTheme: () => void
}

export const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>')
  return value
}
