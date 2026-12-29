// Leave is counted in WORKING days: Monday to Friday. A request from Friday to
// Monday costs 2 days, not 4. (Public holidays are out of scope for now.)
//
// Dates are calendar dates at midnight UTC (how the DATE columns are read),
// so we use the UTC getters: the result never depends on the server's time zone.

const DAY_MS = 24 * 60 * 60 * 1000;

export function isWeekend(date: Date): boolean {
  const day = date.getUTCDay(); // 0 = Sunday, 6 = Saturday
  return day === 0 || day === 6;
}

// Working days from `start` to `end`, both INCLUDED. 0 if end is before start.
// A loop is fine: requests stay inside one year, so at most 366 iterations.
export function countWorkingDays(start: Date, end: Date): number {
  let count = 0;
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    if (!isWeekend(new Date(t))) count++;
  }
  return count;
}

// "2027-03-05" -> Date at midnight UTC
export function parseCalendarDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export const startOfYearUtc = (year: number) => new Date(Date.UTC(year, 0, 1));
