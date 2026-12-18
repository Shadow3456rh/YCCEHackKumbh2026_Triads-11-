# YESHWANTRAO CHAVAN COLLEGE OF ENGINEERING, NAGPUR
**18 TO 19 DECEMBER 2026 | HACKKUMBH 2026 • SDG-01**

## SDG-01 / Orbital Planet Health Monitor: hyperspectral and multi-band Earth intelligence

**Social Impact (SDG) • Pure software • Computed strictly from real .nc/COG satellite cubes, with < 500 ms pixel spectral curve**

---

| Field | Details |
| :--- | :--- |
| **Category** | Software · Hyperspectral Remote Sensing, Spectral Physics & Geospatial AI |
| **Relevant domain** | Precision Agriculture, Water Quality & Methane Super-Emitter Monitoring |
| **Target users** | Agricultural extension officers, environmental regulators, and district planners |
| **Relevant SDGs** | SDG 2 (Zero Hunger), SDG 6 (Clean Water and Sanitation), SDG 13 (Climate Action), SDG 15 (Life on Land) |

---

## PROBLEM DEFINITION

Build a spectral-intelligence engine over real open hyperspectral and multi-band satellite cubes that detects crop stress, water contamination, or methane super-emitters before they are visible in RGB. Three-band photos miss early chemical signals, and naive indices false-alarm on bright roofs, bare soil, and clouds.

---

## SpectraEarth Workspace (Mission A — Agricultural Stress)

### Repository Structure

- `apps/web/` — Next.js 15 + TypeScript + Tailwind CSS Scientific Atlas shell (`Overview`, `Data Explorer`, `Spectral Microscope`, `District Reports`)
- `services/api/` — Python 3.11 + FastAPI backend (`/healthz`, `/readyz`, `/api/v1/status`, and module boundaries for `providers`, `registry`, `geo`, `science`, `storage`, `jobs`, `evaluation`, `reports`, `observability`)
- `engines/spectral-rs/` — Reserved optional Rust/PyO3 acceleration module (only added after profiling)
- `datasets/` — Local raw/normalized/tile/registry data volume (excluded from Git)
- `manifests/` — Shareable source IDs, provenance, and split manifests
- `docs/` — Architecture, Scientific Atlas UI spec, requirements traceability, and phase verification logs
- `scripts/` — Windows PowerShell helper (`scripts/dev.ps1`) and future automation scripts

### Native Setup & Development

Copy `.env.example` to `.env` if you need custom local overrides (never commit `.env`).

#### Windows (PowerShell)

Requires Python 3.11 (`py -3.11`) and Node.js 22+ / npm:

```powershell
.\scripts\dev.ps1 -Task setup
.\scripts\dev.ps1 -Task lint
.\scripts\dev.ps1 -Task test
.\scripts\dev.ps1 -Task build
```

Run backend and frontend in two terminals:

```powershell
.\scripts\dev.ps1 -Task dev-api
.\scripts\dev.ps1 -Task dev-web
```

#### macOS (ARM64) & Linux

Requires Python 3.11+, Node.js 22+, and `make`:

```bash
make setup
make lint
make test
make build
make dev
```

### Docker Compose

```bash
docker compose config -q
docker compose up --build
```

- Web UI: `http://localhost:3000`
- Backend API health: `http://localhost:8000/healthz`

### Test Tiers

1. **Deterministic offline unit tests:** `services/api/tests/unit` (`pytest`) and `apps/web/tests` (`vitest`)
2. **Real-data integration tests:** `services/api/tests/integration` (requires local `.nc`/COG data, Phase 01+)
3. **Live provider smoke tests:** marked `live` in pytest (requires network/credentials, Phase 01+)
4. **Browser / Playwright E2E:** `apps/web/e2e` (Phase 07+)

### Data Attribution & Licensing

- **NASA EMIT L2A Reflectance:** NASA LP DAAC (`C2408750690-LPCLOUD`)
- **ESA Copernicus Sentinel-2 L2A:** Copernicus Sentinel data via Microsoft Planetary Computer STAC (`sentinel-2-l2a`)
- **Bundled Fonts:** Space Grotesk, IBM Plex Mono (`@fontsource`), and Geist Sans (`geist`) — bundled locally for offline operation without external font CDN requests.

---

## SpectraEarth Workspace (Mission A — Agricultural Stress)

### Repository Structure

- `apps/web/` — Next.js 15 + TypeScript + Tailwind CSS Scientific Atlas shell (`Overview`, `Data Explorer`, `Spectral Microscope`, `District Reports`)
- `services/api/` — Python 3.11 + FastAPI backend (`/healthz`, `/readyz`, `/api/v1/status`, and module boundaries for `providers`, `registry`, `geo`, `science`, `storage`, `jobs`, `evaluation`, `reports`, `observability`)
- `engines/spectral-rs/` — Reserved optional Rust/PyO3 acceleration module (only added after profiling)
- `datasets/` — Local raw/normalized/tile/registry data volume (excluded from Git)
- `manifests/` — Shareable source IDs, provenance, and split manifests
- `docs/` — Architecture, Scientific Atlas UI spec, requirements traceability, and phase verification logs
- `scripts/` — Windows PowerShell helper (`scripts/dev.ps1`) and future automation scripts

### Native Setup & Development

Copy `.env.example` to `.env` if you need custom local overrides (never commit `.env`).

#### Windows (PowerShell)

Requires Python 3.11 (`py -3.11`) and Node.js 22+ / npm:

```powershell
.\scripts\dev.ps1 -Task setup
.\scripts\dev.ps1 -Task lint
.\scripts\dev.ps1 -Task test
.\scripts\dev.ps1 -Task build
```

Run backend and frontend in two terminals:

```powershell
.\scripts\dev.ps1 -Task dev-api
.\scripts\dev.ps1 -Task dev-web
```

#### macOS (ARM64) & Linux

Requires Python 3.11+, Node.js 22+, and `make`:

```bash
make setup
make lint
make test
make build
make dev
```

### Docker Compose

```bash
docker compose config -q
docker compose up --build
```

- Web UI: `http://localhost:3000`
- Backend API health: `http://localhost:8000/healthz`

### Test Tiers

1. **Deterministic offline unit tests:** `services/api/tests/unit` (`pytest`) and `apps/web/tests` (`vitest`)
2. **Real-data integration tests:** `services/api/tests/integration` (requires local `.nc`/COG data, Phase 01+)
3. **Live provider smoke tests:** marked `live` in pytest (requires network/credentials, Phase 01+)
4. **Browser / Playwright E2E:** `apps/web/e2e` (Phase 07+)

### Data Attribution & Licensing

- **NASA EMIT L2A Reflectance:** NASA LP DAAC (`C2408750690-LPCLOUD`)
- **ESA Copernicus Sentinel-2 L2A:** Copernicus Sentinel data via Microsoft Planetary Computer STAC (`sentinel-2-l2a`)
- **Bundled Fonts:** Space Grotesk, IBM Plex Mono (`@fontsource`), and Geist Sans (`geist`) — bundled locally for offline operation without external font CDN requests.
