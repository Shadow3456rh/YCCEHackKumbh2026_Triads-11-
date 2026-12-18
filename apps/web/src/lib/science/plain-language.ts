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

const EXCLUSION_READABLE_MAP: Record<string, string> = {
  NODATA_OR_DEFECTIVE: "Missing satellite data",
  CLOUD_MASKED: "Clouds",
  CLOUD_OR_CAST_SHADOW: "Cloud shadow",
  WATER_BODY_EXCLUDED: "Open water",
  SNOW_OR_ICE_EXCLUDED: "Snow or ice",
  EMIT_QUALITY_FLAGGED: "Unclear light reading",
  BRIGHT_ROOF_OR_IMPERVIOUS: "Buildings or roads",
  BARE_SOIL_OR_FALLOW: "Bare soil or empty field",
  INSUFFICIENT_VALID_BANDS: "Not enough clear bands",
  SCL_CLOUD: "Clouds",
  BARE_SOIL: "Bare soil or empty field",
};

export function formatExclusionLabel(code: string): string {
  const upper = code.toUpperCase();
  if (EXCLUSION_READABLE_MAP[upper]) {
    return EXCLUSION_READABLE_MAP[upper];
  }
  if (upper.includes("CLOUD")) return "Clouds";
  if (upper.includes("SHADOW")) return "Cloud shadow";
  if (upper.includes("SOIL") || upper.includes("FALLOW")) {
    return "Bare soil or empty field";
  }
  if (upper.includes("ROOF") || upper.includes("IMPERVIOUS")) {
    return "Buildings or roads";
  }
  if (upper.includes("WATER")) return "Open water";
  if (upper.includes("BAND")) return "Not enough clear bands";
  const cleaned = code.replaceAll("_", " ").toLowerCase();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function formatRejectionReasonReadable(code: string): string {
  return formatExclusionLabel(code).toLowerCase();
}

export function interpretSeverity(
  score0to100: number | null | undefined,
  category: string | null | undefined,
  analysisStatus: "ok" | "excluded" | "unknown" | "outside_coverage" | null | undefined,
  rejectionReasons: string[] = [],
): SeverityInterpretation {
  if (analysisStatus === "outside_coverage") {
    return {
      headline: "Outside image area",
      plainExplanation: "This point is outside the downloaded satellite image.",
      fieldAction: "Click inside the blue box on the map or choose another date.",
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
          ? "Skipped — not active crop"
          : "No score yet",
      plainExplanation:
        readableReasons.length > 0
          ? `Skipped because this spot shows ${readableReasons.join(", ")}.`
          : "Click any green or orange crop area on the map to check its score.",
      fieldAction: "Pick a clear farmland spot to calculate its health score.",
      scoreDisplay: "—",
      clampedPct: null,
    };
  }

  const clamped = Math.min(100, Math.max(0, score0to100));
  const scoreDisplay = `${clamped.toFixed(1)} / 100`;

  if (category === "healthy" || clamped < 25) {
    return {
      headline: "Crop looks healthy",
      plainExplanation: "Leaves are green, strong, and well-hydrated.",
      fieldAction: "Keep following your normal farm schedule.",
      scoreDisplay,
      clampedPct: clamped,
    };
  }

  if (category === "mild" || clamped < 45) {
    return {
      headline: "Mild crop stress",
      plainExplanation: "Slight early dip in moisture or leaf strength.",
      fieldAction: "Check soil moisture when you next visit this plot.",
      scoreDisplay,
      clampedPct: clamped,
    };
  }

  if (category === "moderate" || clamped < 70) {
    return {
      headline: "Moderate crop stress",
      plainExplanation: "Clear drop in leaf strength or water compared to healthy crops.",
      fieldAction: "Walk this patch to check irrigation or uneven plant growth.",
      scoreDisplay,
      clampedPct: clamped,
    };
  }

  return {
    headline: "High crop stress",
    plainExplanation: "Strong drop in green leaf cover and moisture.",
    fieldAction: "Inspect this spot soon for water shortage or crop damage.",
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
        plainTitle: "Leaf Greenness",
        statusText: "Unavailable",
        meaning: "How thick and green the crop cover is.",
        fillPct: null,
      };
    }
    const statusText =
      value >= 0.6
        ? "Thick & green"
        : value >= 0.35
          ? "Moderate cover"
          : value >= 0.18
            ? "Thin / young crop"
            : "Very low";
    return {
      plainTitle: "Leaf Greenness",
      statusText,
      meaning: "How thick and green the crop cover is.",
      fillPct: Math.round(Math.min(100, Math.max(0, ((value + 0.1) / 1.0) * 100))),
    };
  }

  if (key === "ndre") {
    if (!valid) {
      return {
        plainTitle: "Leaf Strength",
        statusText: "Unavailable",
        meaning: "Spots early crop weakness before leaves turn yellow.",
        fillPct: null,
      };
    }
    const statusText =
      value >= 0.38
        ? "Strong leaves"
        : value >= 0.22
          ? "Moderate"
          : "Weak signal";
    return {
      plainTitle: "Leaf Strength",
      statusText,
      meaning: "Spots early crop weakness before leaves turn yellow.",
      fillPct: Math.round(Math.min(100, Math.max(0, ((value + 0.1) / 0.8) * 100))),
    };
  }

  if (key === "ndmi") {
    if (!valid) {
      return {
        plainTitle: "Crop Moisture",
        statusText: "Unavailable",
        meaning: "Shows whether leaves have enough water.",
        fillPct: null,
      };
    }
    const statusText =
      value >= 0.25
        ? "Well watered"
        : value >= 0.05
          ? "Slightly dry"
          : "Needs water";
    return {
      plainTitle: "Crop Moisture",
      statusText,
      meaning: "Shows whether leaves have enough water.",
      fillPct: Math.round(Math.min(100, Math.max(0, ((value + 0.3) / 0.9) * 100))),
    };
  }

  if (!valid) {
    return {
      plainTitle: "Healthy Match",
      statusText: "Unavailable",
      meaning: "How closely this spot matches a healthy crop.",
      fillPct: null,
    };
  }
  const matchPct = Math.round(Math.min(100, Math.max(0, (1 - value / 0.65) * 100)));
  const statusText =
    value <= 0.18
      ? "Close match"
      : value <= 0.32
        ? "Slight change"
        : "Strong change";
  return {
    plainTitle: "Healthy Match",
    statusText,
    meaning: "How closely this spot matches a healthy crop.",
    fillPct: matchPct,
  };
}

export function describeWavelengthBand(
  wavelengthNm: number,
  bandId: string,
): { zone: string; meaning: string } {
  if (wavelengthNm < 520) {
    return {
      zone: "Blue Light",
      meaning: `${bandId} helps spot haze, roofs, and bare soil.`,
    };
  }
  if (wavelengthNm < 600) {
    return {
      zone: "Green Light",
      meaning: `${bandId} shows the green color of healthy leaves.`,
    };
  }
  if (wavelengthNm < 690) {
    return {
      zone: "Red Light",
      meaning: `${bandId} stays low when green leaves are growing well.`,
    };
  }
  if (wavelengthNm < 785) {
    return {
      zone: "Early Stress",
      meaning: `${bandId} spots early leaf weakness before yellowing.`,
    };
  }
  if (wavelengthNm < 1100) {
    return {
      zone: "Leaf Health",
      meaning: `${bandId} bounces strongly off thick, healthy leaves.`,
    };
  }
  return {
    zone: "Crop Water",
    meaning: `${bandId} rises when leaves or soil get dry.`,
  };
}
