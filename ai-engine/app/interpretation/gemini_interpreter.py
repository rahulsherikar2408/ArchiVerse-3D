from __future__ import annotations

import json
import logging
from typing import Any, Optional

import cv2
from pydantic import BaseModel, Field

from app.config import settings
from app.detection.cv_detector import CVDetectionResult
from app.preprocessing.preprocessor import PreprocessedBlueprint

logger = logging.getLogger(__name__)


class GeminiRoomAnnotation(BaseModel):
    roomId: str
    name: str
    type: str = "other"
    printedDimensionText: Optional[str] = None
    widthValue: Optional[float] = None
    lengthValue: Optional[float] = None
    dimensionUnit: Optional[str] = None  # "m" or "ft"


class GeminiDimensionCallout(BaseModel):
    orientation: str  # "horizontal" | "vertical"
    scope: str  # "overall" | "room" | "wall"
    verbatimText: str
    value: float
    unit: str  # "m" | "ft" | "mm" | "cm" | "in"


class GeminiDoorWindowNote(BaseModel):
    elementId: str
    isMainEntrance: Optional[bool] = None
    swingDirection: Optional[str] = None
    classificationCorrection: Optional[str] = None  # "door" | "window" | None
    printedWidth: Optional[str] = None


class GeminiSemanticResult(BaseModel):
    scaleLabel: Optional[str] = None
    overallWidthText: Optional[str] = None
    overallWidthMeters: Optional[float] = None
    overallLengthText: Optional[str] = None
    overallLengthMeters: Optional[float] = None
    roofTypeHint: Optional[str] = None
    wallHeightMetersText: Optional[str] = None
    wallHeightMeters: Optional[float] = None
    rooms: list[GeminiRoomAnnotation] = Field(default_factory=list)
    dimensions: list[GeminiDimensionCallout] = Field(default_factory=list)
    openings: list[GeminiDoorWindowNote] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


def _render_cv_reference_overlay(bp: PreprocessedBlueprint, cv_res: CVDetectionResult) -> bytes:
    """Create a labeled overlay PNG so Gemini can map printed labels directly to our CV element IDs."""
    canvas = bp.color_bgr.copy()
    for wl in cv_res.walls:
        color = (255, 130, 30) if wl.is_exterior else (160, 160, 80)
        cv2.line(canvas, (int(wl.x1), int(wl.y1)), (int(wl.x2), int(wl.y2)), color, 2)

    for r in cv_res.rooms:
        cx, cy = int(r.centroid_px[0]), int(r.centroid_px[1])
        cv2.circle(canvas, (cx, cy), 12, (20, 180, 90), -1)
        cv2.putText(canvas, r.id.replace("room_", "R"), (cx - 10, cy + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2)

    for d in cv_res.doors:
        cv2.circle(canvas, (int(d.cx), int(d.cy)), 8, (0, 140, 255), -1)
        cv2.putText(canvas, d.id.replace("door_", "D"), (int(d.cx) + 6, int(d.cy) - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 90, 200), 1)

    for wn in cv_res.windows:
        cv2.circle(canvas, (int(wn.cx), int(wn.cy)), 8, (235, 190, 0), -1)
        cv2.putText(canvas, wn.id.replace("win_", "W"), (int(wn.cx) + 6, int(wn.cy) - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (180, 130, 0), 1)

    ok, buf = cv2.imencode(".png", canvas)
    return buf.tobytes() if ok else b""


def interpret_with_gemini(
    bp: PreprocessedBlueprint,
    cv_res: CVDetectionResult,
) -> tuple[Optional[GeminiSemanticResult], bool, Optional[str], list[str]]:
    """
    Call Google Gemini Vision API to semantically label rooms, extract explicitly printed dimensions,
    identify main entrance & scale bars. NEVER fabricates numbers when key is missing or call fails.

    Returns (semantic_result, gemini_used, model_name, warnings).
    """
    api_key = (settings.gemini_api_key or "").strip()
    if not api_key or api_key.startswith("your_gemini"):
        return (
            None,
            False,
            None,
            [
                "Gemini Vision API key is not configured (GEMINI_API_KEY). "
                "Pipeline ran in deterministic OpenCV-only mode; printed room labels and OCR dimensions "
                "were not extracted and dimensions are marked as estimated."
            ],
        )

    try:
        from google import genai
        from google.genai import types
    except Exception as exc:
        return (
            None,
            False,
            None,
            [f"google-genai SDK unavailable ({exc}). Falling back to OpenCV-only mode."],
        )

    try:
        ok_orig, orig_buf = cv2.imencode(".png", bp.color_bgr)
        if not ok_orig:
            return None, False, None, ["Failed to encode blueprint PNG for Gemini Vision."]
        overlay_bytes = _render_cv_reference_overlay(bp, cv_res)

        cv_summary = {
            "imageWidthPx": bp.metrics.processedWidth,
            "imageHeightPx": bp.metrics.processedHeight,
            "buildingBboxPx": list(cv_res.building_bbox_px),
            "rooms": [
                {
                    "id": r.id,
                    "labelShort": r.id.replace("room_", "R"),
                    "centroidPx": [round(r.centroid_px[0], 1), round(r.centroid_px[1], 1)],
                    "bboxPx": list(r.bbox_px),
                }
                for r in cv_res.rooms
            ],
            "doors": [{"id": d.id, "labelShort": d.id.replace("door_", "D"), "posPx": [round(d.cx, 1), round(d.cy, 1)]} for d in cv_res.doors],
            "windows": [{"id": w.id, "labelShort": w.id.replace("win_", "W"), "posPx": [round(w.cx, 1), round(w.cy, 1)]} for w in cv_res.windows],
        }

        prompt = (
            "You are a senior architectural blueprint analyst. You are given TWO images:\n"
            "1) The clean original 2D residential floor plan.\n"
            "2) The same floor plan overlaid with OpenCV-detected room IDs (R1, R2...), door IDs (D1...), and window IDs (W1...).\n\n"
            f"CV geometry summary JSON:\n{json.dumps(cv_summary)}\n\n"
            "Extract ONLY information that is explicitly visible and readable on the blueprint. "
            "Do NOT invent or guess dimensions that are not printed. If a dimension or scale is not clearly printed, return null.\n"
            "Allowed room types: living_room, bedroom, master_bedroom, kitchen, dining_room, bathroom, "
            "corridor, entrance, study, balcony, utility, storage, garage, stairwell, other.\n"
            "Return strict JSON matching this structure:\n"
            "{\n"
            '  "scaleLabel": string|null,\n'
            '  "overallWidthText": string|null,\n'
            '  "overallWidthMeters": number|null,\n'
            '  "overallLengthText": string|null,\n'
            '  "overallLengthMeters": number|null,\n'
            '  "roofTypeHint": "flat"|"gable"|"hip"|null,\n'
            '  "wallHeightMetersText": string|null,\n'
            '  "wallHeightMeters": number|null,\n'
            '  "rooms": [{"roomId":"room_1","name":"Living Room","type":"living_room","printedDimensionText":"5.0m x 4.2m"|null,"widthValue":5.0|null,"lengthValue":4.2|null,"dimensionUnit":"m"|"ft"|null}],\n'
            '  "dimensions": [{"orientation":"horizontal"|"vertical","scope":"overall"|"room"|"wall","verbatimText":"12.0 m","value":12.0,"unit":"m"}],\n'
            '  "openings": [{"elementId":"door_1","isMainEntrance":true|false|null,"swingDirection":"left_in"|"right_in"|"left_out"|"right_out"|"double"|"sliding"|null,"classificationCorrection":"door"|"window"|null,"printedWidth":string|null}],\n'
            '  "notes": [string]\n'
            "}\n"
            "Convert feet/inches or millimeters/centimeters to meters ONLY for overallWidthMeters/overallLengthMeters/wallHeightMeters "
            "while keeping the exact verbatim printed text."
        )

        client = genai.Client(api_key=api_key)
        parts: list[Any] = [
            prompt,
            types.Part.from_bytes(data=orig_buf.tobytes(), mime_type="image/png"),
        ]
        if overlay_bytes:
            parts.append(types.Part.from_bytes(data=overlay_bytes, mime_type="image/png"))

        response = client.models.generate_content(
            model=settings.gemini_model,
            contents=parts,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.1,
            ),
        )
        raw_text = (response.text or "").strip()
        if raw_text.startswith("```"):
            raw_text = raw_text.strip("`").removeprefix("json").strip()
        parsed = json.loads(raw_text)
        result = GeminiSemanticResult.model_validate(parsed)
        return result, True, settings.gemini_model, []
    except Exception as exc:
        logger.warning("Gemini Vision analysis failed: %s", exc)
        return (
            None,
            False,
            settings.gemini_model,
            [
                f"Gemini Vision request failed ({type(exc).__name__}: {exc}). "
                "Continuing with OpenCV-only geometry; semantic room labels and OCR dimensions require a valid GEMINI_API_KEY."
            ],
        )
