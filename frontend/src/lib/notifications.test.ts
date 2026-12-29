import { describe, expect, it } from 'vitest'
import { formatDateRange } from './format'
import { describeNotification } from './notifications'

// UNIT test: notification wording and where clicking goes

const actor = { id: 2, name: 'Maya Fernandes' }

describe('describeNotification', () => {
  it('links task notifications to the task panel on its board', () => {
    expect(describeNotification({ type: 'task.assigned', payload: { taskId: 9, projectId: 1, title: 'Fix login', actor } })).toEqual({
      text: 'Maya Fernandes assigned you to “Fix login”',
      href: '/projects/1?task=9',
    })
    expect(
      describeNotification({
        type: 'comment.mention',
        payload: { taskId: 9, projectId: 1, title: 'Fix login', excerpt: '@leo look', actor },
      }).text,
    ).toBe('Maya Fernandes mentioned you on “Fix login”: “@leo look”')
  })

  it('links leave notifications to the leave page (approvals for managers)', () => {
    const dates = { startDate: '2030-03-04T00:00:00.000Z', endDate: '2030-03-06T00:00:00.000Z' }
    const range = formatDateRange(dates.startDate, dates.endDate)
    expect(describeNotification({ type: 'leave.requested', payload: { ...dates, leaveType: 'Vacation', days: 3, actor } })).toEqual({
      text: `Maya Fernandes requested Vacation (${range})`,
      href: '/leave?tab=approvals',
    })
    expect(
      describeNotification({ type: 'leave.rejected', payload: { ...dates, leaveType: 'Vacation', note: 'Release week', actor } }),
    ).toEqual({
      text: `Maya Fernandes rejected your Vacation (${range}): “Release week”`,
      href: '/leave',
    })
  })

  it("describes the background jobs' notifications", () => {
    expect(
      describeNotification({ type: 'task.overdue', payload: { taskId: 9, projectId: 1, title: 'Fix login', daysOverdue: 1 } }),
    ).toEqual({
      text: '“Fix login” is overdue by 1 day',
      href: '/projects/1?task=9',
    })
    expect(
      describeNotification({ type: 'task.overdue', payload: { taskId: 9, projectId: 1, title: 'Fix login', daysOverdue: 3 } }).text,
    ).toBe('“Fix login” is overdue by 3 days')
    // only the counts that aren't zero
    expect(describeNotification({ type: 'digest.daily', payload: { overdue: 2, dueToday: 0, dueSoon: 1, open: 5 } })).toEqual({
      text: 'Your tasks today: 2 overdue, 1 due in the next 7 days',
      href: '/',
    })
    expect(
      describeNotification({
        type: 'leave.balances_ready',
        payload: {
          year: 2031,
          balances: [
            { leaveType: 'Sick', total: 10 },
            { leaveType: 'Vacation', total: 20 },
          ],
        },
      }),
    ).toEqual({ text: 'Your 2031 leave balances are ready: Sick 10 days, Vacation 20 days', href: '/leave' })
  })
})
