#!/bin/sh
# Run the seed script in whichever mode this container is in.
# Used by `make seed` (passes --reset to wipe and re-create demo data).
set -e
if [ "$NODE_ENV" = "production" ]; then
  node dist/prisma/seed.js "$@"
else
  npx tsx prisma/seed.ts "$@"
fi
