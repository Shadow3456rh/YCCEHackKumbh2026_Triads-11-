.PHONY: setup dev dev-api dev-web test lint build clean

PYTHON ?= python3
VENV_PY := services/api/.venv/bin/python
VENV_PIP := services/api/.venv/bin/pip
VENV_RUFF := services/api/.venv/bin/ruff
VENV_PYTEST := services/api/.venv/bin/pytest

setup:
	$(PYTHON) -m venv services/api/.venv
	$(VENV_PIP) install --upgrade pip
	$(VENV_PIP) install -e "services/api[dev]"
	npm install --prefix apps/web

dev-api:
	cd services/api && .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

dev-web:
	npm --prefix apps/web run dev

dev:
	@echo "Starting FastAPI (8000) and Next.js (3000)..."
	@$(MAKE) -j2 dev-api dev-web

lint:
	$(VENV_RUFF) check services/api
	npm --prefix apps/web run typecheck
	npm --prefix apps/web run lint

test:
	$(VENV_PYTEST) services/api/tests/unit -v
	npm --prefix apps/web run test

build:
	npm --prefix apps/web run build

clean:
	rm -rf apps/web/.next services/api/.pytest_cache services/api/.ruff_cache

# `make eval INPUT=... SEED=42` will be added in Phase 10.
