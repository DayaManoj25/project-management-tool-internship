# TeamFlow shortcuts. Run `make` (or `make help`) to see them all.
#
# A Makefile maps short names ("targets") to longer commands.
# Format:   target:
#           <TAB>command        <- the indent MUST be a real TAB character
#
# .PHONY tells make these are command names, not files to build.
.PHONY: help dev up down logs ps test seed clean

# Base command for the production-like stack
COMPOSE = docker compose
# Production file + development overrides layered on top
DEV = $(COMPOSE) -f docker-compose.yml -f docker-compose.dev.yml
# Every service from both files (incl. the "prod" profile), used to
# stop/inspect everything no matter which mode was started
ALL = $(DEV) --profile prod

# The first target is the default, so plain `make` shows this help.
help:
	@echo TeamFlow commands:
	@echo   make dev    - start DEVELOPMENT stack with hot reload  - http://localhost:5173
	@echo   make up     - start PRODUCTION-like stack via Nginx     - http://localhost
	@echo   make down   - stop everything - data is kept
	@echo   make logs   - follow logs of all services - Ctrl+C to exit
	@echo   make ps     - show running services and health
	@echo   make test   - run tests
	@echo   make seed   - load demo data into the database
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

# Placeholders until the features exist
test:
	@echo No tests yet. Backend tests are added in Step 9.

seed:
	@echo No seed script yet. Demo data is added in Step 6.

# -v deletes the named volumes = ALL database and Redis data is lost.
clean:
	$(ALL) down -v --remove-orphans
