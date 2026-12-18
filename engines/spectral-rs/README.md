# engines/spectral-rs

Reserved optional Rust/PyO3 + Rayon acceleration module.

Per `docs/architecture.md` and `AGENTS.md`, Python native libraries (NumPy/SciPy/rasterio/xarray) remain the baseline. Implement Rust acceleration here only after profiling a measured bottleneck and verifying strict numerical parity.
