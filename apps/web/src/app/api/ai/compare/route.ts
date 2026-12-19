import { NextResponse } from "next/server";

export const runtime = "nodejs";

export interface ComparePassFact {
  scene_id: string;
  sensor: string;
  acquired_at: string;
  analyzed_crop_ha: number;
  healthy_ha: number;
  mild_ha: number;
  moderate_ha: number;
  severe_ha: number;
  stressed_pct: number;
  clear_sky_pct: number;
  cloud_masked_pct: number;
  mean_ml_risk: number | null;
  top_driver?: string | null;
}

interface CompareRequest {
  passes: ComparePassFact[];
  different_regions?: boolean;
  matched_delta_note?: string | null;
  delta_ndvi?: number | null;
  delta_stress_pts?: number | null;
  days_between?: number | null;
}

export interface CompareSummaryResponse {
  summary: string;
  changes: string[];
  recommendation: string[];
  watchout: string;
  source: "gemini" | "cache" | "offline";
}

const CACHE_LIMIT = 150;
const compareCache = new Map<string, CompareSummaryResponse>();

function setCache(key: string, val: CompareSummaryResponse) {
  if (compareCache.size >= CACHE_LIMIT) {
    const oldest = compareCache.keys().next().value;
    if (oldest) compareCache.delete(oldest);
  }
  compareCache.set(key, val);
}

function buildOfflineCompare(input: CompareRequest): CompareSummaryResponse {
  const sorted = [...input.passes].sort((a, b) =>
    a.acquired_at.localeCompare(b.acquired_at),
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const dStressPct = last.stressed_pct - first.stressed_pct;
  const dHealthyHa = last.healthy_ha - first.healthy_ha;
  const dSevereHa = last.severe_ha - first.severe_ha;

  if (input.different_regions) {
    const healthiest = [...sorted].sort((a, b) => a.stressed_pct - b.stressed_pct)[0];
    const mostStressed = [...sorted].sort((a, b) => b.stressed_pct - a.stressed_pct)[0];
    return {
      source: "offline",
      summary: `${healthiest.acquired_at.slice(0, 10)} region looks healthier than ${mostStressed.acquired_at.slice(0, 10)} region.`,
      changes: [
        `${healthiest.acquired_at.slice(0, 10)} area: ${healthiest.healthy_ha.toFixed(1)} ha healthy (${healthiest.stressed_pct.toFixed(0)}% stressed).`,
        `${mostStressed.acquired_at.slice(0, 10)} area: ${mostStressed.healthy_ha.toFixed(1)} ha healthy (${mostStressed.stressed_pct.toFixed(0)}% stressed).`,
        "These are two different regions, so compare crop health shares rather than date-over-date change.",
      ],
      recommendation: [
        "Inspect the orange or red patches in the higher-stress region first.",
        "Use clear-sky dates over each area before making field decisions.",
      ],
      watchout:
        "Different geographic regions can grow different crops and soil types; verify conditions in each field.",
    };
  }

  let summary = `Crop condition stayed mostly steady across ${sorted.length} satellite dates.`;
  if (dStressPct <= -3 || dHealthyHa >= 5) {
    summary = `Crop health improved from ${first.acquired_at.slice(0, 10)} to ${last.acquired_at.slice(0, 10)}.`;
  } else if (dStressPct >= 3 || dSevereHa >= 5) {
    summary = `More crop area shows stress on ${last.acquired_at.slice(0, 10)} than ${first.acquired_at.slice(0, 10)}.`;
  }

  const changes: string[] = [
    `Stressed crop share changed from ${first.stressed_pct.toFixed(0)}% to ${last.stressed_pct.toFixed(0)}% (${dStressPct >= 0 ? "+" : ""}${dStressPct.toFixed(0)}%).`,
    `Healthy crop area moved from ${first.healthy_ha.toFixed(1)} ha to ${last.healthy_ha.toFixed(1)} ha (${dHealthyHa >= 0 ? "+" : ""}${dHealthyHa.toFixed(1)} ha).`,
  ];

  if (last.cloud_masked_pct >= 20 || first.cloud_masked_pct >= 20) {
    changes.push(
      `Cloud cover differed (${first.clear_sky_pct.toFixed(0)}% vs ${last.clear_sky_pct.toFixed(0)}% clear sky), which affects visible area.`,
    );
  } else if (last.top_driver) {
    changes.push(`Main stress clue on latest date: ${last.top_driver}.`);
  }

  const recommendation =
    dStressPct >= 3 || dSevereHa >= 5
      ? [
          "Walk the new orange or red patches shown on the latest heatmap first.",
          "Check soil moisture and irrigation in areas that worsened over time.",
        ]
      : [
          "Keep monitoring the next clear satellite pass to confirm this trend.",
          "Spot-check any persistent orange patches visible on both heatmaps.",
        ];

  return {
    summary,
    changes: changes.slice(0, 4),
    recommendation: [
      ...recommendation,
      "Log photos of any confirmed stress patch so you can verify recovery after irrigation or field care.",
    ].slice(0, 3),
    watchout:
      "Compare clear-sky dates when possible; satellite maps guide where to inspect first in person before taking field action.",
    source: "offline",
  };
}

export async function POST(req: Request) {
  let body: CompareRequest;
  try {
    body = (await req.json()) as CompareRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (!body || !Array.isArray(body.passes) || body.passes.length < 2) {
    return NextResponse.json(
      { error: "Provide at least 2 satellite passes to compare." },
      { status: 400 },
    );
  }

  const sorted = [...body.passes]
    .slice(0, 4)
    .sort((a, b) => a.acquired_at.localeCompare(b.acquired_at));

  const cacheKey = [
    body.different_regions ? "diff" : "same",
    ...sorted.map(
      (p) =>
        `${p.scene_id}:${p.analyzed_crop_ha.toFixed(1)}:${p.stressed_pct.toFixed(1)}:${p.clear_sky_pct.toFixed(0)}`,
    ),
  ].join("|");

  const cached = compareCache.get(cacheKey);
  if (cached) {
    return NextResponse.json({ ...cached, source: "cache" });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  if (!apiKey) {
    return NextResponse.json(buildOfflineCompare({ ...body, passes: sorted }));
  }

  const factLines = sorted.map(
    (p, i) =>
      `P${i + 1}(${p.acquired_at.slice(0, 10)},${p.sensor}): crop=${p.analyzed_crop_ha.toFixed(1)}ha, healthy=${p.healthy_ha.toFixed(1)}ha, mod+sev=${(p.moderate_ha + p.severe_ha).toFixed(1)}ha, stressed=${p.stressed_pct.toFixed(0)}%, clearSky=${p.clear_sky_pct.toFixed(0)}%${p.top_driver ? `, clue=${p.top_driver}` : ""}`,
  );
  if (typeof body.delta_stress_pts === "number" && Number.isFinite(body.delta_stress_pts)) {
    factLines.push(
      `MatchedDelta: days=${body.days_between ?? "?"}, stressShift=${body.delta_stress_pts.toFixed(1)}pts, greenShift=${typeof body.delta_ndvi === "number" ? body.delta_ndvi.toFixed(2) : "na"}`,
    );
  }

  const prompt = [
    body.different_regions
      ? "Help a farmer compare two or more DIFFERENT farm regions shown in satellite crop health maps using clear, detailed, friendly everyday English."
      : "Help a farmer compare these satellite crop health maps of the same area over time using clear, detailed, friendly everyday English.",
    "Rules: No jargon or acronyms (no NDVI/NDRE/NDMI/SAM). Use actual hectare and percentage numbers smoothly to explain what stands out. Do not diagnose diseases or prescribe chemical doses.",
    body.different_regions
      ? "Note: These passes cover different locations, so compare which region looks healthier instead of claiming one field changed over time."
      : "",
    factLines.join("\n"),
    'Return strict JSON: {"summary":"2 clear sentences summarizing the main takeaway and urgency","changes":["3 to 4 detailed plain-English bullets comparing healthy area, moderate/high stress area, cloud cover, and main stress clue"],"recommendation":["3 practical field-check steps based on these maps"],"watchout":"1 helpful reminder about weather, crop stage, and checking in person"}',
  ]
    .filter(Boolean)
    .join("\n");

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
      return NextResponse.json(buildOfflineCompare({ ...body, passes: sorted }));
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const parsed = JSON.parse(rawText) as Partial<CompareSummaryResponse>;

    if (
      typeof parsed.summary !== "string" ||
      !Array.isArray(parsed.changes) ||
      !Array.isArray(parsed.recommendation)
    ) {
      return NextResponse.json(buildOfflineCompare({ ...body, passes: sorted }));
    }

    const result: CompareSummaryResponse = {
      summary: parsed.summary.trim(),
      changes: parsed.changes
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 4),
      recommendation: parsed.recommendation
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 3),
      watchout:
        typeof parsed.watchout === "string" && parsed.watchout.trim().length > 0
          ? parsed.watchout.trim()
          : "Satellite maps guide where to look first; confirm conditions directly in the field.",
      source: "gemini",
    };
    setCache(cacheKey, result);
    return NextResponse.json(result);
  } catch {
    return NextResponse.json(buildOfflineCompare({ ...body, passes: sorted }));
  }
}
