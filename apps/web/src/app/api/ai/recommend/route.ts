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

  let summary = `Crop looks healthy (${health}/100 health score).`;
  let actions = [
    "Continue your regular watering and scouting schedule.",
    "Recheck after the next clear satellite pass.",
  ];

  if (cat === "mild" || (stress >= 25 && stress < 45)) {
    summary = `Early mild stress detected (${health}/100 health, ${stress}/100 stress).`;
    actions = [
      "Check topsoil moisture during your next visit to this patch.",
      "Compare this spot against neighboring healthy rows.",
    ];
  } else if (cat === "moderate" || (stress >= 45 && stress < 70)) {
    summary = `Moderate crop stress detected (${health}/100 health, ${stress}/100 stress).`;
    actions = [
      "Inspect irrigation lines, soil moisture, and uneven canopy growth here.",
      "Check the Change Over Time table below to see if stress is worsening.",
    ];
  } else if (cat === "severe" || stress >= 70) {
    summary = `High crop stress detected (${health}/100 health, ${stress}/100 stress).`;
    actions = [
      "Prioritize a field walk at this exact GPS spot soon.",
      "Inspect for water shortage, root stress, pest damage, or standing loss.",
    ];
  }

  return {
    source: "offline",
    model: null,
    summary,
    observations: obs.slice(0, 3),
    actions,
    watchout:
      "Satellite scores highlight where to inspect first; they do not confirm exact disease or nutrient ppm.",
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
    "You are helping a farmer understand their crop check in very simple, friendly everyday English.",
    "Rules: Avoid jargon and acronyms like NDVI, NDRE, NDMI, SAM. Use plain words (greenness, leaf health, moisture). Do NOT diagnose exact diseases or prescribe fertilizer/chemical doses. Keep every line under 16 words.",
    `Data: ${compactFacts}`,
    'Return strict JSON: {"summary":"1 warm short headline","observations":["2 short plain bullets"],"actions":["2 simple things to check in the field"],"watchout":"1 gentle reminder to check in person"}',
  ].join("\n");

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 260,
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
        .slice(0, 3),
      actions: parsed.actions
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 3),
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
