export interface SeverityInterpretation {
  headline: string;
  plainExplanation: string;
  fieldAction: string;
  scoreDisplay: string;
  clampedPct: number | null;
}

export interface IndexInterpretation {
  plainTitle: string;
  statusText: string;
  meaning: string;
  fillPct: number | null;
}

const REASON_READABLE_MAP: Record<string, string> = {
  NODATA_OR_DEFECTIVE: "missing satellite measurement",
  CLOUD_MASKED: "cloud cover blocking the ground",
  CLOUD_OR_CAST_SHADOW: "cloud shadow darkening the field",
  WATER_BODY_EXCLUDED: "open water surface",
  SNOW_OR_ICE_EXCLUDED: "snow or ice surface",
  EMIT_QUALITY_FLAGGED: "low-quality sensor reading",
  BRIGHT_ROOF_OR_IMPERVIOUS: "bright building, roof, or paved road",
  BARE_SOIL_OR_FALLOW: "bare soil or fallow plot (no active crop canopy)",
  INSUFFICIENT_VALID_BANDS: "too few valid wavelength bands",
};

export function formatRejectionReasonReadable(code: string): string {
  return REASON_READABLE_MAP[code] ?? code.replaceAll("_", " ").toLowerCase();
}

export function interpretSeverity(
  score0to100: number | null | undefined,
  category: string | null | undefined,
  analysisStatus: "ok" | "excluded" | "unknown" | "outside_coverage" | null | undefined,
  rejectionReasons: string[] = [],
): SeverityInterpretation {
  if (analysisStatus === "outside_coverage") {
    return {
      headline: "Outside satellite coverage",
      plainExplanation:
        "This coordinate falls outside the downloaded satellite scene boundary.",
      fieldAction:
        "Click inside the highlighted scene footprint or select a different scene.",
      scoreDisplay: "—",
      clampedPct: null,
    };
  }

  if (
    analysisStatus === "excluded" ||
    analysisStatus === "unknown" ||
    score0to100 === null ||
    score0to100 === undefined ||
    !Number.isFinite(score0to100)
  ) {
    const readableReasons = rejectionReasons.map(formatRejectionReasonReadable);
    return {
      headline:
        analysisStatus === "excluded"
          ? "Not scored (non-crop or obscured pixel)"
          : "No score available yet",
      plainExplanation:
        readableReasons.length > 0
          ? `Excluded from crop stress scoring due to: ${readableReasons.join(", ")}. The raw reflectance curve is still shown.`
          : "Click any pixel on the map or press Center Pixel to measure crop stress here.",
      fieldAction:
        "Select a clear, vegetated cropland pixel to calculate a 0–100 stress score.",
      scoreDisplay: "—",
      clampedPct: null,
    };
  }

  const clamped = Math.min(100, Math.max(0, score0to100));
  const scoreDisplay = `${clamped.toFixed(1)} / 100`;

  if (category === "healthy" || clamped < 25) {
    return {
      headline: "Healthy canopy signal",
      plainExplanation:
        "Strong green leaf pigment and steady canopy moisture match the healthy reference curve closely.",
      fieldAction:
        "No immediate stress signal detected; continue routine field monitoring.",
      scoreDisplay,
      clampedPct: clamped,
    };
  }

  if (category === "mild" || clamped < 45) {
    return {
      headline: "Mild stress signal",
      plainExplanation:
        "Early dip in canopy moisture or red-edge vigor compared to a dense, unstressed crop.",
      fieldAction:
        "Check soil moisture and irrigation uniformity during your next field walk.",
      scoreDisplay,
      clampedPct: clamped,
    };
  }

  if (category === "moderate" || clamped < 70) {
    return {
      headline: "Moderate crop stress",
      plainExplanation:
        "Noticeable drop in chlorophyll vigor and/or leaf water content relative to healthy vegetation.",
      fieldAction:
        "Inspect this patch on the ground for irrigation gaps, moisture deficit, or uneven crop stand.",
      scoreDisplay,
      clampedPct: clamped,
    };
  }

  return {
    headline: "Severe crop stress",
    plainExplanation:
      "Sharp decline in near-infrared leaf reflection and moisture indices compared to healthy crops.",
    fieldAction:
      "Prioritize on-ground inspection of this zone; check water supply, crop emergence, or canopy damage.",
    scoreDisplay,
    clampedPct: clamped,
  };
}

export function interpretIndex(
  key: "ndvi" | "ndre" | "ndmi" | "sam_angle",
  value: number | null | undefined,
): IndexInterpretation {
  const valid = typeof value === "number" && Number.isFinite(value);

  if (key === "ndvi") {
    if (!valid) {
      return {
        plainTitle: "Greenness & Leaf Density",
        statusText: "Unavailable",
        meaning: "Measures overall green plant cover using Red vs. Near-Infrared light.",
        fillPct: null,
      };
    }
    const statusText =
      value >= 0.6
        ? "Dense green crop"
        : value >= 0.35
          ? "Moderate cover"
          : value >= 0.18
            ? "Sparse / early crop"
            : "Very low / bare";
    return {
      plainTitle: "Greenness & Leaf Density",
      statusText,
      meaning: "Higher values (0.5–0.85) indicate thicker, greener plant canopy.",
      fillPct: Math.round(Math.min(100, Math.max(0, ((value + 0.1) / 1.0) * 100))),
    };
  }

  if (key === "ndre") {
    if (!valid) {
      return {
        plainTitle: "Chlorophyll Vigor",
        statusText: "Unavailable",
        meaning: "Sensitive to early chlorophyll and leaf vigor changes in the Red-Edge.",
        fillPct: null,
      };
    }
    const statusText =
      value >= 0.38
        ? "Strong vigor"
        : value >= 0.22
          ? "Moderate vigor"
          : "Low chlorophyll signal";
    return {
      plainTitle: "Chlorophyll Vigor",
      statusText,
      meaning: "Often drops earlier than NDVI when dense crops begin losing vigor.",
      fillPct: Math.round(Math.min(100, Math.max(0, ((value + 0.1) / 0.8) * 100))),
    };
  }

  if (key === "ndmi") {
    if (!valid) {
      return {
        plainTitle: "Crop Moisture",
        statusText: "Unavailable",
        meaning: "Tracks water content inside leaves using NIR vs. Shortwave Infrared.",
        fillPct: null,
      };
    }
    const statusText =
      value >= 0.25
        ? "Well hydrated"
        : value >= 0.05
          ? "Mildly dry"
          : "Low leaf moisture";
    return {
      plainTitle: "Crop Moisture",
      statusText,
      meaning: "Higher values mean well-watered leaves; drops below ~0.05 signal water stress.",
      fillPct: Math.round(Math.min(100, Math.max(0, ((value + 0.3) / 0.9) * 100))),
    };
  }

  // sam_angle (radians, smaller = closer match to healthy crop curve)
  if (!valid) {
    return {
      plainTitle: "Healthy Curve Match",
      statusText: "Unavailable",
      meaning: "Measures how closely this pixel's shape matches a healthy crop curve.",
      fillPct: null,
    };
  }
  const matchPct = Math.round(Math.min(100, Math.max(0, (1 - value / 0.65) * 100)));
  const statusText =
    value <= 0.18
      ? "Close healthy match"
      : value <= 0.32
        ? "Slight deviation"
        : "Strong deviation";
  return {
    plainTitle: "Healthy Curve Match",
    statusText,
    meaning: "Lower angle (closer to 0.00 rad) means the spectrum resembles healthy vegetation.",
    fillPct: matchPct,
  };
}

export function describeWavelengthBand(
  wavelengthNm: number,
  bandId: string,
): { zone: string; meaning: string } {
  if (wavelengthNm < 520) {
    return {
      zone: "Visible Blue",
      meaning: `${bandId} helps spot haze, bright roofs, and bare soil.`,
    };
  }
  if (wavelengthNm < 600) {
    return {
      zone: "Visible Green",
      meaning: `${bandId} reflects the green color of healthy leaves.`,
    };
  }
  if (wavelengthNm < 690) {
    return {
      zone: "Visible Red",
      meaning: `${bandId} is absorbed by chlorophyll; low values mean healthy photosynthesis.`,
    };
  }
  if (wavelengthNm < 785) {
    return {
      zone: "Red Edge",
      meaning: `${bandId} tracks early chlorophyll vigor (used in NDRE).`,
    };
  }
  if (wavelengthNm < 1100) {
    return {
      zone: "Near-Infrared (NIR)",
      meaning: `${bandId} bounces strongly off healthy leaf cells (key for NDVI & NDMI).`,
    };
  }
  return {
    zone: "Shortwave Infrared (SWIR)",
    meaning: `${bandId} is absorbed by leaf water; higher values indicate drier crops or soil.`,
  };
}
