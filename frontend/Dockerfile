# ---------------------------------------------------------------
# Stage 1: "build": turn React + TypeScript into plain HTML/CSS/JS.
# Needs Node and all dev tools. Thrown away afterwards.
# ---------------------------------------------------------------
FROM node:22-alpine AS build

WORKDIR /app

# Install dependencies first (cached unless package files change)
COPY package.json package-lock.json ./
RUN npm ci

# Copy the source and build. Output goes to /app/dist
COPY . .
RUN npm run build


# ---------------------------------------------------------------
# Stage 2: "serve": a tiny Nginx web server holding only the built files.
# No Node.js at all in the final image: the browser runs the JS, not the server.
# ---------------------------------------------------------------
FROM nginx:1.27-alpine AS serve

# Built website -> Nginx's default web folder
COPY --from=build /app/dist /usr/share/nginx/html

# Our reverse-proxy config is mounted in by docker-compose.yml
# (see the nginx service), so the same image works with different configs.

EXPOSE 80
