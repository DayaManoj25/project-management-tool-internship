# TeamFlow shortcuts. Run `make` (or `make help`) to see them all.
#
# A Makefile maps short names ("targets") to longer commands.
# Format:   target:
#           <TAB>command        <- the indent MUST be a real TAB character
#
# .PHONY tells make these are command names, not files to build.
.PHONY: help dev up down logs ps test test-coverage test-frontend seed migrate db-shell clean

# Base command for the production-like stack
COMPOSE = docker compose
# Production file + development overrides layered on top
DEV = $(COMPOSE) -f docker-compose.yml -f docker-compose.dev.yml
# Every service from both files (incl. the "prod" profile), used to
# stop/inspect everything no matter which mode was started
ALL = $(DEV) --profile prod
# Database login used by db-shell (matches the defaults in docker-compose.yml)
DB_USER ?= teamflow
DB_NAME ?= teamflow

# The first target is the default, so plain `make` shows this help.
help:
	@echo TeamFlow commands:
	@echo   make dev    - start DEVELOPMENT stack with hot reload  - http://localhost:5173
	@echo   make up     - start PRODUCTION-like stack via Nginx     - http://localhost
	@echo   make down   - stop everything - data is kept
	@echo   make logs   - follow logs of all services - Ctrl+C to exit
	@echo   make ps     - show running services and health
	@echo   make test   - run backend tests - needs make dev running
	@echo   make test-coverage - tests plus a coverage report
	@echo   make test-frontend - run frontend tests - needs make dev running
	@echo   make seed   - WIPE and re-create the demo data
	@echo   make migrate name=xyz - create a migration after editing schema.prisma - dev only
	@echo   make db-shell - open a SQL prompt inside Postgres - type \q to exit
	@echo   make clean  - stop everything AND delete all data

# -V (--renew-anon-volumes) recreates the node_modules volumes, so packages
# added to package.json show up after a rebuild instead of a stale copy.
# Nginx is removed first because it is not used in development.
dev:
	$(COMPOSE) rm -sf nginx
	$(DEV) up -d --build -V --remove-orphans
	@echo Dev stack running: app http://localhost:5173  -  API http://localhost:4000/api/v1/health

# --remove-orphans removes the dev-only frontend container if dev was running.
up:
	$(COMPOSE) up -d --build --remove-orphans
	@echo Stack running: http://localhost

down:
	$(ALL) down --remove-orphans

logs:
	$(ALL) logs -f --tail=100

ps:
	$(ALL) ps

# Runs the backend tests inside the running DEV backend container (start it
# with `make dev` first). Tests use a separate database, teamflow_test, so
# your demo data is never touched.
test:
	$(COMPOSE) exec backend npm test

test-coverage:
	$(COMPOSE) exec backend npm run test:coverage

# Frontend tests (Vitest + React Testing Library) in the DEV frontend container
test-frontend:
	$(COMPOSE) exec frontend npm test

# Wipes all data and re-seeds. (On normal startup the seed only runs if the
# database is empty, so your own test data survives restarts.)
seed:
	$(COMPOSE) exec backend sh scripts/seed.sh --reset

# Usage: make migrate name=add_teams
# Compares schema.prisma with the database, writes a new SQL migration file
# into backend/prisma/migrations (visible on your PC via the bind mount) and applies it.
migrate:
	$(COMPOSE) exec backend npx prisma migrate dev --name $(name)

db-shell:
	$(COMPOSE) exec postgres psql -U $(DB_USER) -d $(DB_NAME)

# -v deletes the named volumes = ALL database and Redis data is lost.
clean:
	$(ALL) down -v --remove-orphans
