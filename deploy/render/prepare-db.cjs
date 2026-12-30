// Runs before the app starts in the one-container version:
//   1. apply new migrations   2. forget attachments whose files are gone
//   3. decide whether the demo data needs a reset
// The free machine is very slow (a tenth of a CPU), and this runs every time
// the site wakes up, so it does the usual case in a few quick queries instead
// of starting the Prisma command line. It fills in Prisma's own table, so
// `prisma migrate` still works with this database.
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const RESET_AFTER_HOURS = 6;
const dir = path.join(__dirname, 'migrations');

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`CREATE TABLE IF NOT EXISTS _prisma_migrations (
    id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz, migration_name varchar(255) NOT NULL,
    logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`);
  const { rows } = await db.query('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
  const done = new Set(rows.map((r) => r.migration_name));
  const all = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'migration.sql'))).sort();
  for (const name of all.filter((n) => !done.has(n))) {
    const sql = fs.readFileSync(path.join(dir, name, 'migration.sql'));
    // All or nothing: a migration that fails halfway leaves no trace
    await db.query('BEGIN');
    try {
      await db.query(sql.toString());
      await db.query(
        'INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ($1, $2, $3, now(), 1)',
        [randomUUID(), createHash('sha256').update(sql).digest('hex'), name],
      );
      await db.query('COMMIT');
    } catch (err) {
      await db.query('ROLLBACK');
      throw new Error(`Migration ${name} failed: ${err.message}`);
    }
    console.log(`[prepare] applied ${name}`);
  }

  // This kind of host throws files away on every restart
  await db.query('DELETE FROM attachments');

  // The demo users are created by the seed script, so their age is the age of
  // the demo data. (The activity log is seeded last: none = seeding was cut off.)
  const { rows: demo } = await db.query(`
    SELECT extract(epoch FROM (now() AT TIME ZONE 'utc') - (SELECT min(created_at) FROM users)) / 3600 AS hours,
           EXISTS (SELECT 1 FROM activity_logs) AS complete`);
  const { hours, complete } = demo[0];
  if (hours === null || Number(hours) >= RESET_AFTER_HOURS || !complete) fs.writeFileSync('/tmp/reset-demo', '');
  await db.end();
}

main().catch((err) => {
  console.error('[prepare]', err.message);
  process.exit(1);
});
