import fs from "node:fs";
import path from "node:path";
import { chromium, expect, test } from "@playwright/test";

const CHROME_PATH =
  process.env.CHROME_PATH ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const BENCHMARK_OUTPUT =
  process.env.E2E_BENCHMARK_OUTPUT ||
  path.resolve(__dirname, "../../../benchmarks/phase09_browser_baseline.json");
const BENCHMARK_LABEL = process.env.E2E_BENCHMARK_LABEL || "baseline";
const CLICK_COUNT = Number(process.env.E2E_CLICK_COUNT || "100");
const SEED = 42;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test.describe("Phase 09 Real-Browser 100-Click Click-to-Curve Benchmark", () => {
  test("measures cold + 100 seeded ready-scene clicks in Chrome with zero external network reads", async () => {
    test.setTimeout(180_000);
    const executablePath = fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined;
    const browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalHotPathRequests: string[] = [];
    let measureExternalRequests = false;

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("request", (req) => {
      if (!measureExternalRequests) return;
      const url = req.url();
      if (
        !url.startsWith(BASE_URL) &&
        !url.startsWith("http://localhost:3000") &&
        !url.startsWith("data:") &&
        !url.startsWith("blob:")
      ) {
        externalHotPathRequests.push(url);
      }
    });

    await page.goto(`${BASE_URL}/microscope`, { waitUntil: "networkidle" });
    await expect(page.getByText("API ready")).toBeVisible({ timeout: 15_000 });

    // Select the primary ready scene (2026-01-15 Nagpur-Wardha Sentinel-2 cube)
    const sceneSelect = page.locator("#microscope-scene-select");
    const targetOption = await sceneSelect
      .locator("option")
      .evaluateAll((opts) => {
        const match = opts.find((o) =>
          (o.getAttribute("value") || "").includes("20260115T052049_R062_T44QKJ"),
        );
        return match ? match.getAttribute("value") : null;
      });
    expect(targetOption).toBeTruthy();
    await sceneSelect.selectOption(targetOption!);
    await page.waitForTimeout(800);

    // Disable optional external reference basemap before timing ready-scene clicks
    const basemapBtn = page.getByRole("button", { name: /^Basemap:/ });
    if ((await basemapBtn.textContent())?.includes("On")) {
      await basemapBtn.click();
    }

    await page.evaluate(() => window.__SPECTRAEARTH_PERF__?.clear());
    measureExternalRequests = true;

    const mapSurface = page.getByTestId("atlas-map-surface");
    const box = await mapSurface.boundingBox();
    expect(box).not.toBeNull();

    // 1. Cold first ready-scene click at scene center
    let expectedReqId = 1;
    await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5);
    await expect(page.getByTestId("spectral-plot")).toHaveAttribute(
      "data-request-id",
      String(expectedReqId),
      { timeout: 10_000 },
    );

    // 2. 100 diverse seeded random clicks inside the covered square Sentinel-2 scene footprint
    const rng = mulberry32(SEED);
    let failures = 0;

    for (let i = 0; i < CLICK_COUNT; i++) {
      const fx = 0.34 + rng() * 0.32;
      const fy = 0.22 + rng() * 0.56;
      expectedReqId += 1;

      await page.mouse.click(box!.x + box!.width * fx, box!.y + box!.height * fy);
      try {
        await expect(page.getByTestId("spectral-plot")).toHaveAttribute(
          "data-request-id",
          String(expectedReqId),
          { timeout: 5_000 },
        );
      } catch {
        failures += 1;
      }
    }

    // Verify all 12 Sentinel-2 bands rendered cleanly on the last curve
    const plottedBandsCount = await page.getByTestId("spectral-point").count();
    expect(plottedBandsCount).toBe(12);

    // Explicitly verify outside-coverage response renders cleanly without hanging
    expectedReqId += 1;
    await page.getByLabel("Pixel longitude").fill("74.50000");
    await page.getByLabel("Pixel latitude").fill("14.50000");
    await page.getByRole("button", { name: "Inspect Pixel" }).click();
    await expect(page.getByTestId("spectral-plot-empty")).toHaveAttribute(
      "data-request-id",
      String(expectedReqId),
      { timeout: 5_000 },
    );
    await expect(page.getByText(/Pixel outside coverage/)).toBeVisible();

    const perfPayload = await page.evaluate(() => ({
      stats: window.__SPECTRAEARTH_PERF__?.getStats() ?? null,
      records: window.__SPECTRAEARTH_PERF__?.records ?? [],
    }));

    const records = perfPayload.records;
    const coldRecord = records[0] ?? null;
    const warmRecords = records.slice(1);
    const warmTotals = warmRecords
      .map((r) => r.totalClickToCurveMs)
      .sort((a, b) => a - b);

    const pct = (arr: number[], p: number) => {
      if (arr.length === 0) return 0;
      const idx = (p / 100) * (arr.length - 1);
      const lo = Math.floor(idx);
      const hi = Math.min(lo + 1, arr.length - 1);
      const w = idx - lo;
      return Number((arr[lo] * (1 - w) + arr[hi] * w).toFixed(2));
    };

    const output = {
      label: BENCHMARK_LABEL,
      timestamp_utc: new Date().toISOString(),
      browser_version: browser.version(),
      executable_path: executablePath ?? "playwright-bundled",
      scene_id: targetOption,
      seed: SEED,
      requested_warm_clicks: CLICK_COUNT,
      recorded_total_clicks: records.length,
      failures,
      external_network_requests_during_clicks: externalHotPathRequests.length,
      console_errors: consoleErrors.length,
      page_errors: pageErrors.length,
      cold_first_click_ms: coldRecord?.totalClickToCurveMs ?? null,
      warm_click_to_curve: {
        count: warmTotals.length,
        min_ms: warmTotals[0] ?? 0,
        p50_ms: pct(warmTotals, 50),
        p95_ms: pct(warmTotals, 95),
        p99_ms: pct(warmTotals, 99),
        max_ms: warmTotals[warmTotals.length - 1] ?? 0,
      },
      warm_api_fetch_ms: {
        p50_ms: pct(
          warmRecords.map((r) => r.apiFetchMs).sort((a, b) => a - b),
          50,
        ),
        p95_ms: pct(
          warmRecords.map((r) => r.apiFetchMs).sort((a, b) => a - b),
          95,
        ),
      },
      warm_paint_ms: {
        p50_ms: pct(
          warmRecords.map((r) => r.renderMs).sort((a, b) => a - b),
          50,
        ),
        p95_ms: pct(
          warmRecords.map((r) => r.renderMs).sort((a, b) => a - b),
          95,
        ),
      },
    };

    fs.mkdirSync(path.dirname(BENCHMARK_OUTPUT), { recursive: true });
    fs.writeFileSync(BENCHMARK_OUTPUT, JSON.stringify(output, null, 2), "utf8");
    console.log("[BROWSER BENCHMARK]", JSON.stringify(output));

    await browser.close();

    expect(externalHotPathRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(failures).toBe(0);
    expect(output.warm_click_to_curve.max_ms).toBeLessThan(500);
  });
});
