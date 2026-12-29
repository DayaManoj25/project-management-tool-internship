import { countWorkingDays, isWeekend, parseCalendarDate } from '../../src/modules/leave/working-days';

// UNIT test: working days = Monday to Friday, both ends included.
// 2030-03-04 is a Monday.

const d = parseCalendarDate;

describe('countWorkingDays', () => {
  it.each([
    ['one weekday', '2030-03-04', '2030-03-04', 1],
    ['Monday to Friday', '2030-03-04', '2030-03-08', 5],
    ['Friday to Monday (weekend skipped)', '2030-03-08', '2030-03-11', 2],
    ['a weekend only', '2030-03-09', '2030-03-10', 0],
    ['two full weeks', '2030-03-04', '2030-03-17', 10],
    ['across a month end', '2030-03-29', '2030-04-02', 3], // Fri, (Sat, Sun), Mon, Tue
    ['end before start', '2030-03-08', '2030-03-04', 0],
  ])('%s', (_name, start, end, expected) => {
    expect(countWorkingDays(d(start), d(end))).toBe(expected);
  });
});

describe('isWeekend', () => {
  it('is true for Saturday and Sunday only, whatever the server time zone', () => {
    expect(['2030-03-04', '2030-03-08', '2030-03-09', '2030-03-10'].map((x) => isWeekend(d(x)))).toEqual([false, false, true, true]);
  });
});
