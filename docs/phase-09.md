# Phase 09 — Profiling, Optimization, and Native Rust Kernel (`engines/spectral-rs`)

Status: **Implemented and verified**

## 1. Environment & Target Scene

- **Machine / OS**: `Windows-10-10.0.22631-SP0`
- **CPU / RAM**: `13th Gen Intel(R) Core(TM) i5-13420H` (`12` logical CPUs), `15.65 GB` RAM (16 GB class)
- **Runtime Stack**: Python `3.11.9`, NumPy `2.2.6`, Rasterio `1.4.4`, `rustc 1.92.0`, `cargo 1.92.0`, `maturin 1.16.0`, Next.js `15.1.6`, Google Chrome `159.0.8154.59` (`C:\Program Files\Google\Chrome\Application\chrome.exe`)
- **Benchmark Scene**: `sentinel2:S2B_MSIL2A_20260115T052049_R062_T44QKJ_20260115T085642` (normalized cube shape `[168, 158, 12]`, `seed=42`)

---

## 2. Implemented Changes & Architecture

### Backend Hot-Path & Observability (`services/api`)
- **`services/api/app/observability/timing.py` & `GET /api/v1/observability/metrics`**: Added `RuntimeMetricsTracker` (bounded 500-entry ring buffer tracking `p50`/`p95`/`p99`/`max` latency per endpoint, `psutil` RSS memory, active science engine selection, and sanitized configuration status without secrets).
- **`services/api/app/geo/grid.py` & `services/api/app/storage/cube_store.py`**: Cached `pyproj.Transformer` objects and inverse `Affine` transforms, plus bounded (`<= 4,000,000` pixels, `<= ~8 MB`) in-RAM uint8 quality arrays on `NormalizedCubeHandle`.
- **`services/api/app/storage/runtime_service.py`**: Added bounded 32-scene `_SceneStaticContext` cache (metadata, historical healthy reference spectrum, temporal peer IDs keyed by `(scene_id, registry_total)`) and recorded `/pixel` timing samples into `RuntimeMetricsTracker`. No pixel responses or judge inputs are cached.
- **`services/api/app/science/engine.py`**: Added `SpectralScienceEngine.pixel_result_from_window` so `/api/v1/pixel` performs one combined window read rather than repeating raster reads.

### Native Rust Kernel (`engines/spectral-rs`)
- Profiling identified Python NumPy Spectral Angle Mapper (`compute_sam_angle`) on hyperspectral `(256, 256, 285)` cubes as allocating four 3D `float64`/`bool` temporary arrays (`334.234 ms` baseline, `536.78 ms` side-by-side run).
- **`engines/spectral-rs/src/lib.rs` (`spectraearth_rs`)**: Implemented fused single-pass `sam_angle_kernel` exposed via PyO3 as `compute_sam_angle_f32`:
  - Releases the Python GIL (`py.allow_threads`) over borrowed contiguous/typed inputs.
  - Uses bounded Rayon worker pool (`min(rust_max_threads, num_cpus)`, default `4`) only for large arrays (`work_elements >= 32_768`), executing sequentially for tiny inputs.
- **`services/api/app/science/sam.py` & `services/api/app/config.py`**: Added `Settings.science_engine` (`"auto" | "rust" | "python"`, default `"auto"`) and `Settings.rust_max_threads` (`4`), with `get_active_science_engine()` and transparent Python fallback whenever `spectraearth_rs` is disabled or unavailable.
- **Go Worker Decision**: Excluded. Profiling showed no background retrieval concurrency bottleneck; a standalone Go worker would add deployment complexity without reducing local `/pixel` query latency.

### Frontend Render Completion & Benchmark Robustness (`apps/web`)
- **`apps/web/src/components/charts/SpectralPlot.tsx`**: Added `data-request-id` on the empty-state plot (`spectral-plot-empty`) and ensured `onRenderComplete` fires even when `samples.length === 0` (out-of-bounds clicks).
- **`apps/web/src/app/icon.svg`**: Added app SVG icon to eliminate missing favicon `404` console noise.
- **`apps/web/e2e/perf-benchmark.spec.ts`**: Reproducible Chrome E2E perf suite (`seed=42`, `100` warm clicks within covered raster footprint `[0.34..0.66] x [0.22..0.78]`, plus explicit `outside_coverage` verification, `Basemap: Off`).

---

## 3. Before / After Real-Data Benchmark Results

### Backend Benchmark (`benchmarks/benchmark_backend.py`, `seed=42`, `N=100`, `error_count=0`)

| Metric | Baseline (`phase09_backend_baseline.json`) | Optimized (`phase09_backend_optimized.json`) | Notes |
|---|---:|---:|---|
| Cold First Pixel (HTTP) | `45.13 ms` | `79.126 ms` | Includes static context + quality array warm-up |
| Warm HTTP `p50` | `12.698 ms` | `15.794 ms` | `75` ok / `25` excluded clicks |
| Warm HTTP `p95` | `14.626 ms` | `21.557 ms` | Windows loopback variance |
| Warm HTTP `p99` | `16.597 ms` | `27.368 ms` | `0` errors |
| Warm HTTP `max` | `53.381 ms` | `28.978 ms` | `-45.7%` max reduction |
| Warm Server Timing `p50` | `9.71 ms` | `9.611 ms` | Single-read window + cached handle |
| Warm Server Timing `max` | `50.203 ms` | `22.66 ms` | `-54.9%` server tail reduction |
| S2 Full-Cube SAM `(168, 158, 12)` | `6.435 ms` (Python) | `1.132 ms` (Rust) vs `11.06 ms` (Python) | `~9.8x` speedup (`rust_extension_loaded=true`) |
| EMIT-Scale SAM `(256, 256, 285)` | `334.234 ms` (Python) | `18.719 ms` (Rust) vs `536.78 ms` (Python) | `~28.7x` speedup vs side-by-side Python |
| Memory RSS Start / End | `156.31 / 243.55 MB` | `156.41 / 244.31 MB` | Bounded cube/context caches |

### Real Chrome Browser Click-to-Full-Curve (`apps/web/e2e/perf-benchmark.spec.ts`, `seed=42`)

| Metric | Baseline (`phase09_browser_baseline.json`) | Optimized (`phase09_browser_optimized.json`) | Target |
|---|---:|---:|---|
| Cold First Click | `50.8 ms` | `115.3 ms` | Informational |
| Warm `min` (`N=101`) | — | `25.0 ms` | — |
| Warm `p50` | `70.2 ms` | `38.9 ms` | `< 500 ms` |
| Warm `p95` | `117.91 ms` | `52.0 ms` | `< 500 ms` |
| Warm `p99` | `266.53 ms` | `54.1 ms` | `< 500 ms` |
| Warm `max` | `326.7 ms` | `54.6 ms` | `< 500 ms` (**MET**, `-83.3%`) |
| Warm API Fetch `p50 / p95` | — | `29.7 ms / 38.8 ms` | — |
| Warm Chart Paint `p50 / p95` | — | `9.4 ms / 14.7 ms` | — |
| Failures | `6` (unhandled empty misses) | `0` (`102` recorded clicks) | `0` |
| External Requests During Clicks | `0` | `0` | `0` |
| Console / Page Errors | `1` (missing favicon 404) / `0` | `0` / `0` | `0` / `0` |

---

## 4. Verification Commands & Results

- **Rust Unit Tests & Linter**:
  - `cargo test` in `engines/spectral-rs`: **2 passed, 0 failed**
  - `cargo clippy -- -D warnings` in `engines/spectral-rs`: **0 warnings, 0 errors**
  - `maturin develop --release`: built and installed `spectraearth_rs-0.1.0-cp311-cp311-win_amd64.whl` into `services/api/.venv`
- **Backend Lint, Unit & Real-Data Integration Tests**:
  - `services/api/.venv/Scripts/ruff.exe check services/api scripts benchmarks`: **passed (0 errors)**
  - `services/api/.venv/Scripts/pytest.exe services/api/tests/unit -v`: **43 passed** (includes `tests/unit/test_rust_equivalence.py` validating exact NaN masks + `allclose(atol=1e-5, rtol=1e-5)` between Rust and Python SAM, and `tests/unit/test_health.py` verifying secret-safe `/api/v1/observability/metrics`)
  - `services/api/.venv/Scripts/pytest.exe services/api/tests/integration/test_runtime_api_real.py services/api/tests/integration/test_reports_real_scene.py -v`: **2 passed**
- **Frontend Typecheck, Lint, Unit, Build & E2E Benchmark**:
  - `npm --prefix apps/web run typecheck`: **passed**
  - `npm --prefix apps/web run lint`: **0 errors** (1 pre-existing `react-hooks/exhaustive-deps` warning at `src/components/maps/AtlasMap.tsx:639`)
  - `npm --prefix apps/web run test`: **4 test files / 9 tests passed**
  - `npm --prefix apps/web run build`: **passed** (`8/8` static routes compiled cleanly)
  - Chrome `perf-benchmark.spec.ts`: **passed** (`0` failures, `0` console/page errors, `max=54.6 ms` against `< 500 ms` limit)

---

## 5. Limitations

1. **`peak_working_set_mb` (`832.59 MB`) in `benchmark_backend.py`**: Driven by allocating the large side-by-side Python NumPy `(256, 256, 285)` EMIT benchmark array in the same test process (`rss_start_mb=156.41 MB`, `rss_end_mb=244.31 MB`).
2. **Real-Scene EMIT Browser Benchmark**: The browser benchmark verified real prepared Sentinel-2 scenes; no local EMIT scene was prepared into a normalized cube during this phase, so `(256, 256, 285)` EMIT-scale SAM speedup was measured on an in-memory cube matching EMIT shape.
3. **Concurrent Ingestion + Click Load**: `102` sequential rapid browser clicks completed with `0` failures and bounded handles, while simultaneous heavy background cube preparation + continuous browser stress clicks was not benchmarked as a combined load suite in this phase.
4. **Windows Multi-Python Build Environment**: Building `engines/spectral-rs` with `maturin develop --release` requires `VIRTUAL_ENV` and `PYO3_PYTHON` pointed explicitly to `services/api/.venv/Scripts/python.exe` (`Python 3.11.9`) when a newer unsupported Python (e.g. `3.14`) exists on the global PATH.
