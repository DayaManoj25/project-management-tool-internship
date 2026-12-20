# ---------------------------------------------------------------
# Stage 1: "build" — compile TypeScript to JavaScript.
# This stage has dev tools (typescript, tsx) that we do NOT want
# in the final image. It is thrown away after we copy dist/ out.
# ---------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

# Copy ONLY the package files first, then install.
# Docker caches each step (a "layer"). If package files haven't changed,
# Docker reuses the cached npm install and skips it -> much faster rebuilds.
COPY package.json package-lock.json ./
RUN npm ci

# Now copy the source code and compile it.
COPY tsconfig.json ./
COPY src ./src
RUN npm run build


# ---------------------------------------------------------------
# Stage 2: "production" — the small image that actually runs.
# Contains only: Node runtime + production dependencies + compiled JS.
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
