#!/bin/sh
# Run by the one-off "migrate" container BEFORE the backend starts
# (docker-compose.yml: backend depends_on migrate: service_completed_successfully).
#
#   1. Apply pending migrations -> database structure is always up to date
#   2. Seed demo data           -> only if the database is empty
#
# Running this in ONE separate container (instead of inside every backend
# container) means migrations run exactly once, even with several backend
# or worker containers, and the backend image doesn't need the Prisma CLI.
# This is what makes `docker compose up` work with NO manual steps.

set -e # stop on the first error; a non-zero exit stops the backend from starting

echo "[migrate] Applying database migrations..."
npx prisma migrate deploy

if [ "$NODE_ENV" != "production" ]; then
  # Dev: refresh the generated Prisma client in the bind-mounted src/ folder
  npx prisma generate
fi

echo "[migrate] Seeding demo data if the database is empty..."
sh scripts/seed.sh

echo "[migrate] Done."
