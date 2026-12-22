// Tests use a SEPARATE database next to the dev one:
//   postgresql://...@postgres:5432/teamflow  ->  .../teamflow_test
// so running tests never wipes your demo data.
export function getTestDatabaseUrl(): string {
  const base = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL (or TEST_DATABASE_URL) must be set to run tests');
  if (process.env.TEST_DATABASE_URL) return base;

  const url = new URL(base);
  const dbName = url.pathname.slice(1);
  url.pathname = `/${dbName.endsWith('_test') ? dbName : `${dbName}_test`}`;
  return url.toString();
}
