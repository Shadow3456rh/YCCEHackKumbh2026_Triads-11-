import { NextResponse } from "next/server";

export const runtime = "nodejs";

interface RecommendRequest {
  scene_id: string;
  sensor: string;
  acquired_at: string;
  lon: number;
  lat: number;
  region_label?: string | null;
  analysis_status: "ok" | "excluded" | "unknown" | "outside_coverage";
  rejection_reasons?: string[];
  health_score: number | null;
  stress_score: number | null;
  severity_category: string | null;
  ndvi: number | null;
  ndre: number | null;
  ndmi: number | null;
  sam_angle: number | null;
  contributing_factors?: string[];
  trend_note?: string | null;
}

interface RecommendResponse {
  source: "gemini" | "cache" | "offline";
  model: string | null;
  summary: string;
  observations: string[];
  actions: string[];
  watchout: string;
  tokens_used: number;
}

const CACHE_LIMIT = 200;
const responseCache = new Map<string, RecommendResponse>();

function setCache(key: string, value: RecommendResponse) {
  if (responseCache.size >= CACHE_LIMIT) {
    const oldest = responseCache.keys().next().value;
    if (oldest) responseCache.delete(oldest);
  }
  responseCache.set(key, value);
}

function buildOfflineSummary(input: RecommendRequest): RecommendResponse {
  if (input.analysis_status === "outside_coverage") {
    return {
      source: "offline",
      model: null,
      summary: "This point is outside the current satellite image boundary.",
      observations: ["No satellite pixel was captured at these coordinates."],
      actions: ["Click inside the highlighted map box or select another date."],
      watchout: "Choose a different satellite pass if your field lies near the image edge.",
      tokens_used: 0,
    };
  }

  if (input.analysis_status !== "ok" || input.stress_score === null) {
    const reasonText =
      input.rejection_reasons && input.rejection_reasons.length > 0
        ? input.rejection_reasons.join(", ").replaceAll("_", " ")
        : "cloud, shadow, water, bare soil, or roof cover";
    return {
      source: "offline",
      model: null,
      summary: "Skipped for crop scoring because this spot is not clear active cropland.",
      observations: [
        `Filtered out due to: ${reasonText}.`,
        "Raw light reflectance is still shown above for verification.",
      ],
      actions: [
        "Pick a clear green or orange crop patch on the map.",
        "If this field should have crops, try a clearer satellite date.",
      ],
      watchout: "Non-crop surfaces are excluded automatically to avoid false stress alerts.",
      tokens_used: 0,
    };
  }

  const health = input.health_score ?? Math.round(100 - input.stress_score);
  const stress = Math.round(input.stress_score);
  const cat = input.severity_category ?? "unknown";
  const obs: string[] = [];

  if (input.ndvi !== null) {
    obs.push(
      `Crop greenness is ${input.ndvi.toFixed(2)} (${input.ndvi >= 0.6 ? "dense green cover" : input.ndvi >= 0.35 ? "moderate cover" : "thin or stressed cover"}).`,
    );
  }
  if (input.ndmi !== null) {
    obs.push(
      `Crop moisture is ${input.ndmi.toFixed(2)} (${input.ndmi >= 0.25 ? "well watered" : input.ndmi >= 0.05 ? "slightly dry" : "shows dry-stress signal"}).`,
    );
  }
  if (input.ndre !== null) {
    obs.push(
      `Leaf health is ${input.ndre.toFixed(2)} (${input.ndre >= 0.38 ? "strong chlorophyll" : input.ndre >= 0.22 ? "moderate vigor" : "weak early signal"}).`,
    );
  } else if (input.sensor === "landsat") {
    obs.push("Leaf health (red-edge) is unavailable on Landsat 8/9.");
  }

  let summary = `Crop looks healthy (${health}/100 health score) with no immediate stress warning on this date.`;
  let actions = [
    "Keep following your regular watering, scouting, and nutrition schedule.",
    "Check one healthy row on foot during your weekly walk to confirm leaves look uniform.",
    "Compare with the next clear satellite pass in 5 to 7 days to catch early shifts.",
  ];

  if (cat === "mild" || (stress >= 25 && stress < 45)) {
    summary = `Early mild crop stress detected (${health}/100 health, ${stress}/100 stress). Catching it now can prevent bigger yield loss later.`;
    actions = [
      "Check soil moisture 10–15 cm below the surface at this exact GPS spot.",
      "Compare leaf color and stiffness here against a healthier neighboring row.",
      "Inspect drip lines, sprinklers, or furrow channels for uneven water flow.",
      "Recheck this spot on the next clear satellite image to see if stress spreads.",
    ];
  } else if (cat === "moderate" || (stress >= 45 && stress < 70)) {
    summary = `Moderate crop stress detected (${health}/100 health, ${stress}/100 stress). Field verification is recommended within the next few days.`;
    actions = [
      "Walk this patch first and inspect root-zone moisture and leaf wilting.",
      "Check irrigation delivery, soil compaction, and low-lying spots for waterlogging.",
      "Look underneath leaves for early pest pressure or uneven crop stand.",
      "Review the Weather card and Change Over Time table below to see if stress is rising.",
    ];
  } else if (cat === "severe" || stress >= 70) {
    summary = `High crop stress detected (${health}/100 health, ${stress}/100 stress). Prioritize visiting this GPS location as soon as possible.`;
    actions = [
      "Visit this exact coordinate first and inspect both topsoil and deeper root moisture.",
      "Check for blocked irrigation, heat damage, root stress, pests, or bare gaps in the stand.",
      "Document affected patch size with photos so you can track recovery after field action.",
      "Cross-check nearby clusters on the map to see whether the issue is local or field-wide.",
    ];
  }

  if (input.sam_angle !== null && input.sam_angle > 0.18) {
    obs.push(
      `Light curve shape differs noticeably from healthy crops (${input.sam_angle.toFixed(2)} rad), pointing to mixed canopy or early stress.`,
    );
  }
  if (input.trend_note) {
    obs.push(`Recent trend context: ${input.trend_note}.`);
  }

  return {
    source: "offline",
    model: null,
    summary,
    observations: obs.slice(0, 4),
    actions: actions.slice(0, 4),
    watchout:
      "Satellite scores show where to check first and cannot confirm exact diseases, pests, or nutrient levels. Always confirm inside the field before applying treatments.",
    tokens_used: 0,
  };
}

function fmt(n: number | null | undefined, digits = 2): string {
  return typeof n === "number" && Number.isFinite(n) ? n.toFixed(digits) : "na";
}

export async function POST(req: Request) {
  let body: RecommendRequest;
  try {
    body = (await req.json()) as RecommendRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (!body || typeof body.scene_id !== "string" || !Number.isFinite(body.lon) || !Number.isFinite(body.lat)) {
    return NextResponse.json({ error: "Missing required pixel fields" }, { status: 400 });
  }

  // Zero-token fast path for non-crop / excluded / outside-coverage pixels.
  if (body.analysis_status !== "ok" || body.stress_score === null) {
    return NextResponse.json(buildOfflineSummary(body));
  }

  const cacheKey = [
    body.scene_id,
    body.sensor,
    body.lon.toFixed(4),
    body.lat.toFixed(4),
    body.stress_score.toFixed(1),
    body.trend_note ?? "",
  ].join("|");

  const cached = responseCache.get(cacheKey);
  if (cached) {
    return NextResponse.json({
      ...cached,
      source: "cache",
      tokens_used: 0,
    } satisfies RecommendResponse);
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";

  if (!apiKey) {
    return NextResponse.json(buildOfflineSummary(body));
  }

  // Ultra-compact structured prompt to minimize input tokens (~95 tokens).
  const compactFacts = [
    `sensor=${body.sensor}`,
    `date=${body.acquired_at.slice(0, 10)}`,
    body.region_label ? `region=${body.region_label}` : null,
    `health=${body.health_score ?? Math.round(100 - body.stress_score)}/100`,
    `stress=${body.stress_score.toFixed(1)}/100(${body.severity_category ?? "unknown"})`,
    `ndvi=${fmt(body.ndvi)}`,
    `ndre=${fmt(body.ndre)}`,
    `ndmi=${fmt(body.ndmi)}`,
    `sam=${fmt(body.sam_angle, 3)}`,
    body.contributing_factors?.length ? `factors=${body.contributing_factors.join(";")}` : null,
    body.trend_note ? `trend=${body.trend_note}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const prompt = [
    "You are an experienced, helpful agronomist assistant explaining a satellite crop check to a farmer in clear, warm, detailed everyday English.",
    "Rules: Avoid jargon and acronyms like NDVI, NDRE, NDMI, SAM. Use plain words (crop greenness, leaf health, moisture, light match). Reference the actual numbers smoothly where helpful. Do NOT diagnose exact diseases or prescribe chemical/fertilizer doses.",
    `Data: ${compactFacts}`,
    'Return strict JSON: {"summary":"2 clear sentences summarizing overall crop health, strongest clue, and how urgently to inspect","observations":["3 to 4 detailed plain-English bullets explaining what greenness, leaf health, moisture, and light-curve match indicate together"],"actions":["3 to 4 practical step-by-step field checks including soil moisture depth, irrigation/drainage check, row comparison, and follow-up timing"],"watchout":"1 helpful reminder about weather context and checking in person before treatments"}',
  ].join("\n");

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 11000);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 520,
          responseMimeType: "application/json",
        },
      }),
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return NextResponse.json(buildOfflineSummary(body));
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { totalTokenCount?: number };
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const parsed = JSON.parse(rawText) as Partial<RecommendResponse>;

    if (
      typeof parsed.summary !== "string" ||
      !Array.isArray(parsed.observations) ||
      !Array.isArray(parsed.actions)
    ) {
      return NextResponse.json(buildOfflineSummary(body));
    }

    const result: RecommendResponse = {
      source: "gemini",
      model,
      summary: parsed.summary.trim(),
      observations: parsed.observations
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 4),
      actions: parsed.actions
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 4),
      watchout:
        typeof parsed.watchout === "string" && parsed.watchout.trim().length > 0
          ? parsed.watchout.trim()
          : "Satellite scores guide where to inspect first; confirm conditions in the field.",
      tokens_used: data.usageMetadata?.totalTokenCount ?? 0,
    };

    setCache(cacheKey, result);
    return NextResponse.json(result);
  } catch {
    return NextResponse.json(buildOfflineSummary(body));
  }
}
