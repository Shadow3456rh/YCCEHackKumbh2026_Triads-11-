# Phase 00 — Foundation Bootstrap (`chore: bootstrap reproducible SDG-01 workspace`)

## Implemented Scope

- **Monorepo structure & hygiene:** Created `.gitignore` (secrets, `.env`, `datasets/*` except `datasets/README.md`, raw/derived formats, `.venv/`, `node_modules/`, `.next/`), `.env.example`, and reserved directory READMEs (`engines/spectral-rs/`, `configs/`, `datasets/`, `manifests/`, `tests/`, `benchmarks/`).
- **Backend (`services/api`):**
  - Python 3.11 `.venv` created via `py -3.11`, dependencies pinned in `services/api/pyproject.toml` and frozen in `services/api/requirements.lock`.
  - Implemented `app/config.py` (`Settings` with `DATA_DIR`, CORS parsing, and boolean-only `credentials_configured()`), `app/schemas/health.py`, `app/api/v1/router.py`, and `app/main.py` (`GET /healthz`, `GET /readyz`, `GET /api/v1/status`).
  - Established empty domain boundaries (`providers`, `registry`, `geo`, `science`, `storage`, `jobs`, `evaluation`, `reports`, `observability`).
  - Added deterministic offline unit tests in `services/api/tests/unit/test_config.py` and `services/api/tests/unit/test_health.py` plus `services/api/Dockerfile`.
- **Frontend (`apps/web`):**
  - Next.js 15 + TypeScript + Tailwind CSS 3.4 + Vitest workspace with `package-lock.json` committed.
  - Configured Scientific Atlas CSS custom properties (`#F1F4F8`, `#FFFFFF`, `#DCE3EB`, `#2457D6`, `#142033`, plus severity colors reserved strictly for environmental meaning) in `src/app/globals.css`.
  - Bundled local fonts (`@fontsource/space-grotesk`, `@fontsource/ibm-plex-mono`, `geist`) in `src/app/layout.tsx` for offline operation with zero external font CDN requests.
  - Built persistent `(atlas)` shell (`src/components/shell/AppShell.tsx`, `Sidebar.tsx`, `Header.tsx`, `nav-items.ts`) with shared `AtlasProvider` state (`src/lib/state/atlas-context.tsx`), collapsible desktop sidebar (`232px` / `64px`), mobile drawer, bottom `Satellite Sources` status panel (`Sentinel-2 L2A` & `NASA EMIT L2A`), and exact 4 primary routes (`/`, `/explorer`, `/microscope`, `/reports`) showing honest unanalyzed/empty states.
  - Configured `/api/backend/*` proxy rewrite in `next.config.ts` and added Vitest + Testing Library unit tests in `apps/web/tests/shell.test.tsx`.
- **Orchestration, CI & Documentation:**
  - Created `docker-compose.yml` (`api` + `web` with `./datasets:/data:ro`), `Makefile` (macOS ARM64 / Linux), `scripts/dev.ps1` (Windows PowerShell), and `.github/workflows/ci.yml`.
  - Created `docs/requirements.md` and `EVAL_REPORT.md` (marked `TEMPLATE — PENDING`, zero claimed results).
  - Updated `README.md` preserving the official SDG-01 header and problem definition.

## Executed Verification Commands & Actual Results

| Check | Command | Outcome | Notes |
|---|---|---|---|
| API lint | `services/api/.venv/Scripts/ruff.exe check services/api` | **PASS** | 0 errors |
| API unit tests | `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v` | **PASS** | 5 passed, 0 failed |
| Web typecheck | `npm --prefix apps/web run typecheck` | **PASS** | 0 TypeScript errors |
| Web lint | `npm --prefix apps/web run lint` | **PASS** | 0 ESLint errors/warnings |
| Web unit tests | `npm --prefix apps/web run test` | **PASS** | 3 passed (`tests/shell.test.tsx`), 0 failed |
| Web production build | `npm --prefix apps/web run build` | **PASS** | All 4 routes prerendered (`/`, `/explorer`, `/microscope`, `/reports`) |
| Compose YAML validation | `.\scripts\dev.ps1 -Task validate-compose` | **PASS** | Validated `api` and `web` service keys via `pyyaml` |
| Live local server + proxy HTTP | `GET /healthz`, `/readyz`, `/api/backend/healthz`, `/`, `/explorer`, `/microscope`, `/reports` | **PASS** | All returned HTTP 200; `/` HTML verified with zero external font CDN URLs |
| `.gitignore` check | `git check-ignore -v .env .env.local datasets/raw/sample.nc datasets/normalized/cube.zarr services/api/.venv apps/web/node_modules apps/web/.next` | **PASS** | All 7 secret/data/build/env paths matched `.gitignore` |
| Docker Compose runtime | `docker compose config -q` / `docker compose up` | **NOT RUN** | `docker` CLI is not installed on this Windows host |
| Browser DevTools visual QA | `browser` subagent (`chrome_devtools` MCP) | **NOT RUN** | `C:\Users\USER\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` not found (`ENOENT` — Chrome remote debugging not running on host) |

## Known Limitations & Notes

- **Host tooling:** `docker` and `make` are not installed on this Windows host; `docker-compose.yml` was validated syntactically via Python `pyyaml`, and Windows native tasks are provided via `scripts/dev.ps1`.
- **Browser visual inspection:** Interactive Chrome DevTools screenshot/viewport inspection could not connect because Chrome remote debugging was not active; layout responsiveness, DOM structure, 4 navigation links, and shared state were verified via Vitest + Testing Library unit tests and live Next.js SSR HTML responses.
- **Specification documents:** No separate participant handbook PDF file is present in the workspace; `README.md`, `AGENTS.md`, `docs/architecture.md`, `docs/design-system.md`, and `prompts/` served as the in-repo contracts.
- **Dependency advisory:** `npm install` reported an advisory on `next@15.1.6` (CVE-2025-66478); patching to a newer 15.x release can be evaluated before deployment.
- **Standalone Next.js warning:** `next start` emits a notice when `output: "standalone"` is set in `next.config.ts` (intended for the Docker image; `next start` still serves all routes locally, or `node .next/standalone/server.js` can be used).

## Acceptance Status

- **Phase 00 Foundation:** **Accepted (with host Docker & Chrome DevTools checks recorded honestly as `NOT RUN`)**. Ready for Phase 01 upon user confirmation.
