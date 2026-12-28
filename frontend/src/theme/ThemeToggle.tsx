import { Moon, Sun } from 'lucide-react'
import { useTheme } from './theme-context'

// Sun in dark mode ("go light"), moon in light mode ("go dark")
export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme()
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
  const Icon = theme === 'dark' ? Sun : Moon
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className={`flex h-10 w-10 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink ${className}`}
    >
      <Icon size={18} aria-hidden />
    </button>
  )
}
