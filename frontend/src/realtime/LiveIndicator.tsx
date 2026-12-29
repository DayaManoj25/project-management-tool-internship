import { useRealtime } from './realtime-context'

const LOOK = {
  live: { label: 'Live', dot: 'bg-emerald-400', hint: "Other people's changes appear here as they happen" },
  connecting: { label: 'Connecting…', dot: 'bg-zinc-400', hint: 'Connecting to live updates' },
  offline: { label: 'Reconnecting…', dot: 'bg-amber-400', hint: 'Live updates paused: changes will appear once reconnected' },
}

// Shows whether the board updates by itself. Dot PLUS text: never colour alone.
// role="status": screen readers announce the change, without interrupting.
export function LiveIndicator() {
  const { status } = useRealtime()
  const look = LOOK[status]
  return (
    <span role="status" title={look.hint} className="mr-2 inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`h-2 w-2 rounded-full ${look.dot}`} aria-hidden />
      {look.label}
    </span>
  )
}
