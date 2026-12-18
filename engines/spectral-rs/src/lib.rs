#![allow(clippy::useless_conversion)]

use numpy::{PyArray2, PyReadonlyArray1, PyReadonlyArray3, PyUntypedArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;
use rayon::ThreadPoolBuilder;

pub struct SamParams<'a> {
    pub reference: &'a [f64],
    pub active: &'a [bool],
    pub min_valid_bands: usize,
    pub eps: f64,
    pub max_threads: usize,
}

/// Pure-Rust single-pass Spectral Angle Mapper (SAM) kernel over an `(H, W, B)` BIP cube.
///
/// Zero 3D heap temporaries are allocated: accumulations happen per pixel in `f64`
/// scalar registers before writing `f32` radians (or `f32::NAN` when invalid).
pub fn sam_angle_kernel(
    cube: &[f32],
    height: usize,
    width: usize,
    bands: usize,
    params: &SamParams<'_>,
) -> Vec<f32> {
    let pixel_count = height * width;
    let mut out = vec![f32::NAN; pixel_count];

    let compute_pixel = |p_idx: usize| -> f32 {
        let base = p_idx * bands;
        let mut dot = 0.0_f64;
        let mut pix_norm_sq = 0.0_f64;
        let mut ref_norm_sq = 0.0_f64;
        let mut valid_count = 0_usize;

        for b in 0..bands {
            if !params.active[b] {
                continue;
            }
            let raw = cube[base + b] as f64;
            if !raw.is_finite() {
                continue;
            }
            let r_val = params.reference[b];
            dot += raw * r_val;
            pix_norm_sq += raw * raw;
            ref_norm_sq += r_val * r_val;
            valid_count += 1;
        }

        if valid_count < params.min_valid_bands {
            return f32::NAN;
        }
        let pix_norm = pix_norm_sq.sqrt();
        let ref_norm = ref_norm_sq.sqrt();
        if pix_norm <= params.eps || ref_norm <= params.eps {
            return f32::NAN;
        }
        let cos_theta = (dot / (pix_norm * ref_norm)).clamp(-1.0, 1.0);
        cos_theta.acos() as f32
    };

    // Only pay thread-pool coordination cost when total workload justifies it.
    let work_elements = pixel_count * bands;
    if work_elements >= 32_768 && params.max_threads > 1 {
        let threads = params.max_threads.min(num_cpus_bounded());
        if let Ok(pool) = ThreadPoolBuilder::new().num_threads(threads).build() {
            pool.install(|| {
                out.par_iter_mut().enumerate().for_each(|(p_idx, dst)| {
                    *dst = compute_pixel(p_idx);
                });
            });
            return out;
        }
    }

    for (p_idx, dst) in out.iter_mut().enumerate() {
        *dst = compute_pixel(p_idx);
    }
    out
}

fn num_cpus_bounded() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .min(8)
}

#[pyfunction]
#[pyo3(signature = (cube_bip, reference_vector, active_band_mask, min_valid_bands=4, eps=1e-6, max_threads=4))]
#[allow(clippy::useless_conversion)]
fn compute_sam_angle_f32<'py>(
    py: Python<'py>,
    cube_bip: PyReadonlyArray3<'py, f32>,
    reference_vector: PyReadonlyArray1<'py, f64>,
    active_band_mask: PyReadonlyArray1<'py, bool>,
    min_valid_bands: usize,
    eps: f64,
    max_threads: usize,
) -> PyResult<Bound<'py, PyArray2<f32>>> {
    let shape = cube_bip.shape();
    let (h, w, b) = (shape[0], shape[1], shape[2]);

    if reference_vector.len() != b || active_band_mask.len() != b {
        return Err(PyValueError::new_err(
            "reference_vector and active_band_mask must match cube band count",
        ));
    }
    if h == 0 || w == 0 {
        return Ok(PyArray2::zeros_bound(py, [h, w], false));
    }

    // Borrow contiguous slices if already C-order, or materialize owned contiguous buffer safely.
    let cube_owned: Vec<f32>;
    let cube_slice: &[f32] = match cube_bip.as_slice() {
        Ok(s) => s,
        Err(_) => {
            cube_owned = cube_bip.as_array().iter().copied().collect();
            &cube_owned
        }
    };
    let ref_vec: Vec<f64> = reference_vector.as_array().iter().copied().collect();
    let act_vec: Vec<bool> = active_band_mask.as_array().iter().copied().collect();

    let result_flat = py.allow_threads(|| {
        let params = SamParams {
            reference: &ref_vec,
            active: &act_vec,
            min_valid_bands,
            eps,
            max_threads,
        };
        sam_angle_kernel(cube_slice, h, w, b, &params)
    });

    PyArray2::from_vec2_bound(
        py,
        &result_flat
            .chunks_exact(w)
            .map(|row| row.to_vec())
            .collect::<Vec<Vec<f32>>>(),
    )
    .map_err(|e| PyValueError::new_err(format!("Failed building NumPy array: {e}")))
}

#[pymodule]
fn spectraearth_rs(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(compute_sam_angle_f32, m)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sam_identical_and_orthogonal_and_nan() {
        // Pixel 0: identical multiple of ref -> 0.0 rad
        // Pixel 1: zero norm -> NAN
        // Pixel 2: only 2 finite valid bands (< min_valid_bands=4) -> NAN
        let cube: Vec<f32> = vec![
            0.2, 0.4, 0.6, 0.8, 0.1, // p0
            0.0, 0.0, 0.0, 0.0, 0.5, // p1
            0.2, 0.4, f32::NAN, f32::NAN, 0.5, // p2
        ];
        let reference = vec![0.1, 0.2, 0.3, 0.4, 0.9];
        let active = vec![true, true, true, true, false];

        let params = SamParams {
            reference: &reference,
            active: &active,
            min_valid_bands: 4,
            eps: 1e-6,
            max_threads: 2,
        };
        let out = sam_angle_kernel(&cube, 1, 3, 5, &params);
        assert!(out[0].abs() < 1e-5, "expected ~0 angle, got {}", out[0]);
        assert!(out[1].is_nan(), "zero norm must yield NaN");
        assert!(out[2].is_nan(), "insufficient overlap must yield NaN");
    }

    #[test]
    fn test_sam_exact_known_angle() {
        // v1 = [1, 0, 1, 0], ref = [1, 1, 1, 1] => cos = 2 / (sqrt(2)*2) = 1/sqrt(2) => pi/4
        let cube: Vec<f32> = vec![1.0, 0.0, 1.0, 0.0];
        let reference = vec![1.0, 1.0, 1.0, 1.0];
        let active = vec![true, true, true, true];
        let params = SamParams {
            reference: &reference,
            active: &active,
            min_valid_bands: 4,
            eps: 1e-6,
            max_threads: 1,
        };
        let out = sam_angle_kernel(&cube, 1, 1, 4, &params);
        let expected = std::f32::consts::FRAC_PI_4;
        assert!((out[0] - expected).abs() < 1e-5);
    }
}
