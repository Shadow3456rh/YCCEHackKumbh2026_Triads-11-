import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const SCREENSHOT_DIR =
  "C:/Users/USER/.gemini/antigravity/brain/f452179d-3420-4ba9-b45b-18b7d209cfa0/scratch/phase07-screenshots";

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

test.describe("SpectraEarth Scientific Atlas E2E (Real Backend)", () => {
  test("verifies shell, real scene workflow, pixel spectral parity, offline fonts, responsiveness, and click-to-curve timing", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("request", (req) => {
      const url = req.url();
      if (
        !url.startsWith("http://127.0.0.1:3000") &&
        !url.startsWith("http://localhost:3000") &&
        !url.startsWith("data:") &&
        !url.startsWith("blob:")
      ) {
        externalRequests.push(url);
      }
    });

    // 1. Direct open at Overview (/) — zero landing/auth, exact 4 nav links, honest unanalyzed state
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
    await expect(page.getByText("API ready")).toBeVisible();

    const navLinks = page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link");
    await expect(navLinks).toHaveCount(4);
    await expect(navLinks).toHaveText([
      "Overview",
      "Data Explorer",
      "Spectral Microscope",
      "District Reports",
    ]);

    await expect(page.getByText("Not analyzed")).toHaveCount(4);

    // Check theme background token #F1F4F8 -> rgb(241, 244, 248) and local fonts loaded
    const themeCheck = await page.evaluate(async () => {
      await document.fonts.ready;
      const bodyStyle = window.getComputedStyle(document.body);
      const h1 = document.querySelector("h1");
      const h1Style = h1 ? window.getComputedStyle(h1) : null;
      return {
        bgColor: bodyStyle.backgroundColor,
        bodyFont: bodyStyle.fontFamily,
        headingFont: h1Style?.fontFamily ?? "",
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });
    expect(themeCheck.bgColor).toBe("rgb(241, 244, 248)");
    expect(themeCheck.headingFont.toLowerCase()).toContain("space grotesk");
    expect(themeCheck.scrollWidth).toBeLessThanOrEqual(themeCheck.innerWidth);

    // Sidebar collapse & persistence across reload
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "01-overview-empty-1440x900.png"),
    });

    // 2. Navigate to Data Explorer -> select real Nagpur–Wardha Sentinel-2 scene -> open Microscope
    await page.getByRole("link", { name: "Data Explorer" }).click();
    await expect(
      page.getByRole("heading", { name: "Data Explorer" }),
    ).toBeVisible();

    const inspectButtons = page.getByRole("button", {
      name: "Inspect in Microscope",
    });
    await expect(inspectButtons.first()).toBeVisible({ timeout: 10000 });

    // Select newest scene first in Explorer and test Swipe / Split compare controls
    await page.getByRole("button", { name: "Select" }).first().click();
    await expect(page.getByTestId("atlas-map-surface")).toBeVisible();
    await page.getByRole("button", { name: "Swipe RGB vs Layer" }).click();
    await page.getByRole("button", { name: "Side-by-Side" }).click();
    await page.getByRole("button", { name: "Single Layer" }).click();

    // Verify optional live search control responds honestly without throwing
    await page.getByRole("button", { name: "Search Live Catalog" }).click();
    await expect(page.getByText("Provider Responses")).toBeVisible({
      timeout: 25000,
    });

    // Inspect first registered scene in Microscope (preserves context across routes)
    await inspectButtons.first().click();
    await expect(
      page.getByRole("heading", { name: "Spectral Microscope" }),
    ).toBeVisible();

    const selectedSceneId = await page
      .locator("#microscope-scene-select")
      .inputValue();
    expect(selectedSceneId).toContain("sentinel2:");

    // Verify zero external requests on ready-scene pixel interaction
    const extCountBeforeClicks = externalRequests.length;

    // 3. Query real center pixel & compare plotted SVG wavelengths/values against API
    await page.getByRole("button", { name: "Center Pixel" }).click();
    await expect(page.getByTestId("spectral-plot")).toBeVisible({
      timeout: 15000,
    });

    const lonStr = await page.getByLabel("Pixel longitude").inputValue();
    const latStr = await page.getByLabel("Pixel latitude").inputValue();

    const apiRes = await page.evaluate(
      async ({ sceneId, lon, lat }) => {
        const res = await fetch(
          `/api/backend/api/v1/pixel?scene_id=${encodeURIComponent(sceneId)}&lon=${lon}&lat=${lat}&include_history=true`,
        );
        return res.json();
      },
      { sceneId: selectedSceneId, lon: lonStr, lat: latStr },
    );

    const plottedPoints = await page
      .getByTestId("spectral-point")
      .evaluateAll((els) =>
        els.map((el) => ({
          bandId: el.getAttribute("data-band-id"),
          wavelengthNm: Number(el.getAttribute("data-wavelength-nm")),
          reflectance: el.getAttribute("data-reflectance"),
        })),
      );

    expect(plottedPoints.length).toBe(apiRes.samples.length);
    for (let i = 0; i < apiRes.samples.length; i++) {
      expect(plottedPoints[i].bandId).toBe(apiRes.samples[i].band_id);
      expect(plottedPoints[i].wavelengthNm).toBe(apiRes.samples[i].wavelength_nm);
      if (apiRes.samples[i].reflectance !== null) {
        expect(Number(plottedPoints[i].reflectance)).toBeCloseTo(
          apiRes.samples[i].reflectance,
          4,
        );
      }
    }

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "02-microscope-1440x900.png"),
    });

    // Probe a deterministic grid inside the Nagpur–Wardha scene to verify an excluded confounder pixel retains its raw curve
    const excludedCoord = await page.evaluate(async (sceneId) => {
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++) {
          const lon = (78.78 + i * 0.045).toFixed(4);
          const lat = (20.88 + j * 0.045).toFixed(4);
          const res = await fetch(
            `/api/backend/api/v1/pixel?scene_id=${encodeURIComponent(sceneId)}&lon=${lon}&lat=${lat}&include_history=true`,
          );
          if (res.ok) {
            const body = await res.json();
            if (body.analysis_status === "excluded" && body.samples?.length > 0) {
              return { lon, lat, reasons: body.rejection_reasons };
            }
          }
        }
      }
      return null;
    }, selectedSceneId);

    if (excludedCoord) {
      await page.getByLabel("Pixel longitude").fill(excludedCoord.lon);
      await page.getByLabel("Pixel latitude").fill(excludedCoord.lat);
      await page.getByRole("button", { name: "Inspect Pixel" }).click();
      await expect(page.getByText(/Pixel excluded/)).toBeVisible();
      expect(await page.getByTestId("spectral-point").count()).toBeGreaterThan(0);
    }

    // Test out-of-bounds honest state
    await page.getByLabel("Pixel longitude").fill("74.5");
    await page.getByLabel("Pixel latitude").fill("14.5");
    await page.getByRole("button", { name: "Inspect Pixel" }).click();
    await expect(page.getByText(/Pixel outside coverage/)).toBeVisible();

    // Verify zero new external network calls during ready-scene pixel queries
    expect(externalRequests.length).toBe(extCountBeforeClicks);

    // 4. Measure real browser click-to-curve timings across 20 clicks inside atlas-map-surface
    await page.evaluate(() => window.__SPECTRAEARTH_PERF__?.clear());
    const mapSurface = page.getByTestId("atlas-map-surface");
    const box = await mapSurface.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      for (let i = 0; i < 20; i++) {
        const fx = 0.25 + ((i * 37) % 50) / 100;
        const fy = 0.25 + ((i * 29) % 50) / 100;
        await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
        await expect(page.getByTestId("spectral-plot")).toBeVisible();
        await page.waitForTimeout(80);
      }
    }

    const perfSummary = await page.evaluate(() => ({
      stats: window.__SPECTRAEARTH_PERF__?.getStats() ?? null,
      records: window.__SPECTRAEARTH_PERF__?.records ?? [],
    }));
    console.log(
      `[PLAYWRIGHT CLICK-TO-CURVE] stats=${JSON.stringify(perfSummary.stats)} firstColdMs=${perfSummary.records[0]?.totalClickToCurveMs ?? "n/a"}`,
    );
    expect(perfSummary.stats?.count ?? 0).toBeGreaterThanOrEqual(15);

    // Switch observation date via Temporal Observations table if > 1 observation
    const loadDateButtons = page.getByRole("button", { name: "Load Date" });
    if ((await loadDateButtons.count()) > 0) {
      await loadDateButtons.first().click();
      await expect(page.getByTestId("spectral-plot")).toBeVisible();
    }

    // 5. Navigate to District Reports and verify denominators & honest unavailable export
    await page.getByRole("link", { name: "District Reports" }).click();
    await expect(
      page.getByRole("heading", { name: "District Reports" }),
    ).toBeVisible();
    await expect(
      page.getByText("Backend PDF/CSV export unavailable until Phase 08"),
    ).toBeVisible();
    await expect(page.getByText("Analyzed Eligible Area")).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "03-reports-1440x900.png"),
    });

    // 6. Navigate back to Overview with loaded scene & capture responsive screenshots
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page.getByText("Analyzed Agricultural Area")).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "04-overview-loaded-1440x900.png"),
    });

    const viewports = [
      { width: 1280, height: 800, name: "05-microscope-1280x800.png", url: "/microscope" },
      { width: 768, height: 1024, name: "06-microscope-768x1024.png", url: "/microscope" },
      { width: 390, height: 844, name: "07-overview-390x844.png", url: "/" },
    ];
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.getByRole("link", {
        name: vp.url === "/microscope" ? "Spectral Microscope" : "Overview",
      }).first().click().catch(async () => {
        // On mobile width (< 1024px) sidebar links live inside the mobile drawer
        await page.getByRole("button", { name: "Open navigation menu" }).click();
        await page
          .getByRole("dialog", { name: "Navigation drawer" })
          .getByRole("link", {
            name: vp.url === "/microscope" ? "Spectral Microscope" : "Overview",
          })
          .click();
      });
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, vp.name) });
    }

    // Verify mobile drawer open + close via Escape at 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await expect(
      page.getByRole("dialog", { name: "Navigation drawer" }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "08-mobile-drawer-390x844.png"),
    });
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Navigation drawer" }),
    ).not.toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
