import { initials } from '../lib/format'
import type { UserSummary } from '../lib/types'

// Round avatar: the photo if there is one, otherwise the person's initials
const SIZES = { sm: 'h-6 w-6 text-[10px]', md: 'h-8 w-8 text-xs', lg: 'h-11 w-11 text-sm' } as const

export function Avatar({ user, size = 'md' }: { user: Pick<UserSummary, 'name' | 'avatarUrl'>; size?: keyof typeof SIZES }) {
  const box = SIZES[size]
  if (user.avatarUrl) {
    return <img src={user.avatarUrl} alt={user.name} title={user.name} className={`${box} rounded-full object-cover`} />
  }
  return (
    <span
      title={user.name}
      aria-label={user.name}
      className={`${box} inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent`}
    >
      {initials(user.name)}
    </span>
  )
}
