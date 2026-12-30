import { useEffect, useRef, type RefObject } from 'react'

// Saving something often disables or removes the very button you used, and with
// it the keyboard focus: the next Tab would start at the top of the page. This
// gives the focus back to the same control or, if that is gone or disabled, to `fallback`.
// Call the returned function when an action starts.
export function useKeepFocus(busy: boolean, fallback: RefObject<HTMLElement | null>) {
  const used = useRef<Element | null>(null)
  // After every render on purpose: the control can also disappear a moment
  // after the request has finished, when the new list arrives
  useEffect(() => {
    const control = used.current
    if (busy || !control || (control === document.activeElement && control !== document.body)) return
    used.current = null
    if (document.activeElement !== document.body) return // the person has moved on
    const usable = control instanceof HTMLElement && control !== document.body && control.isConnected && !control.matches(':disabled')
    const target = usable ? control : fallback.current
    target?.focus({ preventScroll: true })
  })
  return () => {
    used.current = document.activeElement
  }
}
