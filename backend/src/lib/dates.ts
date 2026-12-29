// Calendar-date helpers shared by several modules (dashboard, leave, tasks).
// Due dates and leave dates are DATE columns, read as midnight UTC.

const DAY_MS = 24 * 60 * 60 * 1000;

// Midnight UTC of today, as the DATE columns store calendar days
export function startOfTodayUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

// Monday..Sunday of the week containing `date` (UTC), both inclusive
export function weekOf(date: Date): { start: Date; end: Date } {
  const start = addDays(startOfTodayUtc(date), -((date.getUTCDay() + 6) % 7)); // Monday = 0 steps back
  return { start, end: addDays(start, 6) };
}
