import { describe, expect, it } from 'vitest'
import { initials, isOverdue } from './format'

describe('initials', () => {
  it.each([
    ['Maya Patel', 'MP'],
    ['leo', 'L'],
    ['  Ana Maria Costa ', 'AC'],
  ])('%s -> %s', (name, expected) => {
    expect(initials(name)).toBe(expected)
  })
})

describe('isOverdue', () => {
  const today = new Date(2027, 0, 15) // 15 Jan 2027, local time

  it('is overdue only before today and only if not done', () => {
    expect(isOverdue('2027-01-14T00:00:00.000Z', 'TODO', today)).toBe(true)
    expect(isOverdue('2027-01-15T00:00:00.000Z', 'TODO', today)).toBe(false) // due today
    expect(isOverdue('2027-01-14T00:00:00.000Z', 'DONE', today)).toBe(false)
    expect(isOverdue(null, 'TODO', today)).toBe(false)
  })
})
