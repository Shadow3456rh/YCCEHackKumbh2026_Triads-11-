"""Deterministic offline exporters (PDF via ReportLab, CSV, and JSON) for Phase 08."""

from __future__ import annotations

import csv
import io
import math

from reportlab.graphics.shapes import Circle, Drawing, Rect, String, Wedge
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app.schemas.reports import DistrictReportResponse

ATLAS_TEXT = colors.HexColor("#142033")
ATLAS_MUTED = colors.HexColor("#526174")
ATLAS_PRIMARY = colors.HexColor("#2457D6")
ATLAS_SKY_SOFT = colors.HexColor("#EBF2FF")
ATLAS_SKY_TINT = colors.HexColor("#F4F8FF")
ATLAS_BORDER = colors.HexColor("#DCE3EB")
ATLAS_BG = colors.HexColor("#F1F4F8")
ATLAS_SPACE = colors.HexColor("#0F2342")

SEV_HEALTHY = colors.HexColor("#2E7D32")
SEV_MILD = colors.HexColor("#D6A600")
SEV_MOD = colors.HexColor("#DD751E")
SEV_SEVERE = colors.HexColor("#B83232")
SEV_MUTED = colors.HexColor("#9BA8B7")


def render_report_json(report: DistrictReportResponse) -> str:
    """Serialize validated report payload to machine-readable JSON."""
    return report.model_dump_json(indent=2)


def render_report_csv(report: DistrictReportResponse) -> str:
    """Serialize report summary, area denominators, exclusions, and priority zones to CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)

    ab = report.area_breakdown
    prov = report.provenance

    writer.writerow(["section", "metric", "value", "unit_or_denominator"])
    writer.writerow(["metadata", "report_id", report.report_id, "id"])
    writer.writerow(["metadata", "scope_type", report.scope_type, "scope"])
    writer.writerow(["metadata", "scope_name", report.scope_name, "label"])
    writer.writerow(
        ["metadata", "boundary_source", report.boundary_source or "user_geometry", "source"]
    )
    writer.writerow(["metadata", "scene_id", prov.scene_id, "id"])
    writer.writerow(["metadata", "sensor", prov.sensor, "sensor"])
    writer.writerow(["metadata", "acquired_at_utc", prov.acquired_at.isoformat(), "iso8601"])
    writer.writerow(["metadata", "crs", prov.crs, "crs"])
    writer.writerow(["metadata", "analysis_resolution_m", prov.analysis_resolution_m, "meters"])
    writer.writerow(["metadata", "config_version", prov.config_version, "version"])
    writer.writerow(["metadata", "generator_mode", prov.generator_mode, "mode"])

    writer.writerow(["area", "total_region_area_ha", ab.total_region_area_ha, "ha_wgs84_geodesic"])
    writer.writerow(
        ["area", "observed_area_ha", ab.observed_area_ha, f"{ab.total_clipped_pixels} px"]
    )
    writer.writerow(
        [
            "area",
            "valid_observation_area_ha",
            ab.valid_observation_area_ha,
            f"{ab.valid_observation_pixels}/{ab.total_clipped_pixels} px",
        ]
    )
    writer.writerow(
        [
            "area",
            "analyzed_agricultural_area_ha",
            ab.analyzed_agricultural_area_ha,
            f"{ab.eligible_pixels}/{ab.total_clipped_pixels} px",
        ]
    )
    writer.writerow(
        [
            "area",
            "excluded_or_unknown_area_ha",
            ab.excluded_or_unknown_area_ha,
            f"{ab.excluded_pixels}/{ab.total_clipped_pixels} px",
        ]
    )
    writer.writerow(
        ["area", "unobserved_outside_scene_area_ha", ab.unobserved_outside_scene_area_ha, "ha"]
    )
    writer.writerow(["area", "healthy_area_ha", ab.healthy_area_ha, "ha"])
    writer.writerow(["area", "mild_stress_area_ha", ab.mild_stress_area_ha, "ha"])
    writer.writerow(["area", "moderate_stress_area_ha", ab.moderate_stress_area_ha, "ha"])
    writer.writerow(["area", "severe_stress_area_ha", ab.severe_stress_area_ha, "ha"])
    writer.writerow(
        [
            "area",
            "total_potential_stress_area_ha",
            ab.total_potential_stress_area_ha,
            f"{ab.potential_stress_pct_of_eligible}% of eligible",
        ]
    )
    writer.writerow(
        ["area", "usable_coverage_pct_of_observed", ab.usable_coverage_pct_of_observed, "%"]
    )
    writer.writerow(["area", "reconciliation_ok", ab.reconciliation_ok, "boolean"])
    writer.writerow(
        [
            "baseline",
            "naive_baseline_flagged_pixels",
            report.naive_baseline_flagged_pixels,
            "pixels",
        ]
    )

    for reason, cnt in sorted(report.exclusion_reason_counts.items()):
        writer.writerow(["exclusion", reason, cnt, f"pixels / {ab.total_clipped_pixels}"])

    if report.temporal_delta is not None:
        td = report.temporal_delta
        writer.writerow(["temporal", "baseline_scene_id", td.baseline_scene_id, "scene_id"])
        writer.writerow(["temporal", "days_between", td.days_between, "days"])
        writer.writerow(["temporal", "common_eligible_pixels", td.common_eligible_pixels, "pixels"])
        writer.writerow(["temporal", "mean_delta_ndvi", td.mean_delta_ndvi, "unitless"])
        writer.writerow(["temporal", "mean_delta_ndre", td.mean_delta_ndre, "unitless"])
        writer.writerow(["temporal", "mean_delta_ndmi", td.mean_delta_ndmi, "unitless"])
        writer.writerow(
            ["temporal", "mean_delta_severity_0_100", td.mean_delta_severity_0_100, "0-100"]
        )

    for z in report.priority_zones:
        summary_str = (
            f"{z.centroid_lat:.5f}N, {z.centroid_lon:.5f}E | {z.area_ha} ha | "
            f"sev={z.mean_severity_0_100}/100 ({z.severity_category})"
        )
        writer.writerow(
            [
                "priority_zone",
                z.zone_id,
                summary_str,
                "; ".join(z.contributing_indicators),
            ]
        )

    for idx, caveat in enumerate(report.scientific_caveats, start=1):
        writer.writerow(["caveat", f"caveat_{idx}", caveat, "scientific_disclaimer"])

    return buf.getvalue()


def _table_style() -> TableStyle:
    return TableStyle(
        [
            ("BACKGROUND", (0, 0), (-1, 0), ATLAS_BG),
            ("TEXTCOLOR", (0, 0), (-1, 0), ATLAS_TEXT),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, 0), 8.5),
            ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
            ("FONTSIZE", (0, 1), (-1, -1), 8),
            ("TEXTCOLOR", (0, 1), (-1, -1), ATLAS_TEXT),
            ("GRID", (0, 0), (-1, -1), 0.5, ATLAS_BORDER),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]
    )


def _sensor_label(sensor: str) -> str:
    if sensor == "emit":
        return "NASA EMIT L2A"
    if sensor == "landsat":
        return "Landsat 8/9 L2"
    return "Sentinel-2 L2A"


def _health_summary_for_stress(stress_pct: float) -> tuple[str, colors.Color, str]:
    clamped = max(0.0, min(100.0, stress_pct))
    if clamped < 25.0:
        return (
            "Mostly Healthy",
            SEV_HEALTHY,
            "Keep regular irrigation and re-check on the next satellite pass.",
        )
    if clamped < 45.0:
        return (
            "Mild Stress",
            SEV_MILD,
            "Walk flagged patches below before early moisture stress spreads.",
        )
    if clamped < 70.0:
        return (
            "Moderate Stress",
            SEV_MOD,
            "Prioritize top spots below for soil moisture and leaf checks.",
        )
    return (
        "High Stress",
        SEV_SEVERE,
        "Inspect priority zones immediately and verify crop & irrigation status.",
    )


def _health_bar_drawing(stress_pct: float, width_pt: float) -> Drawing:
    """Vector 4-segment Common Crop Health Score bar with position marker."""
    h = 18.0
    bar_y = 9.0
    bar_h = 6.5
    d = Drawing(width_pt, h)
    segments = [
        (0.25, SEV_HEALTHY),
        (0.20, SEV_MILD),
        (0.25, SEV_MOD),
        (0.30, SEV_SEVERE),
    ]
    x = 0.0
    for frac, col in segments:
        seg_w = width_pt * frac
        d.add(Rect(x, bar_y, seg_w, bar_h, fillColor=col, strokeColor=None, rx=1.5, ry=1.5))
        x += seg_w
    clamped = max(0.0, min(100.0, stress_pct))
    mx = max(3.0, min(width_pt - 3.0, width_pt * (clamped / 100.0)))
    d.add(Rect(mx - 2.2, bar_y - 1.5, 4.4, bar_h + 3.0, fillColor=ATLAS_TEXT, strokeColor=colors.white, strokeWidth=1.0, rx=1.5, ry=1.5))
    ticks = [(0.0, "0 Healthy", "start"), (0.25, "25", "middle"), (0.45, "45", "middle"), (0.70, "70", "middle"), (1.0, "100", "end")]
    for frac, txt, anchor in ticks:
        d.add(String(width_pt * frac, 1.0, txt, fontName="Helvetica", fontSize=5.8, fillColor=ATLAS_MUTED, textAnchor=anchor))
    return d


def _ring_drawing(pct: float, ring_color: colors.Color, size: float = 34.0) -> Drawing:
    """Vector circular progress ring matching Microscope metric cards."""
    clamped = max(0.0, min(100.0, pct))
    d = Drawing(size, size)
    cx = cy = size / 2.0
    outer_r = size / 2.0 - 1.5
    inner_r = outer_r - 4.2
    # Track ring
    d.add(Circle(cx, cy, outer_r, fillColor=ATLAS_BORDER, strokeColor=None))
    # Active arc clockwise from 12 o'clock (90 deg)
    if clamped > 0.5:
        sweep = 360.0 * (clamped / 100.0)
        start_angle = 90.0 - sweep
        if clamped >= 99.5:
            d.add(Circle(cx, cy, outer_r, fillColor=ring_color, strokeColor=None))
        else:
            d.add(
                Wedge(
                    cx,
                    cy,
                    outer_r,
                    start_angle,
                    90.0,
                    fillColor=ring_color,
                    strokeColor=None,
                )
            )
    # Inner cutout
    d.add(Circle(cx, cy, inner_r, fillColor=ATLAS_SKY_TINT, strokeColor=None))
    d.add(
        String(
            cx,
            cy - 2.6,
            f"{int(round(clamped))}%",
            fontName="Courier-Bold",
            fontSize=6.8,
            fillColor=ATLAS_TEXT,
            textAnchor="middle",
        )
    )
    return d


def _progress_bar_drawing(pct: float, bar_color: colors.Color, width_pt: float) -> Drawing:
    h = 5.5
    clamped = max(0.0, min(100.0, pct))
    d = Drawing(width_pt, h)
    d.add(Rect(0, 0, width_pt, h, fillColor=ATLAS_BG, strokeColor=None, rx=2.5, ry=2.5))
    if clamped > 0:
        d.add(
            Rect(
                0,
                0,
                max(4.0, width_pt * (clamped / 100.0)),
                h,
                fillColor=bar_color,
                strokeColor=None,
                rx=2.5,
                ry=2.5,
            )
        )
    return d


def _card_style(bg: colors.Color = colors.white, pad: float = 8.0, radius: float = 8.0) -> TableStyle:
    return TableStyle(
        [
            ("BACKGROUND", (0, 0), (-1, -1), bg),
            ("BOX", (0, 0), (-1, -1), 0.7, ATLAS_BORDER),
            ("ROUNDEDCORNERS", [radius, radius, radius, radius]),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), pad),
            ("RIGHTPADDING", (0, 0), (-1, -1), pad),
            ("TOPPADDING", (0, 0), (-1, -1), pad),
            ("BOTTOMPADDING", (0, 0), (-1, -1), pad),
        ]
    )


def _plain_exclusion_label(code: str) -> str:
    mapping = {
        "BARE_SOIL_OR_FALLOW": "Bare soil / fallow",
        "WATER_BODY_EXCLUDED": "Water body",
        "BRIGHT_ROOF_OR_IMPERVIOUS": "Bright roof / built-up",
        "CLOUD_MASKED": "Cloud cover",
        "CLOUD_OR_CAST_SHADOW": "Cloud shadow",
        "INSUFFICIENT_VALID_BANDS": "Missing bands",
        "NODATA_OR_DEFECTIVE": "NoData / edge",
        "EMIT_QUALITY_FLAGGED": "EMIT swath flag",
    }
    return mapping.get(code, code.replace("_", " ").title())


def _safe_text(text: str) -> str:
    """Keep characters WinAnsi-safe for built-in Helvetica/Courier fonts."""
    return (
        text.replace("—", "-")
        .replace("–", "-")
        .replace("•", "-")
        .replace("→", "->")
        .replace("Δ", "d")
        .replace("₀", "0")
    )


def render_report_pdf(report: DistrictReportResponse) -> bytes:
    """Render a Microscope-style card-based PDF report using ReportLab vector graphics."""
    buf = io.BytesIO()
    page_margin = 12 * mm
    content_w = A4[0] - 2 * page_margin  # ~186 mm = ~527 pt
    gap = 7.0
    half_w = (content_w - gap) / 2.0

    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=page_margin,
        rightMargin=page_margin,
        topMargin=page_margin,
        bottomMargin=page_margin,
        title=f"SpectraEarth Crop Health Report - {report.scope_name}",
        author="SpectraEarth Scientific Atlas",
    )

    styles = getSampleStyleSheet()
    micro = ParagraphStyle("Micro", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=6.3, leading=8, textColor=ATLAS_PRIMARY)
    h1_style = ParagraphStyle("CardH1", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=14.5, leading=17, textColor=ATLAS_TEXT)
    h2_style = ParagraphStyle("CardH2", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8.5, leading=10.5, textColor=ATLAS_TEXT)
    score_big = ParagraphStyle("ScoreBig", parent=styles["Normal"], fontName="Courier-Bold", fontSize=19, leading=21, textColor=ATLAS_TEXT)
    body = ParagraphStyle("BodySm", parent=styles["Normal"], fontName="Helvetica", fontSize=7.4, leading=10, textColor=ATLAS_TEXT)
    muted = ParagraphStyle("MutedSm", parent=styles["Normal"], fontName="Helvetica", fontSize=6.8, leading=9.2, textColor=ATLAS_MUTED)
    mono = ParagraphStyle("MonoSm", parent=styles["Normal"], fontName="Courier", fontSize=6.4, leading=8.5, textColor=ATLAS_MUTED)
    mono_bold = ParagraphStyle("MonoBold", parent=styles["Normal"], fontName="Courier-Bold", fontSize=9.2, leading=11, textColor=ATLAS_TEXT)
    tiny_pill = ParagraphStyle("TinyPill", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=6.2, leading=7.5, textColor=ATLAS_PRIMARY)

    ab = report.area_breakdown
    prov = report.provenance
    stress_pct = max(0.0, min(100.0, float(ab.potential_stress_pct_of_eligible)))
    health_score = max(0, min(100, int(round(100.0 - stress_pct))))
    health_label, health_color, next_action = _health_summary_for_stress(stress_pct)
    coverage_pct = (
        min(100.0, (ab.observed_area_ha / ab.total_region_area_ha) * 100.0)
        if ab.total_region_area_ha > 0
        else 0.0
    )
    sensor_name = _sensor_label(prov.sensor)
    bbox_str = ", ".join(f"{v:.3f}" for v in report.aoi_bbox_wgs84)

    story: list[object] = []

    # ── 1. HEADER BANNER CARD ────────────────────────────────────────────
    left_hdr = [
        Paragraph(f"SPECTRAEARTH  ·  {sensor_name.upper()}", micro),
        Spacer(1, 2),
        Paragraph(_safe_text(f"Crop Health Report - {report.scope_name}"), h1_style),
        Spacer(1, 1.5),
        Paragraph(
            _safe_text(
                f"{report.scope_type.replace('_', ' ').title()} · "
                f"{prov.analysis_resolution_m:.0f} m grid · {prov.band_count} bands · "
                f"Pass {prov.acquired_at.strftime('%Y-%m-%d')}"
            ),
            muted,
        ),
    ]
    right_hdr = Table(
        [
            [
                Paragraph(
                    f"<b>{report.report_id}</b><br/>"
                    f"Generated: {report.generated_at.strftime('%Y-%m-%d %H:%M')} UTC<br/>"
                    f"Bounds: {bbox_str}",
                    mono,
                )
            ]
        ],
        colWidths=[150],
        style=_card_style(colors.white, pad=6.0, radius=6.0),
    )
    hdr_card = Table(
        [[left_hdr, right_hdr]],
        colWidths=[content_w - 172, 156],
        style=TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), ATLAS_SKY_TINT),
                ("BOX", (0, 0), (-1, -1), 0.8, ATLAS_BORDER),
                ("ROUNDEDCORNERS", [10, 10, 10, 10]),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (0, 0), 10),
                ("RIGHTPADDING", (1, 0), (1, 0), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
            ]
        ),
    )
    story.append(hdr_card)
    story.append(Spacer(1, gap))

    # ── 2. ROW 1: COMMON CROP HEALTH SCORE + 2x2 CIRCULAR RING CARDS ─────
    inner_status = Table(
        [
            [
                Paragraph(
                    _safe_text(
                        f"<b>Status:</b> {report.headline_summary}<br/>"
                        f"<b>Next:</b> {next_action}"
                    ),
                    body,
                )
            ]
        ],
        colWidths=[half_w - 16],
        style=_card_style(colors.white, pad=6.0, radius=6.0),
    )
    score_card = Table(
        [
            [
                [
                    Paragraph("COMMON CROP HEALTH SCORE", micro),
                    Spacer(1, 2),
                    Paragraph(
                        f"{health_score} / 100   <font size='9' color='#{health_color.hexval()[2:]}'><b>{health_label}</b></font>",
                        score_big,
                    ),
                    Paragraph(
                        f"Stress Share: {stress_pct:.1f}%  ·  {ab.analyzed_agricultural_area_ha:,.1f} ha checked",
                        muted,
                    ),
                    Spacer(1, 5),
                    _health_bar_drawing(stress_pct, half_w - 18),
                    Spacer(1, 5),
                    inner_status,
                ]
            ]
        ],
        colWidths=[half_w],
        style=_card_style(ATLAS_SKY_TINT, pad=8.0, radius=9.0),
    )

    ring_w = (half_w - 5.0) / 2.0

    def _mini_ring_card(title: str, value: str, pill: str, pct: float, col: colors.Color) -> Table:
        txt_block = [
            Paragraph(title, ParagraphStyle("RT", parent=muted, fontName="Helvetica-Bold", fontSize=6.2, leading=7.5)),
            Spacer(1, 1),
            Paragraph(value, mono_bold),
            Spacer(1, 1.5),
            Paragraph(pill, tiny_pill),
        ]
        return Table(
            [[_ring_drawing(pct, col, size=34.0), txt_block]],
            colWidths=[38, ring_w - 46],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), ATLAS_SKY_TINT),
                    ("BOX", (0, 0), (-1, -1), 0.7, ATLAS_BORDER),
                    ("ROUNDEDCORNERS", [8, 8, 8, 8]),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ]
            ),
        )

    rings_grid = Table(
        [
            [
                _mini_ring_card("Crop Checked", f"{ab.analyzed_agricultural_area_ha:,.1f} ha", f"{ab.eligible_coverage_pct_of_observed:.0f}% clear", ab.eligible_coverage_pct_of_observed, ATLAS_PRIMARY),
                _mini_ring_card("Stressed Area", f"{ab.total_potential_stress_area_ha:,.1f} ha", f"High: {ab.severe_stress_area_ha:,.1f} ha", stress_pct, health_color),
            ],
            [
                _mini_ring_card("Clear Sky", f"{ab.usable_coverage_pct_of_observed:.1f}%", f"{ab.excluded_or_unknown_area_ha:,.1f} ha skip", ab.usable_coverage_pct_of_observed, ATLAS_PRIMARY),
                _mini_ring_card("Selected Area", f"{ab.total_region_area_ha:,.1f} ha", f"Out: {ab.unobserved_outside_scene_area_ha:,.1f} ha", coverage_pct, ATLAS_PRIMARY),
            ],
        ],
        colWidths=[ring_w, ring_w],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        ),
    )
    rings_grid._argW[0] = ring_w + 2.5
    rings_grid._argW[1] = ring_w + 2.5

    row1 = Table(
        [[score_card, rings_grid]],
        colWidths=[half_w, half_w],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (0, 0), 0),
                ("RIGHTPADDING", (0, 0), (0, 0), gap / 2),
                ("LEFTPADDING", (1, 0), (1, 0), gap / 2),
                ("RIGHTPADDING", (1, 0), (1, 0), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        ),
    )
    story.append(row1)
    story.append(Spacer(1, gap))

    # ── 3. ROW 2: ALL TECHNICAL SCORES + CROP HEALTH BREAKDOWN ──────────
    tile_w = (half_w - 20.0) / 4.0

    def _tile(lbl: str, val: str) -> Table:
        return Table(
            [[Paragraph(f"<font size='5.8' color='#526174'>{lbl}</font><br/><font name='Courier-Bold' size='7.4' color='#142033'>{val}</font>", body)]],
            colWidths=[tile_w],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), ATLAS_SKY_TINT),
                    ("ROUNDEDCORNERS", [5, 5, 5, 5]),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 3),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ]
            ),
        )

    tech_grid = Table(
        [
            [
                _tile("Healthy", f"{ab.healthy_area_ha:,.1f} ha"),
                _tile("Mild", f"{ab.mild_stress_area_ha:,.1f} ha"),
                _tile("Moderate", f"{ab.moderate_stress_area_ha:,.1f} ha"),
                _tile("Severe", f"{ab.severe_stress_area_ha:,.1f} ha"),
            ],
            [
                _tile("Eligible px", f"{ab.eligible_pixels:,}"),
                _tile("Excluded px", f"{ab.excluded_pixels:,}"),
                _tile("Bands", f"{prov.band_count}"),
                _tile("Reconciled", "Yes" if ab.reconciliation_ok else "Check"),
            ],
        ],
        colWidths=[tile_w + 1.5] * 4,
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ]
        ),
    )
    tech_card = Table(
        [[[Paragraph("All Technical Scores", h2_style), Spacer(1, 3), tech_grid]]],
        colWidths=[half_w],
        style=_card_style(colors.white, pad=8.0, radius=9.0),
    )

    denom = max(1, ab.eligible_pixels)
    bar_w = half_w - 18.0
    sev_items = [
        ("High Stress", ab.severe_stress_area_ha, report.severity_counts.get("severe", 0), SEV_SEVERE),
        ("Moderate Stress", ab.moderate_stress_area_ha, report.severity_counts.get("moderate", 0), SEV_MOD),
        ("Mild Stress", ab.mild_stress_area_ha, report.severity_counts.get("mild", 0), SEV_MILD),
        ("Healthy Crop", ab.healthy_area_ha, report.severity_counts.get("healthy", 0), SEV_HEALTHY),
    ]
    sev_content: list[object] = [Paragraph("Crop Health Breakdown", h2_style), Spacer(1, 4)]
    for lbl, area_ha, cnt, col in sev_items:
        pct = (cnt / denom) * 100.0
        sev_content.append(
            Table(
                [[Paragraph(f"<b>{lbl}</b>", body), Paragraph(f"{area_ha:,.1f} ha  ·  {pct:.1f}%", ParagraphStyle("R", parent=mono, alignment=2))]],
                colWidths=[bar_w * 0.52, bar_w * 0.48],
                style=TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 1)]),
            )
        )
        sev_content.append(_progress_bar_drawing(pct, col, bar_w))
        sev_content.append(Spacer(1, 3.5))

    sev_card = Table([[sev_content]], colWidths=[half_w], style=_card_style(colors.white, pad=8.0, radius=9.0))

    row2 = Table(
        [[tech_card, sev_card]],
        colWidths=[half_w, half_w],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (0, 0), 0),
                ("RIGHTPADDING", (0, 0), (0, 0), gap / 2),
                ("LEFTPADDING", (1, 0), (1, 0), gap / 2),
                ("RIGHTPADDING", (1, 0), (1, 0), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        ),
    )
    story.append(row2)
    story.append(Spacer(1, gap))

    # ── 4. ROW 3: SKIPPED NON-CROP AREAS + CHANGE OVER TIME / OVERVIEW ──
    ex_entries = sorted(report.exclusion_reason_counts.items(), key=lambda kv: -kv[1])[:6]
    ex_content: list[object] = [
        Paragraph(
            f"<b>Skipped Non-Crop Areas</b>  <font size='6.4' color='#2457D6'>(Naive red flags: {report.naive_baseline_flagged_pixels:,} px)</font>",
            h2_style,
        ),
        Spacer(1, 3),
    ]
    if ex_entries:
        ex_rows = []
        for i in range(0, len(ex_entries), 2):
            pair = []
            for code, cnt in ex_entries[i : i + 2]:
                pair.append(
                    Paragraph(
                        f"<font color='#142033'>{_plain_exclusion_label(code)}</font><br/>"
                        f"<font name='Courier-Bold' size='7' color='#526174'>{(cnt * ab.pixel_area_ha):.1f} ha ({cnt:,} px)</font>",
                        body,
                    )
                )
            while len(pair) < 2:
                pair.append(Paragraph("", body))
            ex_rows.append(pair)
        ex_content.append(
            Table(
                ex_rows,
                colWidths=[(half_w - 20) / 2, (half_w - 20) / 2],
                style=TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), ATLAS_SKY_TINT),
                        ("GRID", (0, 0), (-1, -1), 1.5, colors.white),
                        ("ROUNDEDCORNERS", [5, 5, 5, 5]),
                        ("LEFTPADDING", (0, 0), (-1, -1), 5),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                    ]
                ),
            )
        )
    else:
        ex_content.append(Paragraph("No non-crop pixels were excluded inside this boundary.", muted))

    ex_card = Table([[ex_content]], colWidths=[half_w], style=_card_style(colors.white, pad=8.0, radius=9.0))

    if report.temporal_delta is not None:
        td = report.temporal_delta
        td_content: list[object] = [
            Paragraph(
                f"<b>Change Over Time</b>  <font size='6.4' color='#526174'>{td.days_between} days apart</font>",
                h2_style,
            ),
            Spacer(1, 2),
            Paragraph(
                f"{td.baseline_acquired_at.strftime('%Y-%m-%d')} -> {td.target_acquired_at.strftime('%Y-%m-%d')}  ·  "
                f"{td.common_eligible_pixels:,} matched pixels",
                muted,
            ),
            Spacer(1, 4),
            Table(
                [
                    [
                        Paragraph(f"<font size='5.8' color='#526174'>dNDVI</font><br/><font name='Courier-Bold' size='8'>{td.mean_delta_ndvi if td.mean_delta_ndvi is not None else '-'}</font>", body),
                        Paragraph(f"<font size='5.8' color='#526174'>dNDRE</font><br/><font name='Courier-Bold' size='8'>{td.mean_delta_ndre if td.mean_delta_ndre is not None else '-'}</font>", body),
                        Paragraph(f"<font size='5.8' color='#526174'>dNDMI</font><br/><font name='Courier-Bold' size='8'>{td.mean_delta_ndmi if td.mean_delta_ndmi is not None else '-'}</font>", body),
                        Paragraph(f"<font size='5.8' color='#526174'>dStress</font><br/><font name='Courier-Bold' size='8'>{td.mean_delta_severity_0_100 if td.mean_delta_severity_0_100 is not None else '-'}</font>", body),
                    ]
                ],
                colWidths=[(half_w - 18) / 4] * 4,
                style=TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, -1), ATLAS_SKY_TINT),
                        ("GRID", (0, 0), (-1, -1), 1.5, colors.white),
                        ("ROUNDEDCORNERS", [5, 5, 5, 5]),
                        ("LEFTPADDING", (0, 0), (-1, -1), 4),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                        ("TOPPADDING", (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ]
                ),
            ),
        ]
        right_mid_card = Table([[td_content]], colWidths=[half_w], style=_card_style(colors.white, pad=8.0, radius=9.0))
    else:
        weights_txt = (
            "NDVI 35.7% · NDMI 35.7% · SAM 28.6% (no Red-Edge band)."
            if prov.sensor == "landsat"
            else "NDVI 25% · NDRE 30% · NDMI 25% · SAM 20%."
        )
        right_mid_card = Table(
            [
                [
                    [
                        Paragraph("Scoring Basis & Coverage", h2_style),
                        Spacer(1, 3),
                        Paragraph(f"<b>Common Score Weights:</b> {weights_txt}", body),
                        Spacer(1, 2),
                        Paragraph(
                            f"<b>Area Method:</b> {_safe_text(ab.area_calculation_method)}",
                            muted,
                        ),
                        Spacer(1, 2),
                        Paragraph(
                            "Single-date baseline: multi-date change deltas appear automatically when an earlier co-registered pass is available.",
                            muted,
                        ),
                    ]
                ]
            ],
            colWidths=[half_w],
            style=_card_style(colors.white, pad=8.0, radius=9.0),
        )

    row3 = Table(
        [[ex_card, right_mid_card]],
        colWidths=[half_w, half_w],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (0, 0), 0),
                ("RIGHTPADDING", (0, 0), (0, 0), gap / 2),
                ("LEFTPADDING", (1, 0), (1, 0), gap / 2),
                ("RIGHTPADDING", (1, 0), (1, 0), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        ),
    )
    story.append(row3)
    story.append(Spacer(1, gap))

    # ── 5. PRIORITY SPOTS TO VISIT (2-COL MINI-CARDS) ────────────────────
    if report.priority_zones:
        z_rows = []
        z_w = (content_w - 26.0) / 2.0
        for i in range(0, len(report.priority_zones), 2):
            pair = []
            for z in report.priority_zones[i : i + 2]:
                cat_color = (
                    SEV_SEVERE
                    if "severe" in z.severity_category
                    else SEV_MOD
                    if "moderate" in z.severity_category
                    else SEV_MILD
                    if "mild" in z.severity_category
                    else SEV_HEALTHY
                )
                pair.append(
                    Paragraph(
                        _safe_text(
                            f"<b>#{z.rank} · <font color='#{cat_color.hexval()[2:]}'>{z.severity_category.replace('_', ' ').title()}</font></b>"
                            f"  <font name='Courier-Bold' size='6.8' color='#142033'>[{z.mean_severity_0_100:.0f}/100 · {z.area_ha:.1f} ha]</font><br/>"
                            f"<font name='Courier' size='6.3' color='#526174'>{z.centroid_lat:.4f}N, {z.centroid_lon:.4f}E</font><br/>"
                            f"<font size='6.6' color='#526174'>{'; '.join(z.contributing_indicators[:2])}</font>"
                        ),
                        body,
                    )
                )
            while len(pair) < 2:
                pair.append(Paragraph("", body))
            z_rows.append(pair)

        zones_inner = Table(
            z_rows,
            colWidths=[z_w, z_w],
            style=TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, -1), ATLAS_SKY_TINT),
                    ("GRID", (0, 0), (-1, -1), 2.5, colors.white),
                    ("ROUNDEDCORNERS", [6, 6, 6, 6]),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ]
            ),
        )
        story.append(
            Table(
                [[[Paragraph(f"Top Spots to Visit ({len(report.priority_zones)})", h2_style), Spacer(1, 3), zones_inner]]],
                colWidths=[content_w],
                style=_card_style(colors.white, pad=8.0, radius=9.0),
            )
        )
        story.append(Spacer(1, gap))

    # ── 6. SATELLITE SOURCE & FIELD NOTES (2-COL FOOTER CARDS) ───────────
    wl_span = f"{prov.wavelength_range_nm[0]:.0f}-{prov.wavelength_range_nm[1]:.0f} nm"
    prov_card = Table(
        [
            [
                [
                    Paragraph("Satellite Source & Provenance", h2_style),
                    Spacer(1, 2),
                    Paragraph(_safe_text(prov.scene_id), mono),
                    Spacer(1, 1.5),
                    Paragraph(
                        _safe_text(
                            f"{sensor_name} ({prov.product} v{prov.version}, {prov.acquisition_mode})<br/>"
                            f"{prov.crs} · {prov.analysis_resolution_m:.0f} m · {prov.band_count} bands ({wl_span})<br/>"
                            f"Pipeline {prov.pipeline_version} · Config {prov.config_version}"
                        ),
                        muted,
                    ),
                ]
            ]
        ],
        colWidths=[half_w],
        style=_card_style(colors.white, pad=8.0, radius=9.0),
    )

    notes_items = list(report.field_verification_guidance[:2]) + list(report.scientific_caveats[:2])
    notes_content: list[object] = [Paragraph("Field Notes & Limitations", h2_style), Spacer(1, 2)]
    for note in notes_items:
        notes_content.append(Paragraph(_safe_text(f"- {note}"), muted))
    notes_card = Table([[notes_content]], colWidths=[half_w], style=_card_style(colors.white, pad=8.0, radius=9.0))

    row5 = Table(
        [[prov_card, notes_card]],
        colWidths=[half_w, half_w],
        style=TableStyle(
            [
                ("LEFTPADDING", (0, 0), (0, 0), 0),
                ("RIGHTPADDING", (0, 0), (0, 0), gap / 2),
                ("LEFTPADDING", (1, 0), (1, 0), gap / 2),
                ("RIGHTPADDING", (1, 0), (1, 0), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        ),
    )
    story.append(row5)
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            _safe_text(
                "Generated deterministically offline by SpectraEarth · Provisional satellite reflectance indicators only - verify in the field before action."
            ),
            ParagraphStyle("Foot", parent=muted, fontSize=6.2, alignment=1),
        )
    )

    doc.build(story)
    return buf.getvalue()
