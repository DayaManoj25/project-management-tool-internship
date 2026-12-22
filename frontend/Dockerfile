# One Dockerfile, several targets:
#   --target dev   -> Vite dev server with hot reload (docker-compose.dev.yml)
#   (default)      -> Nginx serving the production build (last stage)

# ---------------------------------------------------------------
# Stage "deps": install dependencies once, shared by dev and build.
# ---------------------------------------------------------------
FROM node:22-alpine AS deps

WORKDIR /app

# Install dependencies first (cached unless package files change)
COPY package.json package-lock.json ./
RUN npm ci


# ---------------------------------------------------------------
# Stage "dev": Vite dev server. Source code is bind-mounted at runtime.
# --host 0.0.0.0 makes Vite listen on all network interfaces, so it is
# reachable from outside the container (default is container-only localhost).
# ---------------------------------------------------------------
FROM deps AS dev
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]


# ---------------------------------------------------------------
# Stage "build": turn React + TypeScript into plain HTML/CSS/JS in /app/dist.
# ---------------------------------------------------------------
FROM deps AS build
COPY . .
RUN npm run build


# ---------------------------------------------------------------
# Stage "serve": a tiny Nginx web server holding only the built files.
# No Node.js at all in the final image: the browser runs the JS, not the server.
# ---------------------------------------------------------------
FROM nginx:1.27-alpine AS serve

# Built website -> Nginx's default web folder
COPY --from=build /app/dist /usr/share/nginx/html

# Our reverse-proxy config is mounted in by docker-compose.yml
# (see the nginx service), so the same image works with different configs.

EXPOSE 80
