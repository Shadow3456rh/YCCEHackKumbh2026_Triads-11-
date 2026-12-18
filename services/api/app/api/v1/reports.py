"""District and AOI agricultural impact report generation and export endpoints."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request, Response

from app.providers.base import ProviderError
from app.reports.exporters import (
    render_report_csv,
    render_report_json,
    render_report_pdf,
)
from app.schemas.reports import (
    DistrictReportResponse,
    ExportFormat,
    ReportRequest,
)

router = APIRouter(prefix="/reports", tags=["reports"])


def _http_status_for_error(code: str) -> int:
    if code == "SCENE_NOT_FOUND":
        return 404
    if code == "SCENE_NOT_PREPARED":
        return 409
    if code == "LOCAL_ARTIFACT_MISSING":
        return 503
    return 422


@router.post("/generate", response_model=DistrictReportResponse)
def generate_report(
    payload: ReportRequest,
    request: Request,
) -> DistrictReportResponse:
    """Aggregate real area breakdown, temporal deltas, and priority zones for a scene/AOI."""
    report_service = request.app.state.report_service
    try:
        return report_service.generate_report(payload)
    except ProviderError as exc:
        raise HTTPException(
            status_code=_http_status_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc


@router.post(
    "/export",
    responses={
        200: {
            "content": {
                "application/pdf": {},
                "text/csv": {},
                "application/json": {},
            }
        }
    },
)
def export_report(
    payload: ReportRequest,
    request: Request,
    format: Annotated[ExportFormat, Query()] = "pdf",
) -> Response:
    """Generate and export a deterministic PDF, CSV, or JSON agricultural brief."""
    report_service = request.app.state.report_service
    try:
        report = report_service.generate_report(payload)
    except ProviderError as exc:
        raise HTTPException(
            status_code=_http_status_for_error(exc.error_code),
            detail={"error_code": exc.error_code, "message": exc.message},
        ) from exc

    safe_date = report.provenance.acquired_at.strftime("%Y%m%d")
    safe_scope = "".join(
        ch if (ch.isalnum() or ch in "-_") else "_" for ch in report.scope_name
    ).strip("_") or "aoi"
    base_name = f"spectraearth-{safe_scope}-{safe_date}-{report.report_id}"

    if format == "pdf":
        pdf_bytes = render_report_pdf(report)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{base_name}.pdf"',
            },
        )
    if format == "csv":
        csv_text = render_report_csv(report)
        return Response(
            content=csv_text,
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="{base_name}.csv"',
            },
        )

    json_text = render_report_json(report)
    return Response(
        content=json_text,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{base_name}.json"',
        },
    )
