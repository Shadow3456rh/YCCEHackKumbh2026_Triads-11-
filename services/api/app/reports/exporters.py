"""Deterministic offline exporters (PDF via ReportLab, CSV, and JSON) for Phase 08."""

from __future__ import annotations

import csv
import io

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.schemas.reports import DistrictReportResponse

ATLAS_TEXT = colors.HexColor("#142033")
ATLAS_MUTED = colors.HexColor("#526174")
ATLAS_PRIMARY = colors.HexColor("#2457D6")
ATLAS_BORDER = colors.HexColor("#DCE3EB")
ATLAS_BG = colors.HexColor("#F1F4F8")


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


def render_report_pdf(report: DistrictReportResponse) -> bytes:
    """Render a deterministic offline PDF action brief using ReportLab."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title=f"SpectraEarth Agricultural Brief - {report.scope_name}",
        author="SpectraEarth Scientific Atlas",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "AtlasTitle",
        parent=styles["Heading1"],
        fontName="Helvetica-Bold",
        fontSize=16,
        textColor=ATLAS_TEXT,
        spaceAfter=4,
    )
    subtitle_style = ParagraphStyle(
        "AtlasSubtitle",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        textColor=ATLAS_MUTED,
        spaceAfter=10,
    )
    h2_style = ParagraphStyle(
        "AtlasSection",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=11,
        textColor=ATLAS_PRIMARY,
        spaceBefore=10,
        spaceAfter=4,
    )
    body_style = ParagraphStyle(
        "AtlasBody",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        leading=13,
        textColor=ATLAS_TEXT,
        spaceAfter=4,
    )
    mono_style = ParagraphStyle(
        "AtlasMono",
        parent=styles["Normal"],
        fontName="Courier",
        fontSize=8,
        leading=11,
        textColor=ATLAS_TEXT,
        spaceAfter=4,
    )

    ab = report.area_breakdown
    prov = report.provenance

    story: list[object] = [
        Paragraph("SpectraEarth — SDG-01 Agricultural Intelligence Brief", title_style),
        Paragraph(
            f"Report ID: {report.report_id} · Scope: {report.scope_name} ({report.scope_type}) · "
            f"Generated UTC: {report.generated_at.strftime('%Y-%m-%d %H:%M:%S')} UTC",
            subtitle_style,
        ),
        Paragraph(report.headline_summary, body_style),
        Spacer(1, 4),
    ]

    story.append(Paragraph("1. Area Accounting & Explicit Coverage Denominators", h2_style))
    area_rows = [
        ["Metric", "Value", "Denominator / Basis"],
        ["Requested Region Area", f"{ab.total_region_area_ha:,.2f} ha", ab.area_calculation_method],
        [
            "Observed Area in Scene",
            f"{ab.observed_area_ha:,.2f} ha",
            f"{ab.total_clipped_pixels:,} clipped px",
        ],
        [
            "Valid Observation Area",
            f"{ab.valid_observation_area_ha:,.2f} ha ({ab.usable_coverage_pct_of_observed:.1f}%)",
            f"{ab.valid_observation_pixels:,} / {ab.total_clipped_pixels:,} px",
        ],
        [
            "Analyzed Agricultural Area",
            f"{ab.analyzed_agricultural_area_ha:,.2f} ha "
            f"({ab.eligible_coverage_pct_of_observed:.1f}%)",
            f"{ab.eligible_pixels:,} / {ab.total_clipped_pixels:,} eligible px",
        ],
        [
            "Excluded / Unknown Area",
            f"{ab.excluded_or_unknown_area_ha:,.2f} ha",
            f"{ab.excluded_pixels:,} px (clouds, shadow, water, roof, bare soil)",
        ],
        [
            "Potential Stress Area (All Severities)",
            f"{ab.total_potential_stress_area_ha:,.2f} ha "
            f"({ab.potential_stress_pct_of_eligible:.1f}%)",
            f"Mild {ab.mild_stress_area_ha:,.2f} | Mod {ab.moderate_stress_area_ha:,.2f} "
            f"| Severe {ab.severe_stress_area_ha:,.2f} ha",
        ],
        [
            "Healthy Eligible Area",
            f"{ab.healthy_area_ha:,.2f} ha",
            f"Reconciliation check: {'PASS' if ab.reconciliation_ok else 'CHECK'}",
        ],
    ]
    story.append(Table(area_rows, colWidths=[58 * mm, 52 * mm, 68 * mm], style=_table_style()))

    if report.temporal_delta is not None:
        td = report.temporal_delta
        story.append(Paragraph("2. Multi-Date Same-Sensor Change Summary", h2_style))
        td_rows = [
            ["Field", "Value"],
            [
                "Baseline Acquisition",
                f"{td.baseline_scene_id} ({td.baseline_acquired_at.strftime('%Y-%m-%d')} UTC)",
            ],
            [
                "Target Acquisition",
                f"{td.target_scene_id} ({td.target_acquired_at.strftime('%Y-%m-%d')} UTC)",
            ],
            [
                "Common Valid Cropland Extent",
                f"{td.common_eligible_pixels:,} px across {td.days_between} day(s)",
            ],
            [
                "Mean Spectral Deltas",
                f"dNDVI={td.mean_delta_ndvi} | dNDRE={td.mean_delta_ndre} | "
                f"dNDMI={td.mean_delta_ndmi} | dSeverity={td.mean_delta_severity_0_100}",
            ],
        ]
        story.append(Table(td_rows, colWidths=[55 * mm, 123 * mm], style=_table_style()))

    story.append(Paragraph("3. Spatially Derived Priority Inspection Zones", h2_style))
    if report.priority_zones:
        zone_rows = [["Rank", "Centroid (WGS84)", "Area", "Mean / Max Sev", "Primary Indicators"]]
        for z in report.priority_zones:
            zone_rows.append(
                [
                    f"#{z.rank} ({z.severity_category})",
                    f"{z.centroid_lat:.4f}N, {z.centroid_lon:.4f}E",
                    f"{z.area_ha:.1f} ha ({z.pixel_count} px)",
                    f"{z.mean_severity_0_100:.1f} / {z.max_severity_0_100:.1f}",
                    Paragraph("; ".join(z.contributing_indicators), body_style),
                ]
            )
        story.append(
            Table(
                zone_rows,
                colWidths=[28 * mm, 38 * mm, 30 * mm, 26 * mm, 56 * mm],
                style=_table_style(),
            )
        )
    else:
        story.append(
            Paragraph(
                "No contiguous mild-to-severe agricultural stress clusters detected "
                "above reporting threshold.",
                body_style,
            )
        )

    story.append(Paragraph("4. Satellite Provenance & Confounder Accounting", h2_style))
    wl_span = f"{prov.wavelength_range_nm[0]}–{prov.wavelength_range_nm[1]} nm"
    prov_rows = [
        ["Parameter", "Value"],
        ["Scene ID", prov.scene_id],
        [
            "Sensor & Product",
            f"{prov.sensor.upper()} / {prov.product} v{prov.version} ({prov.acquisition_mode})",
        ],
        ["Acquisition Timestamp", prov.acquired_at.isoformat()],
        [
            "Grid & Wavelength Span",
            f"{prov.crs} @ {prov.analysis_resolution_m} m · {prov.band_count} bands ({wl_span})",
        ],
        [
            "Pipeline / Science Config",
            f"{prov.pipeline_version} / {prov.config_version} ({prov.generator_mode})",
        ],
        [
            "Naive Red-Band Comparator",
            f"{report.naive_baseline_flagged_pixels:,} pixels flagged without confounder filtering",
        ],
    ]
    story.append(Table(prov_rows, colWidths=[52 * mm, 126 * mm], style=_table_style()))

    story.append(Paragraph("5. Provisional Scouting Guidance & Scientific Caveats", h2_style))
    for g in report.field_verification_guidance:
        story.append(Paragraph(f"• {g}", body_style))
    for c in report.scientific_caveats:
        story.append(Paragraph(f"• CAVEAT: {c}", mono_style))

    doc.build(story)
    return buf.getvalue()
