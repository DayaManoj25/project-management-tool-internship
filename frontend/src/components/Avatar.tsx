import { initials } from '../lib/format'
import type { UserSummary } from '../lib/types'

// Round avatar: the photo if there is one, otherwise the person's initials
export function Avatar({ user, size = 'md' }: { user: Pick<UserSummary, 'name' | 'avatarUrl'>; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-6 w-6 text-[10px]' : 'h-8 w-8 text-xs'
  if (user.avatarUrl) {
    return <img src={user.avatarUrl} alt={user.name} title={user.name} className={`${box} rounded-full object-cover`} />
  }
  return (
    <span
      title={user.name}
      aria-label={user.name}
      className={`${box} inline-flex shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700`}
    >
      {initials(user.name)}
    </span>
  )
}
