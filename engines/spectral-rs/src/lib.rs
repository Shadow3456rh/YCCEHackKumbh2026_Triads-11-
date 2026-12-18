#![allow(clippy::useless_conversion)]
#![allow(clippy::too_many_arguments)]

use numpy::{
    PyArray1, PyArray2, PyArrayMethods, PyReadonlyArray1, PyReadonlyArray2, PyReadonlyArray3,
    PyUntypedArrayMethods,
};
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

fn num_cpus_bounded() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .min(8)
}

fn run_parallel_chunks<F>(total_len: usize, work_elements: usize, max_threads: usize, op: F)
where
    F: Fn(usize, usize) + Sync + Send,
{
    if work_elements >= 32_768 && max_threads > 1 && total_len > 0 {
        let threads = max_threads.min(num_cpus_bounded());
        if let Ok(pool) = ThreadPoolBuilder::new().num_threads(threads).build() {
            let chunk_size = (total_len / (threads * 4)).max(256);
            pool.install(|| {
                (0..total_len)
                    .into_par_iter()
                    .step_by(chunk_size)
                    .for_each(|start| {
                        let end = (start + chunk_size).min(total_len);
                        op(start, end);
                    });
            });
            return;
        }
    }
    op(0, total_len);
}

#[inline]
fn extract_contiguous_f32<'a>(
    arr: &'a PyReadonlyArray3<'_, f32>,
    buf: &'a mut Vec<f32>,
) -> &'a [f32] {
    match arr.as_slice() {
        Ok(s) => s,
        Err(_) => {
            *buf = arr.as_array().iter().copied().collect();
            buf.as_slice()
        }
    }
}

#[inline]
fn extract_contiguous_2d_f32<'a>(
    arr: &'a PyReadonlyArray2<'_, f32>,
    buf: &'a mut Vec<f32>,
) -> &'a [f32] {
    match arr.as_slice() {
        Ok(s) => s,
        Err(_) => {
            *buf = arr.as_array().iter().copied().collect();
            buf.as_slice()
        }
    }
}

#[inline]
fn extract_contiguous_2d_bool<'a>(
    arr: &'a PyReadonlyArray2<'_, bool>,
    buf: &'a mut Vec<bool>,
) -> &'a [bool] {
    match arr.as_slice() {
        Ok(s) => s,
        Err(_) => {
            *buf = arr.as_array().iter().copied().collect();
            buf.as_slice()
        }
    }
}

#[inline]
fn extract_contiguous_2d_i32<'a>(
    arr: &'a PyReadonlyArray2<'_, i32>,
    buf: &'a mut Vec<i32>,
) -> &'a [i32] {
    match arr.as_slice() {
        Ok(s) => s,
        Err(_) => {
            *buf = arr.as_array().iter().copied().collect();
            buf.as_slice()
        }
    }
}

#[inline]
fn vec_to_pyarray2<'py, T: numpy::Element>(
    py: Python<'py>,
    vec: Vec<T>,
    h: usize,
    w: usize,
) -> PyResult<Bound<'py, PyArray2<T>>> {
    PyArray1::from_vec_bound(py, vec)
        .reshape([h, w])
        .map_err(|e| PyValueError::new_err(format!("Failed reshaping NumPy array: {e}")))
}

#[inline]
fn norm_diff_scalar(a: f64, b: f64, eps: f64) -> f32 {
    if !a.is_finite() || !b.is_finite() {
        return f32::NAN;
    }
    let den = a + b;
    if den.abs() <= eps {
        return f32::NAN;
    }
    ((a - b) / den) as f32
}

#[inline]
fn ratio_minus_one_scalar(a: f64, b: f64, eps: f64) -> f32 {
    if !a.is_finite() || !b.is_finite() || b <= eps {
        return f32::NAN;
    }
    ((a / b) - 1.0) as f32
}

/// Pure-Rust single-pass Spectral Angle Mapper (SAM) kernel over an `(H, W, B)` BIP cube.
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

pub struct Sentinel2IndexOutputs {
    pub ndvi: Vec<f32>,
    pub ndre: Vec<f32>,
    pub ndmi: Vec<f32>,
    pub ci_red_edge: Vec<f32>,
    pub bsi: Vec<f32>,
}

/// Fused single-pass Sentinel-2 vegetation and soil indices kernel over `(H, W, B)` BIP cube.
pub fn sentinel2_indices_kernel(
    cube: &[f32],
    height: usize,
    width: usize,
    bands: usize,
    b02_idx: i32,
    b04_idx: i32,
    b05_idx: i32,
    b08_idx: i32,
    b8a_idx: i32,
    b11_idx: i32,
    max_threads: usize,
) -> Sentinel2IndexOutputs {
    let n = height * width;
    let mut ndvi = vec![f32::NAN; n];
    let mut ndre = vec![f32::NAN; n];
    let mut ndmi = vec![f32::NAN; n];
    let mut ci_red_edge = vec![f32::NAN; n];
    let mut bsi = vec![f32::NAN; n];

    let valid_idx = |idx: i32| -> Option<usize> {
        if idx >= 0 && (idx as usize) < bands {
            Some(idx as usize)
        } else {
            None
        }
    };

    let i_b02 = valid_idx(b02_idx);
    let i_b04 = valid_idx(b04_idx);
    let i_b05 = valid_idx(b05_idx);
    let i_b08 = valid_idx(b08_idx);
    let i_b8a = valid_idx(b8a_idx);
    let i_b11 = valid_idx(b11_idx);

    let ndvi_ptr = ndvi.as_mut_ptr() as usize;
    let ndre_ptr = ndre.as_mut_ptr() as usize;
    let ndmi_ptr = ndmi.as_mut_ptr() as usize;
    let ci_ptr = ci_red_edge.as_mut_ptr() as usize;
    let bsi_ptr = bsi.as_mut_ptr() as usize;

    run_parallel_chunks(n, n * 6, max_threads, |start, end| {
        // SAFETY: Disjoint index range [start, end) per chunk, bounded by n.
        let ndvi_s = unsafe { std::slice::from_raw_parts_mut(ndvi_ptr as *mut f32, n) };
        let ndre_s = unsafe { std::slice::from_raw_parts_mut(ndre_ptr as *mut f32, n) };
        let ndmi_s = unsafe { std::slice::from_raw_parts_mut(ndmi_ptr as *mut f32, n) };
        let ci_s = unsafe { std::slice::from_raw_parts_mut(ci_ptr as *mut f32, n) };
        let bsi_s = unsafe { std::slice::from_raw_parts_mut(bsi_ptr as *mut f32, n) };

        for p in start..end {
            let base = p * bands;
            let b02 = i_b02.map(|i| cube[base + i] as f64);
            let b04 = i_b04.map(|i| cube[base + i] as f64);
            let b05 = i_b05.map(|i| cube[base + i] as f64);
            let b08 = i_b08.map(|i| cube[base + i] as f64);
            let b8a = i_b8a.map(|i| cube[base + i] as f64);
            let b11 = i_b11.map(|i| cube[base + i] as f64);

            if let (Some(v8), Some(v4)) = (b08, b04) {
                ndvi_s[p] = norm_diff_scalar(v8, v4, 1e-6);
            }
            if let (Some(v8a), Some(v5)) = (b8a, b05) {
                ndre_s[p] = norm_diff_scalar(v8a, v5, 1e-6);
                ci_s[p] = ratio_minus_one_scalar(v8a, v5, 1e-4);
            }
            if let (Some(v8a), Some(v11)) = (b8a, b11) {
                ndmi_s[p] = norm_diff_scalar(v8a, v11, 1e-6);
            }
            if let (Some(v11), Some(v4), Some(v8), Some(v2)) = (b11, b04, b08, b02) {
                bsi_s[p] = norm_diff_scalar(v11 + v4, v8 + v2, 1e-6);
            }
        }
    });

    Sentinel2IndexOutputs {
        ndvi,
        ndre,
        ndmi,
        ci_red_edge,
        bsi,
    }
}

pub struct EmitIndexOutputs {
    pub ndvi: Vec<f32>,
    pub ndre: Vec<f32>,
    pub ndmi: Vec<f32>,
    pub ci_red_edge: Vec<f32>,
    pub bsi: Vec<f32>,
    pub red_edge_slope: Vec<f32>,
}

/// Fused single-pass EMIT bandpass aggregation + spectral indices kernel over `(H, W, B)` cube.
pub fn emit_indices_kernel(
    cube: &[f32],
    height: usize,
    width: usize,
    bands: usize,
    blue_mask: &[bool],
    red_mask: &[bool],
    re_low_mask: &[bool],
    re_high_mask: &[bool],
    nir_mask: &[bool],
    swir1_mask: &[bool],
    re_low_nm: Option<f64>,
    re_high_nm: Option<f64>,
    max_threads: usize,
) -> EmitIndexOutputs {
    let n = height * width;
    let mut ndvi = vec![f32::NAN; n];
    let mut ndre = vec![f32::NAN; n];
    let mut ndmi = vec![f32::NAN; n];
    let mut ci_red_edge = vec![f32::NAN; n];
    let mut bsi = vec![f32::NAN; n];
    let mut red_edge_slope = vec![f32::NAN; n];

    let slope_denom = match (re_low_nm, re_high_nm) {
        (Some(lo), Some(hi)) if (hi - lo) > 1.0 => Some(hi - lo),
        _ => None,
    };

    // Compact index lists so pixels only touch bands participating in at least one window.
    let blue_idx: Vec<usize> = (0..bands).filter(|&b| blue_mask[b]).collect();
    let red_idx: Vec<usize> = (0..bands).filter(|&b| red_mask[b]).collect();
    let re_low_idx: Vec<usize> = (0..bands).filter(|&b| re_low_mask[b]).collect();
    let re_high_idx: Vec<usize> = (0..bands).filter(|&b| re_high_mask[b]).collect();
    let nir_idx: Vec<usize> = (0..bands).filter(|&b| nir_mask[b]).collect();
    let swir1_idx: Vec<usize> = (0..bands).filter(|&b| swir1_mask[b]).collect();

    let avg_window = |base: usize, idxs: &[usize]| -> f64 {
        if idxs.is_empty() {
            return f64::NAN;
        }
        let mut sum = 0.0_f64;
        let mut cnt = 0_usize;
        for &b in idxs {
            let v = cube[base + b] as f64;
            if v.is_finite() {
                sum += v;
                cnt += 1;
            }
        }
        if cnt > 0 {
            (sum / (cnt as f64)) as f32 as f64
        } else {
            f64::NAN
        }
    };

    let ndvi_ptr = ndvi.as_mut_ptr() as usize;
    let ndre_ptr = ndre.as_mut_ptr() as usize;
    let ndmi_ptr = ndmi.as_mut_ptr() as usize;
    let ci_ptr = ci_red_edge.as_mut_ptr() as usize;
    let bsi_ptr = bsi.as_mut_ptr() as usize;
    let slope_ptr = red_edge_slope.as_mut_ptr() as usize;

    let active_bands = blue_idx.len()
        + red_idx.len()
        + re_low_idx.len()
        + re_high_idx.len()
        + nir_idx.len()
        + swir1_idx.len();

    run_parallel_chunks(n, n * active_bands.max(1), max_threads, |start, end| {
        let ndvi_s = unsafe { std::slice::from_raw_parts_mut(ndvi_ptr as *mut f32, n) };
        let ndre_s = unsafe { std::slice::from_raw_parts_mut(ndre_ptr as *mut f32, n) };
        let ndmi_s = unsafe { std::slice::from_raw_parts_mut(ndmi_ptr as *mut f32, n) };
        let ci_s = unsafe { std::slice::from_raw_parts_mut(ci_ptr as *mut f32, n) };
        let bsi_s = unsafe { std::slice::from_raw_parts_mut(bsi_ptr as *mut f32, n) };
        let slope_s = unsafe { std::slice::from_raw_parts_mut(slope_ptr as *mut f32, n) };

        for p in start..end {
            let base = p * bands;
            let blue = avg_window(base, &blue_idx);
            let red = avg_window(base, &red_idx);
            let re_low = avg_window(base, &re_low_idx);
            let re_high = avg_window(base, &re_high_idx);
            let nir = avg_window(base, &nir_idx);
            let swir1 = avg_window(base, &swir1_idx);

            ndvi_s[p] = norm_diff_scalar(nir, red, 1e-6);
            ndre_s[p] = norm_diff_scalar(nir, re_low, 1e-6);
            ndmi_s[p] = norm_diff_scalar(nir, swir1, 1e-6);
            ci_s[p] = ratio_minus_one_scalar(nir, re_low, 1e-4);
            bsi_s[p] = norm_diff_scalar(swir1 + red, nir + blue, 1e-6);

            if let Some(denom) = slope_denom {
                if re_high.is_finite() && re_low.is_finite() {
                    slope_s[p] = ((re_high - re_low) / denom) as f32;
                }
            }
        }
    });

    EmitIndexOutputs {
        ndvi,
        ndre,
        ndmi,
        ci_red_edge,
        bsi,
        red_edge_slope,
    }
}

pub struct SeverityOutputs {
    pub score: Vec<f32>,
    pub category_code: Vec<u8>,
    pub ndvi_deficit: Vec<f32>,
    pub ndre_deficit: Vec<f32>,
    pub ndmi_deficit: Vec<f32>,
    pub sam_norm: Vec<f32>,
    pub counts: [u64; 5],
}

#[inline]
fn scaled_deficit_scalar(val: f64, healthy: f64, stressed: f64) -> f32 {
    let denom = healthy - stressed;
    if !val.is_finite() || denom.abs() <= 1e-6 {
        return f32::NAN;
    }
    ((healthy - val) / denom).clamp(0.0, 1.0) as f32
}

/// Fused single-pass stress severity scorer and category counter.
pub fn severity_kernel(
    ndvi: &[f32],
    ndre: &[f32],
    ndmi: &[f32],
    sam_angle: &[f32],
    eligible_mask: &[bool],
    targets: &[f64; 7],
    weights: &[f64; 4],
    thresholds: &[f64; 3],
    max_threads: usize,
) -> SeverityOutputs {
    let n = ndvi.len();
    let mut score = vec![f32::NAN; n];
    let mut category_code = vec![0_u8; n];
    let mut ndvi_deficit = vec![f32::NAN; n];
    let mut ndre_deficit = vec![f32::NAN; n];
    let mut ndmi_deficit = vec![f32::NAN; n];
    let mut sam_norm = vec![f32::NAN; n];

    let [ndvi_h, ndvi_s, ndre_h, ndre_s, ndmi_h, ndmi_s, sam_max] = *targets;
    let [w_ndvi, w_ndre, w_ndmi, w_sam] = *weights;
    let [h_max, m_max, mod_max] = *thresholds;

    let score_ptr = score.as_mut_ptr() as usize;
    let cat_ptr = category_code.as_mut_ptr() as usize;
    let ndvi_d_ptr = ndvi_deficit.as_mut_ptr() as usize;
    let ndre_d_ptr = ndre_deficit.as_mut_ptr() as usize;
    let ndmi_d_ptr = ndmi_deficit.as_mut_ptr() as usize;
    let sam_n_ptr = sam_norm.as_mut_ptr() as usize;

    run_parallel_chunks(n, n * 6, max_threads, |start, end| {
        let score_s = unsafe { std::slice::from_raw_parts_mut(score_ptr as *mut f32, n) };
        let cat_s = unsafe { std::slice::from_raw_parts_mut(cat_ptr as *mut u8, n) };
        let ndvi_d_s = unsafe { std::slice::from_raw_parts_mut(ndvi_d_ptr as *mut f32, n) };
        let ndre_d_s = unsafe { std::slice::from_raw_parts_mut(ndre_d_ptr as *mut f32, n) };
        let ndmi_d_s = unsafe { std::slice::from_raw_parts_mut(ndmi_d_ptr as *mut f32, n) };
        let sam_n_s = unsafe { std::slice::from_raw_parts_mut(sam_n_ptr as *mut f32, n) };

        for p in start..end {
            let d_ndvi = scaled_deficit_scalar(ndvi[p] as f64, ndvi_h, ndvi_s);
            let d_ndre = scaled_deficit_scalar(ndre[p] as f64, ndre_h, ndre_s);
            let d_ndmi = scaled_deficit_scalar(ndmi[p] as f64, ndmi_h, ndmi_s);
            let sam_raw = sam_angle[p] as f64;
            let n_sam = if sam_raw.is_finite() {
                (sam_raw / sam_max).clamp(0.0, 1.0) as f32
            } else {
                f32::NAN
            };

            ndvi_d_s[p] = d_ndvi;
            ndre_d_s[p] = d_ndre;
            ndmi_d_s[p] = d_ndmi;
            sam_n_s[p] = n_sam;

            let mut w_sum = 0.0_f64;
            let mut wt_total = 0.0_f64;
            if d_ndvi.is_finite() {
                w_sum += (d_ndvi as f64) * w_ndvi;
                wt_total += w_ndvi;
            }
            if d_ndre.is_finite() {
                w_sum += (d_ndre as f64) * w_ndre;
                wt_total += w_ndre;
            }
            if d_ndmi.is_finite() {
                w_sum += (d_ndmi as f64) * w_ndmi;
                wt_total += w_ndmi;
            }
            if n_sam.is_finite() {
                w_sum += (n_sam as f64) * w_sam;
                wt_total += w_sam;
            }

            if eligible_mask[p] && wt_total > 0.5 {
                let sc = (w_sum / wt_total).clamp(0.0, 1.0) as f32;
                score_s[p] = sc;
                let sc64 = sc as f64;
                cat_s[p] = if sc64 < h_max {
                    1
                } else if sc64 < m_max {
                    2
                } else if sc64 < mod_max {
                    3
                } else {
                    4
                };
            }
        }
    });

    let mut counts = [0_u64; 5];
    for &c in &category_code {
        if (c as usize) < 5 {
            counts[c as usize] += 1;
        }
    }

    SeverityOutputs {
        score,
        category_code,
        ndvi_deficit,
        ndre_deficit,
        ndmi_deficit,
        sam_norm,
        counts,
    }
}

pub struct ConfounderMaskOutputs {
    pub bitmask: Vec<u16>,
    pub valid_observation_mask: Vec<bool>,
    pub eligible_mask: Vec<bool>,
    pub reason_counts: [u64; 9],
}

/// Fused quality class exclusion and spectral + persistence confounder rejection kernel.
pub fn confounder_masks_kernel(
    cube: &[f32],
    bands: usize,
    quality_class: &[i32],
    valid_data_mask: &[bool],
    is_sentinel2: bool,
    blue: &[f32],
    green: &[f32],
    red: &[f32],
    swir1: &[f32],
    ndvi: &[f32],
    ndre: &[f32],
    bsi: &[f32],
    sam_angle: &[f32],
    historical_max_ndvi: Option<&[f32]>,
    scl_lut: &[u16; 256],
    roof_params: &[f64; 6],
    soil_params: &[f64; 4],
    max_threads: usize,
) -> ConfounderMaskOutputs {
    let n = quality_class.len();
    let mut bitmask = vec![0_u16; n];
    let mut valid_observation_mask = vec![false; n];
    let mut eligible_mask = vec![false; n];

    const BIT_NODATA: u16 = 1 << 0;
    const BIT_CLOUD: u16 = 1 << 1;
    const BIT_SHADOW: u16 = 1 << 2;
    const BIT_WATER: u16 = 1 << 3;
    const BIT_SNOW_ICE: u16 = 1 << 4;
    const BIT_EMIT_QUALITY: u16 = 1 << 5;
    const BIT_BRIGHT_ROOF: u16 = 1 << 6;
    const BIT_BARE_SOIL: u16 = 1 << 7;
    const BIT_INSUFFICIENT_BANDS: u16 = 1 << 8;

    let [roof_blue_min, roof_red_min, roof_vis_min, roof_swir1_min, roof_ndvi_max, roof_hist_min] =
        *roof_params;
    let [soil_ndvi_max, soil_ndre_max, soil_bsi_min, soil_hist_min] = *soil_params;

    let bm_ptr = bitmask.as_mut_ptr() as usize;
    let vo_ptr = valid_observation_mask.as_mut_ptr() as usize;
    let el_ptr = eligible_mask.as_mut_ptr() as usize;

    run_parallel_chunks(n, n * (bands + 8), max_threads, |start, end| {
        let bm_s = unsafe { std::slice::from_raw_parts_mut(bm_ptr as *mut u16, n) };
        let vo_s = unsafe { std::slice::from_raw_parts_mut(vo_ptr as *mut bool, n) };
        let el_s = unsafe { std::slice::from_raw_parts_mut(el_ptr as *mut bool, n) };

        for p in start..end {
            let mut any_finite = false;
            if valid_data_mask[p] {
                let base = p * bands;
                for b in 0..bands {
                    if cube[base + b].is_finite() {
                        any_finite = true;
                        break;
                    }
                }
            }

            let q_val = quality_class[p];
            let mut bm = 0_u16;
            if !any_finite {
                bm |= BIT_NODATA;
            }
            if is_sentinel2 {
                if q_val >= 0 && q_val < 256 {
                    bm |= scl_lut[q_val as usize];
                }
            } else if q_val == 0 {
                bm |= BIT_EMIT_QUALITY;
            }

            let base_valid = (bm
                & (BIT_NODATA
                    | BIT_CLOUD
                    | BIT_SHADOW
                    | BIT_WATER
                    | BIT_SNOW_ICE
                    | BIT_EMIT_QUALITY))
                == 0;

            let ndvi_v = ndvi[p] as f64;
            let sam_v = sam_angle[p] as f64;
            if base_valid && (!ndvi_v.is_finite() || !sam_v.is_finite()) {
                bm |= BIT_INSUFFICIENT_BANDS;
                bm_s[p] = bm;
                continue;
            }
            if !base_valid {
                bm_s[p] = bm;
                continue;
            }

            vo_s[p] = true;

            let hist = historical_max_ndvi.map_or(f64::NAN, |h| h[p] as f64);
            let hist_roof = hist.is_finite() && hist >= roof_hist_min;
            let hist_soil = hist.is_finite() && hist >= soil_hist_min;

            let b_v = blue[p] as f64;
            let g_v = green[p] as f64;
            let r_v = red[p] as f64;
            let s1_v = swir1[p] as f64;
            let vis_mean = (b_v + g_v + r_v) / 3.0;

            let bright_roof = b_v.is_finite()
                && r_v.is_finite()
                && s1_v.is_finite()
                && b_v >= roof_blue_min
                && r_v >= roof_red_min
                && vis_mean >= roof_vis_min
                && s1_v >= roof_swir1_min
                && ndvi_v <= roof_ndvi_max
                && !hist_roof;

            let ndre_v = ndre[p] as f64;
            let bsi_v = bsi[p] as f64;
            let bare_soil = !bright_roof
                && ndre_v.is_finite()
                && bsi_v.is_finite()
                && ndvi_v <= soil_ndvi_max
                && ndre_v <= soil_ndre_max
                && bsi_v >= soil_bsi_min
                && !hist_soil;

            if bright_roof {
                bm |= BIT_BRIGHT_ROOF;
            }
            if bare_soil {
                bm |= BIT_BARE_SOIL;
            }
            bm_s[p] = bm;
            el_s[p] = !bright_roof && !bare_soil;
        }
    });

    let mut reason_counts = [0_u64; 9];
    for &bm in &bitmask {
        if bm == 0 {
            continue;
        }
        for (bit_idx, slot) in reason_counts.iter_mut().enumerate() {
            if (bm & (1_u16 << bit_idx)) != 0 {
                *slot += 1;
            }
        }
    }

    ConfounderMaskOutputs {
        bitmask,
        valid_observation_mask,
        eligible_mask,
        reason_counts,
    }
}

#[pyfunction]
#[pyo3(signature = (cube_bip, reference_vector, active_band_mask, min_valid_bands=4, eps=1e-6, max_threads=4))]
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

    let mut cube_buf = Vec::new();
    let cube_slice = extract_contiguous_f32(&cube_bip, &mut cube_buf);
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

    vec_to_pyarray2(py, result_flat, h, w)
}

#[pyfunction]
#[pyo3(signature = (cube_bip, b02_idx, b04_idx, b05_idx, b08_idx, b8a_idx, b11_idx, max_threads=4))]
fn compute_sentinel2_indices_f32<'py>(
    py: Python<'py>,
    cube_bip: PyReadonlyArray3<'py, f32>,
    b02_idx: i32,
    b04_idx: i32,
    b05_idx: i32,
    b08_idx: i32,
    b8a_idx: i32,
    b11_idx: i32,
    max_threads: usize,
) -> PyResult<(
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
)> {
    let shape = cube_bip.shape();
    let (h, w, b) = (shape[0], shape[1], shape[2]);
    if h == 0 || w == 0 {
        return Ok((
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
        ));
    }

    let mut cube_buf = Vec::new();
    let cube_slice = extract_contiguous_f32(&cube_bip, &mut cube_buf);
    let out = py.allow_threads(|| {
        sentinel2_indices_kernel(
            cube_slice,
            h,
            w,
            b,
            b02_idx,
            b04_idx,
            b05_idx,
            b08_idx,
            b8a_idx,
            b11_idx,
            max_threads,
        )
    });

    Ok((
        vec_to_pyarray2(py, out.ndvi, h, w)?,
        vec_to_pyarray2(py, out.ndre, h, w)?,
        vec_to_pyarray2(py, out.ndmi, h, w)?,
        vec_to_pyarray2(py, out.ci_red_edge, h, w)?,
        vec_to_pyarray2(py, out.bsi, h, w)?,
    ))
}

#[pyfunction]
#[pyo3(signature = (cube_bip, blue_mask, red_mask, re_low_mask, re_high_mask, nir_mask, swir1_mask, re_low_nm=None, re_high_nm=None, max_threads=4))]
fn compute_emit_indices_f32<'py>(
    py: Python<'py>,
    cube_bip: PyReadonlyArray3<'py, f32>,
    blue_mask: PyReadonlyArray1<'py, bool>,
    red_mask: PyReadonlyArray1<'py, bool>,
    re_low_mask: PyReadonlyArray1<'py, bool>,
    re_high_mask: PyReadonlyArray1<'py, bool>,
    nir_mask: PyReadonlyArray1<'py, bool>,
    swir1_mask: PyReadonlyArray1<'py, bool>,
    re_low_nm: Option<f64>,
    re_high_nm: Option<f64>,
    max_threads: usize,
) -> PyResult<(
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
)> {
    let shape = cube_bip.shape();
    let (h, w, b) = (shape[0], shape[1], shape[2]);
    if blue_mask.len() != b
        || red_mask.len() != b
        || re_low_mask.len() != b
        || re_high_mask.len() != b
        || nir_mask.len() != b
        || swir1_mask.len() != b
    {
        return Err(PyValueError::new_err(
            "All bandpass masks must match cube band count",
        ));
    }
    if h == 0 || w == 0 {
        return Ok((
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
        ));
    }

    let mut cube_buf = Vec::new();
    let cube_slice = extract_contiguous_f32(&cube_bip, &mut cube_buf);
    let blue_v: Vec<bool> = blue_mask.as_array().iter().copied().collect();
    let red_v: Vec<bool> = red_mask.as_array().iter().copied().collect();
    let re_low_v: Vec<bool> = re_low_mask.as_array().iter().copied().collect();
    let re_high_v: Vec<bool> = re_high_mask.as_array().iter().copied().collect();
    let nir_v: Vec<bool> = nir_mask.as_array().iter().copied().collect();
    let swir1_v: Vec<bool> = swir1_mask.as_array().iter().copied().collect();

    let out = py.allow_threads(|| {
        emit_indices_kernel(
            cube_slice,
            h,
            w,
            b,
            &blue_v,
            &red_v,
            &re_low_v,
            &re_high_v,
            &nir_v,
            &swir1_v,
            re_low_nm,
            re_high_nm,
            max_threads,
        )
    });

    Ok((
        vec_to_pyarray2(py, out.ndvi, h, w)?,
        vec_to_pyarray2(py, out.ndre, h, w)?,
        vec_to_pyarray2(py, out.ndmi, h, w)?,
        vec_to_pyarray2(py, out.ci_red_edge, h, w)?,
        vec_to_pyarray2(py, out.bsi, h, w)?,
        vec_to_pyarray2(py, out.red_edge_slope, h, w)?,
    ))
}

#[pyfunction]
#[pyo3(signature = (ndvi, ndre, ndmi, sam_angle, eligible_mask, targets, weights, thresholds, max_threads=4))]
fn compute_severity_f32<'py>(
    py: Python<'py>,
    ndvi: PyReadonlyArray2<'py, f32>,
    ndre: PyReadonlyArray2<'py, f32>,
    ndmi: PyReadonlyArray2<'py, f32>,
    sam_angle: PyReadonlyArray2<'py, f32>,
    eligible_mask: PyReadonlyArray2<'py, bool>,
    targets: PyReadonlyArray1<'py, f64>,
    weights: PyReadonlyArray1<'py, f64>,
    thresholds: PyReadonlyArray1<'py, f64>,
    max_threads: usize,
) -> PyResult<(
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<u8>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Bound<'py, PyArray2<f32>>,
    Vec<u64>,
)> {
    let shape = ndvi.shape();
    let (h, w) = (shape[0], shape[1]);
    if ndre.shape() != shape
        || ndmi.shape() != shape
        || sam_angle.shape() != shape
        || eligible_mask.shape() != shape
    {
        return Err(PyValueError::new_err("All 2D input shapes must match"));
    }
    if targets.len() != 7 || weights.len() != 4 || thresholds.len() != 3 {
        return Err(PyValueError::new_err(
            "Invalid targets/weights/thresholds dimensions",
        ));
    }
    if h == 0 || w == 0 {
        return Ok((
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            vec![0; 5],
        ));
    }

    let mut b_ndvi = Vec::new();
    let mut b_ndre = Vec::new();
    let mut b_ndmi = Vec::new();
    let mut b_sam = Vec::new();
    let mut b_elig = Vec::new();

    let s_ndvi = extract_contiguous_2d_f32(&ndvi, &mut b_ndvi);
    let s_ndre = extract_contiguous_2d_f32(&ndre, &mut b_ndre);
    let s_ndmi = extract_contiguous_2d_f32(&ndmi, &mut b_ndmi);
    let s_sam = extract_contiguous_2d_f32(&sam_angle, &mut b_sam);
    let s_elig = extract_contiguous_2d_bool(&eligible_mask, &mut b_elig);

    let t_v: Vec<f64> = targets.as_array().iter().copied().collect();
    let w_v: Vec<f64> = weights.as_array().iter().copied().collect();
    let th_v: Vec<f64> = thresholds.as_array().iter().copied().collect();
    let t_arr: [f64; 7] = t_v.try_into().unwrap();
    let w_arr: [f64; 4] = w_v.try_into().unwrap();
    let th_arr: [f64; 3] = th_v.try_into().unwrap();

    let out = py.allow_threads(|| {
        severity_kernel(
            s_ndvi,
            s_ndre,
            s_ndmi,
            s_sam,
            s_elig,
            &t_arr,
            &w_arr,
            &th_arr,
            max_threads,
        )
    });

    Ok((
        vec_to_pyarray2(py, out.score, h, w)?,
        vec_to_pyarray2(py, out.category_code, h, w)?,
        vec_to_pyarray2(py, out.ndvi_deficit, h, w)?,
        vec_to_pyarray2(py, out.ndre_deficit, h, w)?,
        vec_to_pyarray2(py, out.ndmi_deficit, h, w)?,
        vec_to_pyarray2(py, out.sam_norm, h, w)?,
        out.counts.to_vec(),
    ))
}

#[pyfunction]
#[pyo3(signature = (cube_bip, quality_class, valid_data_mask, is_sentinel2, blue, green, red, swir1, ndvi, ndre, bsi, sam_angle, historical_max_ndvi, scl_lut, roof_params, soil_params, max_threads=4))]
fn compute_confounder_masks_f32<'py>(
    py: Python<'py>,
    cube_bip: PyReadonlyArray3<'py, f32>,
    quality_class: PyReadonlyArray2<'py, i32>,
    valid_data_mask: PyReadonlyArray2<'py, bool>,
    is_sentinel2: bool,
    blue: PyReadonlyArray2<'py, f32>,
    green: PyReadonlyArray2<'py, f32>,
    red: PyReadonlyArray2<'py, f32>,
    swir1: PyReadonlyArray2<'py, f32>,
    ndvi: PyReadonlyArray2<'py, f32>,
    ndre: PyReadonlyArray2<'py, f32>,
    bsi: PyReadonlyArray2<'py, f32>,
    sam_angle: PyReadonlyArray2<'py, f32>,
    historical_max_ndvi: Option<PyReadonlyArray2<'py, f32>>,
    scl_lut: PyReadonlyArray1<'py, u16>,
    roof_params: PyReadonlyArray1<'py, f64>,
    soil_params: PyReadonlyArray1<'py, f64>,
    max_threads: usize,
) -> PyResult<(
    Bound<'py, PyArray2<u16>>,
    Bound<'py, PyArray2<bool>>,
    Bound<'py, PyArray2<bool>>,
    Vec<u64>,
)> {
    let shape = cube_bip.shape();
    let (h, w, b) = (shape[0], shape[1], shape[2]);
    let hw = [h, w];
    if quality_class.shape() != hw
        || valid_data_mask.shape() != hw
        || blue.shape() != hw
        || green.shape() != hw
        || red.shape() != hw
        || swir1.shape() != hw
        || ndvi.shape() != hw
        || ndre.shape() != hw
        || bsi.shape() != hw
        || sam_angle.shape() != hw
    {
        return Err(PyValueError::new_err("All 2D array shapes must match (H, W)"));
    }
    if scl_lut.len() != 256 || roof_params.len() != 6 || soil_params.len() != 4 {
        return Err(PyValueError::new_err(
            "Invalid scl_lut/roof_params/soil_params lengths",
        ));
    }
    if let Some(ref hist) = historical_max_ndvi {
        if hist.shape() != hw {
            return Err(PyValueError::new_err(
                "historical_max_ndvi shape must match (H, W)",
            ));
        }
    }
    if h == 0 || w == 0 {
        return Ok((
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            PyArray2::zeros_bound(py, [h, w], false),
            vec![0; 9],
        ));
    }

    let mut b_cube = Vec::new();
    let mut b_qc = Vec::new();
    let mut b_vd = Vec::new();
    let mut b_blue = Vec::new();
    let mut b_green = Vec::new();
    let mut b_red = Vec::new();
    let mut b_swir1 = Vec::new();
    let mut b_ndvi = Vec::new();
    let mut b_ndre = Vec::new();
    let mut b_bsi = Vec::new();
    let mut b_sam = Vec::new();
    let mut b_hist = Vec::new();

    let s_cube = extract_contiguous_f32(&cube_bip, &mut b_cube);
    let s_qc = extract_contiguous_2d_i32(&quality_class, &mut b_qc);
    let s_vd = extract_contiguous_2d_bool(&valid_data_mask, &mut b_vd);
    let s_blue = extract_contiguous_2d_f32(&blue, &mut b_blue);
    let s_green = extract_contiguous_2d_f32(&green, &mut b_green);
    let s_red = extract_contiguous_2d_f32(&red, &mut b_red);
    let s_swir1 = extract_contiguous_2d_f32(&swir1, &mut b_swir1);
    let s_ndvi = extract_contiguous_2d_f32(&ndvi, &mut b_ndvi);
    let s_ndre = extract_contiguous_2d_f32(&ndre, &mut b_ndre);
    let s_bsi = extract_contiguous_2d_f32(&bsi, &mut b_bsi);
    let s_sam = extract_contiguous_2d_f32(&sam_angle, &mut b_sam);
    let s_hist = historical_max_ndvi
        .as_ref()
        .map(|h_arr| extract_contiguous_2d_f32(h_arr, &mut b_hist));

    let lut_v: Vec<u16> = scl_lut.as_array().iter().copied().collect();
    let roof_v: Vec<f64> = roof_params.as_array().iter().copied().collect();
    let soil_v: Vec<f64> = soil_params.as_array().iter().copied().collect();
    let lut_arr: [u16; 256] = lut_v.try_into().unwrap();
    let roof_arr: [f64; 6] = roof_v.try_into().unwrap();
    let soil_arr: [f64; 4] = soil_v.try_into().unwrap();

    let out = py.allow_threads(|| {
        confounder_masks_kernel(
            s_cube,
            b,
            s_qc,
            s_vd,
            is_sentinel2,
            s_blue,
            s_green,
            s_red,
            s_swir1,
            s_ndvi,
            s_ndre,
            s_bsi,
            s_sam,
            s_hist,
            &lut_arr,
            &roof_arr,
            &soil_arr,
            max_threads,
        )
    });

    Ok((
        vec_to_pyarray2(py, out.bitmask, h, w)?,
        vec_to_pyarray2(py, out.valid_observation_mask, h, w)?,
        vec_to_pyarray2(py, out.eligible_mask, h, w)?,
        out.reason_counts.to_vec(),
    ))
}

#[pymodule]
fn spectraearth_rs(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(compute_sam_angle_f32, m)?)?;
    m.add_function(wrap_pyfunction!(compute_sentinel2_indices_f32, m)?)?;
    m.add_function(wrap_pyfunction!(compute_emit_indices_f32, m)?)?;
    m.add_function(wrap_pyfunction!(compute_severity_f32, m)?)?;
    m.add_function(wrap_pyfunction!(compute_confounder_masks_f32, m)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sam_identical_and_orthogonal_and_nan() {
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

    #[test]
    fn test_sentinel2_indices_known_values() {
        // Bands: [B02, B04, B05, B08, B8A, B11]
        let cube: Vec<f32> = vec![
            0.04, 0.05, 0.10, 0.45, 0.40, 0.15, // healthy veg
            0.0, 0.0, 0.0, 0.0, 0.0, 0.0, // zero-sum -> NaN
        ];
        let out = sentinel2_indices_kernel(&cube, 1, 2, 6, 0, 1, 2, 3, 4, 5, 2);
        assert!((out.ndvi[0] - 0.8).abs() < 1e-5);
        assert!((out.ndre[0] - 0.6).abs() < 1e-5);
        assert!((out.ndmi[0] - (0.25 / 0.55) as f32).abs() < 1e-5);
        assert!((out.ci_red_edge[0] - 3.0).abs() < 1e-5);
        assert!((out.bsi[0] - ((0.20 - 0.49) / 0.69) as f32).abs() < 1e-5);
        assert!(out.ndvi[1].is_nan());
    }

    #[test]
    fn test_emit_indices_known_values() {
        // 6 bands: [blue, red, re_low, re_high, nir, swir1]
        let cube: Vec<f32> = vec![0.04, 0.06, 0.12, 0.32, 0.48, 0.18];
        let out = emit_indices_kernel(
            &cube,
            1,
            1,
            6,
            &[true, false, false, false, false, false],
            &[false, true, false, false, false, false],
            &[false, false, true, false, false, false],
            &[false, false, false, true, false, false],
            &[false, false, false, false, true, false],
            &[false, false, false, false, false, true],
            Some(705.0),
            Some(745.0),
            1,
        );
        assert!((out.ndvi[0] - (0.42 / 0.54) as f32).abs() < 1e-5);
        assert!((out.red_edge_slope[0] - (0.20 / 40.0) as f32).abs() < 1e-5);
    }

    #[test]
    fn test_severity_and_confounder_kernels() {
        let cube: Vec<f32> = vec![
            0.04, 0.05, 0.04, 0.15, 0.45, // healthy crop
            0.35, 0.36, 0.38, 0.35, 0.25, // bright roof
        ];
        let qc = vec![4, 5];
        let vd = vec![true, true];
        let blue = vec![0.04, 0.35];
        let green = vec![0.05, 0.36];
        let red = vec![0.04, 0.38];
        let swir1 = vec![0.15, 0.35];
        let ndvi = vec![0.8, 0.1];
        let ndre = vec![0.6, 0.05];
        let bsi = vec![-0.3, 0.1];
        let sam = vec![0.05, 0.4];
        let mut scl_lut = [0_u16; 256];
        scl_lut[0] = 1;
        scl_lut[9] = 2;
        let roof_params = [0.22, 0.22, 0.22, 0.20, 0.25, 0.55];
        let soil_params = [0.22, 0.12, 0.05, 0.55];

        let masks = confounder_masks_kernel(
            &cube,
            5,
            &qc,
            &vd,
            true,
            &blue,
            &green,
            &red,
            &swir1,
            &ndvi,
            &ndre,
            &bsi,
            &sam,
            None,
            &scl_lut,
            &roof_params,
            &soil_params,
            1,
        );
        assert!(masks.eligible_mask[0]);
        assert!(!masks.eligible_mask[1]);
        assert_eq!(masks.reason_counts[6], 1); // BIT_BRIGHT_ROOF

        let ndmi = vec![0.4, 0.0];
        let targets = [0.75, 0.20, 0.45, 0.10, 0.35, -0.10, 0.60];
        let weights = [0.30, 0.25, 0.25, 0.20];
        let thresholds = [0.25, 0.45, 0.70];
        let sev = severity_kernel(
            &ndvi,
            &ndre,
            &ndmi,
            &sam,
            &masks.eligible_mask,
            &targets,
            &weights,
            &thresholds,
            1,
        );
        assert_eq!(sev.category_code[0], 1); // healthy
        assert_eq!(sev.category_code[1], 0); // excluded -> unknown
        assert!(sev.score[1].is_nan());
    }
}
