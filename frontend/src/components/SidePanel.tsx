import { X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

// A panel that slides in from the right (Team Board member tasks, task editor).
// A labelled dialog; Escape or the X button closes it. The keyboard focus moves
// into the panel, and back to where it was (usually the opening button) at the end.
export function SidePanel({
  title,
  icon,
  onClose,
  children,
}: {
  title: string
  icon?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  // Remembered during the first render, before anything inside takes the focus
  const [opener] = useState(() => document.activeElement)
  const panelRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const panel = panelRef.current
    // A form's autoFocus field keeps the focus
    if (panel && !panel.contains(document.activeElement)) panel.focus()
    return () => {
      // Still on the page = React's development-only extra run, not a real close
      if (!panel?.isConnected && opener instanceof HTMLElement) opener.focus()
    }
  }, [opener])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-label={title}
      className="fixed inset-y-0 right-0 z-20 flex w-full max-w-md flex-col border-l border-line bg-sidebar shadow-2xl focus:outline-none"
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          {icon}
          <h2 className="truncate font-semibold">{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-ink"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-5">{children}</div>
    </aside>
  )
}
