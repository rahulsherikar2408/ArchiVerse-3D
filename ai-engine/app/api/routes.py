from __future__ import annotations

import base64
import time
from typing import Optional

import cv2
from fastapi import APIRouter, File, Form, Header, HTTPException, UploadFile

from app.config import settings
from app.detection.cv_detector import run_cv_detection
from app.interpretation.gemini_interpreter import interpret_with_gemini
from app.preprocessing.preprocessor import preprocess_blueprint
from app.preview.preview_renderer import render_annotated_overlay_b64, render_structural_preview_png
from app.reconstruction.builder import build_structural_reconstruction
from app.schemas.structural import AnalyzeResponse, StageLog, StructuralReconstruction, WarningItem
from app.validation.validator import validate_reconstruction

router = APIRouter(prefix="/api/v1", tags=["reconstruction"])


def _verify_internal_token(x_internal_token: Optional[str]) -> None:
    expected = (settings.ai_engine_internal_token or "").strip()
    if expected and expected != "change_me_local_internal_token":
        if x_internal_token != expected:
            raise HTTPException(status_code=401, detail="Invalid internal service token.")


@router.post("/preprocess")
async def preprocess_endpoint(
    file: UploadFile = File(...),
    page_index: int = Form(0),
    x_internal_token: Optional[str] = Header(default=None),
):
    _verify_internal_token(x_internal_token)
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty blueprint file.")
    try:
        bp = preprocess_blueprint(data, file.filename or "blueprint.png", page_index=page_index)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Blueprint preprocessing failed: {exc}")

    ok, buf = cv2.imencode(".png", bp.wall_enhanced)
    enhanced_b64 = base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""
    return {
        "success": True,
        "format": bp.source_format,
        "metrics": bp.metrics.model_dump(),
        "wallEnhancedPreviewBase64": enhanced_b64,
    }


@router.post("/reconstruct", response_model=AnalyzeResponse)
async def reconstruct_endpoint(
    file: UploadFile = File(...),
    project_name: str = Form("Untitled House"),
    page_index: int = Form(0),
    reference_width_meters: Optional[float] = Form(None),
    skip_gemini: bool = Form(False),
    x_internal_token: Optional[str] = Header(default=None),
):
    _verify_internal_token(x_internal_token)
    t_total = time.perf_counter()
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded blueprint file is empty.")

    stage_logs: list[StageLog] = []
    initial_warnings: list[WarningItem] = []

    # Stage 1: Preprocessing
    t0 = time.perf_counter()
    try:
        bp = preprocess_blueprint(data, file.filename or "blueprint.png", page_index=page_index)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to decode or preprocess blueprint: {exc}")
    stage_logs.append(
        StageLog(
            stage="preprocessing",
            message=(
                f"Preprocessed {bp.source_format.upper()} ({bp.metrics.originalWidth}x{bp.metrics.originalHeight} -> "
                f"{bp.metrics.processedWidth}x{bp.metrics.processedHeight}px, deskew {bp.metrics.deskewAngleDeg:+.2f}°)"
            ),
            durationMs=round((time.perf_counter() - t0) * 1000.0, 1),
        )
    )

    # Stage 2: Deterministic OpenCV Detection
    t1 = time.perf_counter()
    cv_res = run_cv_detection(bp)
    stage_logs.append(
        StageLog(
            stage="detecting_walls",
            message=(
                f"Detected {len(cv_res.walls)} wall segments "
                f"({sum(1 for w in cv_res.walls if w.is_exterior)} exterior, "
                f"{sum(1 for w in cv_res.walls if not w.is_exterior)} interior)"
            ),
            durationMs=round((time.perf_counter() - t1) * 1000.0, 1),
        )
    )
    stage_logs.append(
        StageLog(
            stage="identifying_rooms",
            message=f"Segmented {len(cv_res.rooms)} enclosed interior room polygon(s).",
        )
    )
    stage_logs.append(
        StageLog(
            stage="detecting_openings",
            message=f"Identified {len(cv_res.doors)} door(s), {len(cv_res.windows)} window(s), and {len(cv_res.staircases)} staircase(s).",
        )
    )

    # Stage 3: Semantic Interpretation & OCR Dimensions (Gemini Vision)
    t2 = time.perf_counter()
    if skip_gemini:
        gemini_res, gemini_used, gemini_model, gemini_warns = (
            None,
            False,
            None,
            ["Gemini semantic analysis skipped by request (OpenCV-only mode)."],
        )
    else:
        gemini_res, gemini_used, gemini_model, gemini_warns = interpret_with_gemini(bp, cv_res)

    for gw in gemini_warns:
        initial_warnings.append(
            WarningItem(
                code="GEMINI_UNAVAILABLE" if not gemini_used else "GEMINI_NOTE",
                severity="info" if "not configured" in gw.lower() or "skipped" in gw.lower() else "warning",
                message=gw,
            )
        )
    stage_logs.append(
        StageLog(
            stage="extracting_dimensions",
            message=(
                f"Gemini Vision ({gemini_model}) extracted semantic labels & annotations."
                if gemini_used
                else "Gemini Vision unavailable — continuing with deterministic CV measurements only."
            ),
            durationMs=round((time.perf_counter() - t2) * 1000.0, 1),
            level="info" if gemini_used else "warning",
        )
    )

    # Stage 4: Structural JSON Assembly
    t3 = time.perf_counter()
    total_ms = (time.perf_counter() - t_total) * 1000.0
    structural = build_structural_reconstruction(
        project_name=project_name,
        source_filename=file.filename or "blueprint",
        bp=bp,
        cv_res=cv_res,
        gemini=gemini_res,
        gemini_used=gemini_used,
        gemini_model=gemini_model,
        initial_warnings=initial_warnings,
        processing_time_ms=total_ms,
        reference_width_meters=reference_width_meters,
    )

    # Stage 5: Geometry & Consistency Validation
    validation_warnings = validate_reconstruction(structural)
    merged_warnings = structural.warnings + validation_warnings
    structural.warnings = merged_warnings
    stage_logs.append(
        StageLog(
            stage="generating_structure",
            message=(
                f"Built structural schema v{structural.schemaVersion}: "
                f"{structural.bounds.width:.1f}m × {structural.bounds.length:.1f}m "
                f"({len(structural.warnings)} warning(s), scale={structural.scale.source})."
            ),
            durationMs=round((time.perf_counter() - t3) * 1000.0, 1),
        )
    )

    # Render architectural 2D preview thumbnail
    preview_b64 = render_structural_preview_png(structural)
    overlay_b64 = render_annotated_overlay_b64(bp.color_bgr, structural)

    return AnalyzeResponse(
        success=True,
        structuralJSON=structural,
        measuredDimensions=structural.measuredDimensions,
        estimatedDimensions=structural.estimatedDimensions,
        validationWarnings=merged_warnings,
        preprocessMetrics=bp.metrics,
        stageLogs=stage_logs,
        previewPngBase64=preview_b64,
        annotatedOverlayBase64=overlay_b64,
    )


@router.post("/validate")
async def validate_endpoint(
    payload: StructuralReconstruction,
    x_internal_token: Optional[str] = Header(default=None),
):
    _verify_internal_token(x_internal_token)
    warnings = validate_reconstruction(payload)
    has_errors = any(w.severity == "error" for w in warnings)
    return {
        "valid": not has_errors,
        "errorCount": sum(1 for w in warnings if w.severity == "error"),
        "warningCount": sum(1 for w in warnings if w.severity == "warning"),
        "warnings": [w.model_dump() for w in warnings],
    }
