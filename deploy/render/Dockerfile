# TeamFlow in ONE container, for free hosts that run a single container
# (Render). The normal setup is docker-compose.yml: one container per program.
# Same code, same Nginx rules; only the packaging differs.
#   docker build -f deploy/render/Dockerfile -t teamflow-render .     (from the repo root)

FROM node:22-alpine AS backend
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/prisma.config.ts ./
COPY backend/prisma ./prisma
COPY backend/src ./src
RUN npm run build

FROM node:22-alpine AS frontend
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache nginx redis bash
ENV NODE_ENV=production
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --omit=optional && npm cache clean --force
COPY --from=backend /app/dist ./dist
COPY backend/prisma/migrations ./migrations
COPY --from=frontend /app/dist /usr/share/nginx/html
COPY nginx/nginx.conf nginx/security-headers.conf deploy/render/nginx-main.conf /etc/teamflow/
COPY deploy/render/prepare-db.cjs deploy/render/start.sh ./
RUN mkdir -p uploads && chown node:node uploads
USER node
# Node compiles our code on every start: seconds on a tenth of a CPU. Do it once
# here and keep the result in the image. (The settings are throwaway values.)
ENV NODE_COMPILE_CACHE=/home/node/compile-cache
RUN DATABASE_URL=postgresql://build@localhost/build JWT_ACCESS_SECRET=only-used-while-building-the-image \
    node -e "for (const f of ['./dist/src/app', './dist/src/realtime/realtime', './dist/src/jobs/worker-runtime', 'pg']) require(f); require('node:module').flushCompileCache(); setTimeout(() => process.exit(0), 500)"
EXPOSE 10000
CMD ["bash", "start.sh"]
