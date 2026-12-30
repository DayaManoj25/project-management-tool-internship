import type { RefObject } from 'react'

// Result of the last action in a side panel. Sticky: visible even when you
// clicked something far down the list.
export function PanelMessages({ ref, error, done }: { ref?: RefObject<HTMLDivElement | null>; error: string | null; done: string }) {
  return (
    <div ref={ref} tabIndex={-1} className={`sticky -top-5 z-10 -mx-5 bg-sidebar px-5 focus:outline-none ${done || error ? 'py-3' : ''}`}>
      {error && (
        <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-danger">
          {error}
        </p>
      )}
      {/* Always there, so screen readers announce the text when it appears */}
      <p role="status" className={done ? 'rounded-xl bg-accent-soft px-3 py-2 text-ink' : 'sr-only'}>
        {done}
      </p>
    </div>
  )
}
