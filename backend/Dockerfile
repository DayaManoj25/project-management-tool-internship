# One Dockerfile, several "targets" (stages). Pick one with:
#   docker build --target dev .        -> development image (hot reload)
#   docker build --target migrate .    -> one-off migrations + seed runner
#   docker build .                     -> production image (the LAST stage)
# Compose chooses the target with `build.target`.

# ---------------------------------------------------------------
# Stage "deps": install ALL dependencies (incl. dev tools like the Prisma CLI).
# Shared by the dev and build stages so npm ci runs only once.
# ---------------------------------------------------------------
FROM node:22-alpine AS deps

WORKDIR /app

# Copy ONLY the package files first, then install.
# Docker caches each step (a "layer"). If package files haven't changed,
# Docker reuses the cached npm install and skips it -> much faster rebuilds.
COPY package.json package-lock.json ./
RUN npm ci


# ---------------------------------------------------------------
# Stage "dev": used by docker-compose.dev.yml (backend AND migrate in dev).
# The source code is NOT copied here: it is bind-mounted from your
# computer at runtime, so edits show up instantly and tsx restarts the app.
# Runs as root for simplicity; this image is never deployed.
# ---------------------------------------------------------------
FROM deps AS dev
EXPOSE 4000
CMD ["npm", "run", "dev"]


# ---------------------------------------------------------------
# Stage "build": generate the Prisma client and compile TypeScript.
# ---------------------------------------------------------------
FROM deps AS build
COPY tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
# "build" = prisma generate (typed client) + tsc (compile to dist/)
RUN npm run build


# ---------------------------------------------------------------
# Stage "migrate": the one-off container that runs BEFORE the backend.
# Reuses the build stage, which already has the Prisma CLI, the migration
# files and the compiled seed script. Runs migrations + seed, then exits.
# ---------------------------------------------------------------
FROM build AS migrate
ENV NODE_ENV=production
COPY scripts ./scripts
CMD ["sh", "scripts/migrate.sh"]


# ---------------------------------------------------------------
# Stage "production": the small image that actually runs in production.
# Contains only: Node runtime + runtime dependencies + compiled JS.
# No Prisma CLI, no TypeScript, no tsx.
# It is the LAST stage, so a plain `docker build` produces this one.
# ---------------------------------------------------------------
FROM node:22-alpine AS production

ENV NODE_ENV=production
WORKDIR /app

# Install only runtime "dependencies" to keep the image small.
# --omit=optional as well: @prisma/client lists the Prisma CLI (and TypeScript)
# as OPTIONAL peer dependencies, which npm marks "devOptional" and would still
# install with --omit=dev alone (~400 MB). The server never needs them.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

# Take the compiled JavaScript (server + seed script) from the build stage.
COPY --from=build /app/dist ./dist

# seed.sh lets `make seed` re-seed through the running backend container.
COPY scripts/seed.sh ./scripts/seed.sh

# Folder for task attachments, owned by the app user. A new named volume
# mounted here copies this ownership, so the non-root app can write to it.
RUN mkdir -p /app/uploads && chown node:node /app/uploads

# Security: don't run as root. The official Node image ships a
# low-privilege user called "node". If an attacker breaks into the app,
# they can't take over the whole container as root.
USER node

# Documentation only: tells readers the app listens on 4000.
# (Publishing the port to your computer happens with `-p` or in Compose.)
EXPOSE 4000

CMD ["node", "dist/src/server.js"]
