import { describe, expect, it } from 'vitest'
import { describeCron, formatBytes, initials, isOverdue } from './format'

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

describe('formatBytes', () => {
  it('uses B, KB and MB with one decimal for small numbers', () => {
    expect(formatBytes(532)).toBe('532 B')
    expect(formatBytes(1024)).toBe('1.0 KB')
    expect(formatBytes(12_700)).toBe('12 KB')
    expect(formatBytes(3.1 * 1024 * 1024)).toBe('3.1 MB')
    expect(formatBytes(10 * 1024 * 1024)).toBe('10 MB')
  })
})

describe('describeCron', () => {
  it('puts our job schedules into words and shows anything else as is', () => {
    expect(describeCron('0 8 * * *')).toBe('Every day at 08:00')
    expect(describeCron('0 7 * * 1-5')).toBe('Weekdays at 07:00')
    expect(describeCron('5 0 1 1 *')).toBe('Every year on 1 January at 00:05')
    expect(describeCron('*/15 * * * *')).toBe('*/15 * * * *')
  })
})
