# Satellites, Technical Specs & Unified Crop Health Metrics

SpectraEarth combines **three genuine public Earth-observation satellites** through one shared normalization, quality-masking, and scoring pipeline. Each satellite brings a distinct physical strength; unsupported bands are **never invented or filled** (for example, Landsat 8/9 has no red-edge band, so `NDRE` is honestly returned as unavailable).

---

## 1. Which Satellite Should You Use?

| Satellite | Best Used For | Key Strength | Honest Limitation |
|---|---|---|---|
| **Sentinel-2 L2A** | Daily/weekly farm monitoring & field-level scouting | Sharp **10–20 m** detail + **Red-Edge (`B05` 705 nm)** for early leaf stress before yellowing | Sparse 12 discrete bands (not a continuous spectrum); optical (blocked by clouds) |
| **NASA EMIT L2A** | Deep scientific diagnosis & spectral matching | **285 continuous hyperspectral bands** (`381–2493 nm`) for fine pigment, moisture & mineral signatures | Coarser **60 m** pixels; intermittent ISS swath coverage; requires free NASA Earthdata login |
| **Landsat 8/9 C2 L2** *(New)* | Filling cloudy gaps, long-term crop history & heat-stress context | Free **30 m** reflectance + **Thermal band (`ST_B10` / `lwir11`)** + combined **8-day revisit** & 40+ year archive | **No Red-Edge band** (`NDRE`, `CI_red_edge`, and red-edge slope are unavailable); optical/thermal blocked by thick clouds |

---

## 2. Full Technical Specifications

| Specification | Sentinel-2 L2A | NASA EMIT L2A | Landsat 8/9 C2 L2 |
|---|---|---|---|
| **Agency / Operator** | ESA Copernicus | NASA JPL / LP DAAC | USGS / NASA |
| **Provider Endpoint** | Microsoft Planetary Computer STAC | NASA Earthdata CMR (`earthaccess`) | Microsoft Planetary Computer STAC |
| **Collection ID** | `sentinel-2-l2a` | `C2408750690-LPCLOUD` (`EMITL2ARFL`) | `landsat-c2-l2` |
| **Credentials Needed** | None (public STAC) | `EARTHDATA_TOKEN` or user/pass | None (public STAC) |
| **Product Type** | Surface Reflectance (Level-2A) | Hyperspectral Reflectance (L2A) | Collection 2 Level-2 Science Product (L2SP) |
| **Spatial Resolution** | 10 m (`B02,B03,B04,B08`), 20 m (`B05–B07,B8A,B11,B12,SCL`), 60 m (`B01,B09`) | 60 m nominal (GLT swath) | 30 m optical/NIR/SWIR + 100 m thermal (`ST_B10`) |
| **Analysis Grid** | **20 m** projected UTM | **60 m** orthorectified GLT | **30 m** projected UTM |
| **Spectral Bands** | 12 discrete bands (`443–2190 nm`) | ~285 contiguous bands (`381–2493 nm`) | 6 reflectance bands (`482–2201 nm`) + thermal `lwir11` (`10900 nm`) |
| **Red-Edge Band (705 nm)** | Yes (`B05` 705 nm, `B06` 740 nm, `B07` 783 nm) | Yes (`695–715 nm` & `735–755 nm` windows) | **No** (`NDRE` reported unavailable) |
| **Quality Mask Layer** | `SCL` (Scene Classification Layer, nearest-neighbor) | `EMIT_L2A_MASK` / valid band mask + H₂O vapor band exclusion | `QA_PIXEL` bitmask (Fill, Dilated Cloud, Cirrus, Cloud, Shadow, Snow, Water) |
| **Scale & Offset** | Pre-PB4: `0.0001·DN`; PB4+: `0.0001·DN − 0.1` | Pre-calibrated reflectance (`fill = −9999`) | Reflectance: `0.0000275·DN − 0.2`; Thermal: `0.00341802·DN + 149.0 K` |
| **Typical Revisit** | ~5 days (Sentinel-2A/B/C) | Irregular ISS orbit passes | ~8 days combined (Landsat 8 + Landsat 9) |
| **Access Mode** | Live COG windowing + Local import | Live NetCDF + Local import | Live COG windowing + Local import |

### Band Mapping Reference

| Physical Role | Sentinel-2 | NASA EMIT Window | Landsat 8/9 (`STAC Key`) |
|---|---|---|---|
| Blue | `B02` (490 nm) | `455–515 nm` | `B2` (`blue`, 482 nm) |
| Green | `B03` (560 nm) | `540–580 nm` | `B3` (`green`, 562 nm) |
| Red | `B04` (665 nm) | `650–680 nm` | `B4` (`red`, 655 nm) |
| Red-Edge Low | `B05` (705 nm) | `695–715 nm` | — *(unavailable)* |
| Red-Edge High | `B06` (740 nm) | `735–755 nm` | — *(unavailable)* |
| Near-Infrared (NIR) | `B08` (842 nm) / `B8A` (865 nm) | `835–880 nm` | `B5` (`nir08`, 865 nm) |
| SWIR 1 (Moisture) | `B11` (1610 nm) | `1565–1655 nm` | `B6` (`swir16`, 1609 nm) |
| SWIR 2 (Soil/Dry Matter) | `B12` (2190 nm) | `2100–2280 nm` | `B7` (`swir22`, 2201 nm) |
| Thermal Surface Temp | — | — | `ST_B10` (`lwir11`, 10900 nm, asset stored) |
| Quality Mask | `SCL` | `EMIT_L2A_MASK` | `QA_PIXEL` (`qa_pixel`) |

---

## 3. All Computed Metrics

All metrics are computed strictly on calibrated surface reflectance after cloud, shadow, water, snow, bright-roof, and bare-soil screening (`configs/science.json` version `0.5.0-dev-frozen`).

| Plain Name | Technical Name | Formula | Range | Meaning | S2 | EMIT | L8/9 |
|---|---|---|---|---|:---:|:---:|:---:|
| **Crop Greenness** | `NDVI` | `(NIR − Red) / (NIR + Red)` | `−1.0` to `+1.0` | How thick and green active crop cover is. Higher is greener (`≥ 0.60` dense healthy crop). | ✓ | ✓ | ✓ |
| **Leaf Health** | `NDRE` | `(NIR − RedEdge) / (NIR + RedEdge)` | `−1.0` to `+1.0` | Detects early chlorophyll stress **before** leaves visibly turn yellow. | ✓ | ✓ | — |
| **Crop Moisture** | `NDMI` | `(NIR − SWIR1) / (NIR + SWIR1)` | `−1.0` to `+1.0` | Leaf water status. Below `0.05` signals drying leaves; `≥ 0.25` well watered. | ✓ | ✓ | ✓ |
| **Chlorophyll Index** | `CI_red_edge` | `(NIR / RedEdge) − 1` | `−1.0` to `+10.0` | Secondary chlorophyll content check sensitive to dense canopies. | ✓ | ✓ | — |
| **Bare Soil Index** | `BSI` | `((SWIR1 + Red) − (NIR + Blue)) / ((SWIR1 + Red) + (NIR + Blue))` | `−1.0` to `+1.0` | Separates exposed soil/fallow land (`≥ 0.05`) from active crops. | ✓ | ✓ | ✓ |
| **Spectral Match** | `SAM Angle` | `arccos(dot(r, r_ref) / (‖r‖ · ‖r_ref‖))` | `0.0` to `1.57 rad` | Shape difference between the pixel's measured spectrum and a healthy crop reference (`≤ 0.18 rad` close match). | ✓ | ✓ | ✓ |
| **Red-Edge Slope** | `Red-Edge Slope` | `(R_740 − R_705) / (λ_740 − λ_705)` | `nm⁻¹` | Steepness of the red-edge jump; flatter slopes indicate chlorosis/stress. | — | ✓ | — |
| **Simple Red Check** *(Baseline)* | Naive Threshold | `Red ≥ 0.12` (unmasked) | `bool` | Naive comparator used to verify our confounder rejection improvement. | ✓ | ✓ | ✓ |
| **Visible Color Change** *(Baseline)* | RGB ExG Anomaly | `2G − R − B`, `ΔExG ≤ −0.04` | `ΔExG` | RGB-only baseline used for fair early-detection lead-time comparison. | ✓ | ✓ | ✓ |

---

## 4. One Common Metric (Unified 0–100 Score)

To let farmers, agronomists, and judges compare spots across **Sentinel-2**, **NASA EMIT**, and **Landsat 8/9** on **one single intuitive scale**, SpectraEarth combines all available normalized stress deficits into a single **0–100 Common Score**:

- **Crop Stress Score (`0–100`)**: `0` = completely healthy, `100` = severe stress.
- **Crop Health Score (`0–100`)**: `100 − Crop Stress Score` (easy "higher is better" reading shown alongside stress score in the UI).

### Deficit Normalization (`0.0` = Healthy, `1.0` = Stressed)

Each finite metric is linearly scaled and clamped to `[0, 1]`:

```text
ndvi_def = clip((0.65 − NDVI) / (0.65 − 0.20), 0, 1)
ndre_def = clip((0.45 − NDRE) / (0.45 − 0.12), 0, 1)    # S2 & EMIT only
ndmi_def = clip((0.35 − NDMI) / (0.35 − (−0.05)), 0, 1)
sam_norm = clip(SAM_rad / 0.60, 0, 1)
```

### Weighted Combination & Sensor Renormalization

```text
Common Stress Score (0–100) = 100 × ( Σ w_i · deficit_i ) / ( Σ w_i )
                              over finite available metrics (requires Σ w_i > 0.50)
```

| Component | Nominal Weight | Sentinel-2 & EMIT (Effective %) | Landsat 8/9 (Effective % — no Red-Edge) |
|---|---:|---:|---:|
| `NDVI` deficit (Crop Greenness) | `0.25` | **25.0%** | **35.7%** |
| `NDRE` deficit (Leaf Health) | `0.30` | **30.0%** | *Unavailable (0%)* |
| `NDMI` deficit (Crop Moisture) | `0.25` | **25.0%** | **35.7%** |
| `SAM` angle norm (Spectral Match) | `0.20` | **20.0%** | **28.6%** |
| **Total Active Weight** | `1.00` | `1.00` (**100%**) | `0.70` (**renormalized to 100%**) |

> **Honesty rule**: When `NDRE` is missing (such as on Landsat 8/9), SpectraEarth **never** substitutes a synthetic red-edge value. It renormalizes over the `0.70` active weight (`NDVI`, `NDMI`, `SAM`) and explicitly labels the metric as sensor-limited in tooltips and technical details.

### Plain-Language Status Bands

| Stress Score (0–100) | Health Score (0–100) | Status Label | Recommended Farmer Action |
|---:|---:|---|---|
| **0 – 24** | **76 – 100** | **Healthy** | Keep following your normal farm schedule. |
| **25 – 44** | **56 – 75** | **Mild Stress** | Check soil moisture on your next visit. |
| **45 – 69** | **31 – 55** | **Moderate Stress** | Walk this patch to check irrigation and plant vigor. |
| **70 – 100** | **0 – 30** | **High Stress** | Inspect this spot soon for water shortage or crop damage. |
| *No score* | *No score* | **Skipped / Not Scored** | Cloud, shadow, water, bare soil, roof, or outside image area. |

---

## 5. Quality Screening & Uncertainty Notes

Before any metric or score is calculated, SpectraEarth removes non-crop pixels that fool simple thresholds:
1. **Clouds & Cirrus** (`SCL 8,9,10` or Landsat `QA_PIXEL` bits `1,2,3`)
2. **Cloud Shadows & Dark Areas** (`SCL 2,3` or Landsat `QA_PIXEL` bit `4`)
3. **Open Water & Snow/Ice** (`SCL 6,11` or Landsat `QA_PIXEL` bits `5,7`)
4. **Bright Roofs / Roads / Impervious Surfaces** (spectral blue/red/visible/SWIR guard with historical crop persistence check)
5. **Bare Soil / Fallow Land** (`BSI ≥ 0.05` & low `NDVI`/`NDRE` without prior crop history)

All satellite scores are **provisional reflectance indicators** — they highlight where to look first on the ground and never claim exact nutrient concentrations or confirmed diseases.
