# One Dockerfile, several "targets" (stages). Pick one with:
#   docker build --target dev .        -> development image (hot reload)
#   docker build .                     -> production image (the LAST stage)
# Compose chooses the target with `build.target` (see docker-compose.dev.yml).

# ---------------------------------------------------------------
# Stage "deps": install ALL dependencies (incl. dev tools).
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
# Stage "dev": used by docker-compose.dev.yml.
# The source code is NOT copied here: it is bind-mounted from your
# computer at runtime, so edits show up instantly and tsx restarts the app.
# Runs as root for simplicity; this image is never deployed.
# ---------------------------------------------------------------
FROM deps AS dev
EXPOSE 4000
CMD ["npm", "run", "dev"]


# ---------------------------------------------------------------
# Stage "build": compile TypeScript to JavaScript.
# ---------------------------------------------------------------
FROM deps AS build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build


# ---------------------------------------------------------------
# Stage "production": the small image that actually runs in production.
# Contains only: Node runtime + production dependencies + compiled JS.
# It is the LAST stage, so a plain `docker build` produces this one.
# ---------------------------------------------------------------
FROM node:22-alpine AS production

ENV NODE_ENV=production
WORKDIR /app

# Install only "dependencies" (no devDependencies) to keep the image small.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Take the compiled JavaScript from the build stage.
COPY --from=build /app/dist ./dist

# Security: don't run as root. The official Node image ships a
# low-privilege user called "node". If an attacker breaks into the app,
# they can't take over the whole container as root.
USER node

# Documentation only: tells readers the app listens on 4000.
# (Publishing the port to your computer happens with `-p` or in Compose.)
EXPOSE 4000

CMD ["node", "dist/server.js"]
