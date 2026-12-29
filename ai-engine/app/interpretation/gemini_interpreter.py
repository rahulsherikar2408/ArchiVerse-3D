from __future__ import annotations

import json
import logging
import time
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
    hingeSide: Optional[str] = None  # "start" | "end" | None
    swingDirection: Optional[str] = None
    classificationCorrection: Optional[str] = None  # "door" | "window" | None
    printedWidth: Optional[str] = None


class GeminiMissingOpening(BaseModel):
    kind: str  # "door" | "window"
    orientation: str  # "horizontal" | "vertical"
    xNorm: float  # 0..1000 center X in image
    yNorm: float  # 0..1000 center Y in image
    widthNorm: Optional[float] = None  # 0..1000 span along wall
    isMainEntrance: Optional[bool] = None
    hingeSide: Optional[str] = None  # "start" | "end" | None
    swingDirection: Optional[str] = None


class GeminiMissingWall(BaseModel):
    startXNorm: float  # 0..1000
    startYNorm: float
    endXNorm: float
    endYNorm: float
    isExterior: bool = False


class GeminiSemanticResult(BaseModel):
    scaleLabel: Optional[str] = None
    overallWidthText: Optional[str] = None
    overallWidthMeters: Optional[float] = None
    overallLengthText: Optional[str] = None
    overallLengthMeters: Optional[float] = None
    roofTypeHint: Optional[str] = None
    wallHeightMetersText: Optional[str] = None
    wallHeightMeters: Optional[float] = None
    floorPlanCropBox: Optional[list[int]] = None  # [ymin, xmin, ymax, xmax] in 0..1000
    dimensionsConsistent: Optional[bool] = None
    rooms: list[GeminiRoomAnnotation] = Field(default_factory=list)
    dimensions: list[GeminiDimensionCallout] = Field(default_factory=list)
    openings: list[GeminiDoorWindowNote] = Field(default_factory=list)
    missingOpenings: list[GeminiMissingOpening] = Field(default_factory=list)
    missingWalls: list[GeminiMissingWall] = Field(default_factory=list)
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
            "You are a senior licensed architect and blueprint analyst. You are given TWO images:\n"
            "1) The clean original 2D residential floor plan.\n"
            "2) The same floor plan overlaid with OpenCV-detected room IDs (R1, R2...), door IDs (D1...), and window IDs (W1...).\n\n"
            f"CV geometry summary JSON:\n{json.dumps(cv_summary)}\n\n"
            "Apply sound architectural judgment to analyze the blueprint accurately:\n"
            "- Exclude sidebars, Legends, House Details tables, title blocks, compass roses, outer dimension banners, and screenshot borders using floorPlanCropBox ([ymin, xmin, ymax, xmax] normalized 0..1000) tightly hugging the OUTER face of the building's exterior walls.\n"
            "- Exterior walls MUST form a completely closed building envelope (never confuse a wide sliding window, porch opening, or main entrance with an open missing wall).\n"
            "- Distinguish WINDOWS (rectangular white breaks inside exterior walls drawn with 2-3 parallel glazing lines, mullions, protruding exterior sill frames, or light-blue glass fill — NEVER convert exterior windows into solid walls or doors) from DOORS (wall openings with a hinged leaf line + quarter-circle swing arc, or overlapping sliding panels). Bathrooms normally have smaller high privacy windows; kitchens have counter-height windows; living rooms and bedrooms have larger daylight windows.\n"
            "- Carefully inspect ALL 4 exterior sides of the house (North/top, South/bottom, West/left, East/right) and report ANY window or door on any side that OpenCV missed in missingOpenings, as well as ANY exterior/interior wall segment OpenCV missed in missingWalls.\n"
            "- For every CV door (D1, D2...), check if it is actually a window or main entrance, and report hingeSide ('start' = left/top end of wall gap, 'end' = right/bottom end) and swingDirection from the swing arc.\n"
            "- If OpenCV MISSED any real wall or opening shown on the blueprint (e.g. a corner doorway next to a perpendicular wall, or a window inside an exterior wall), report it in missingWalls / missingOpenings using normalized 0..1000 image coordinates.\n"
            "- Extract ONLY dimensions that are explicitly visible and readable on the blueprint. Do NOT invent or guess dimensions that are not printed.\n"
            "- Cross-check printed dimensions for internal consistency: verify that adjacent room spans sum reasonably to the overall width/length and match visual proportions of the drawing (e.g., if top shows 12'-0\" + 12'-0\" = 24'-0\" while bottom shows 16'-0\", or a small room label disagrees with its visual size, set dimensionsConsistent=false, explain the contradiction in notes, and use the most proportional outer span for overallWidthMeters/overallLengthMeters).\n"
            "- CRITICAL: In rooms[], roomId MUST be copied verbatim from CV geometry summary (e.g. 'room_1', 'room_2', 'room_3'). Never invent descriptive roomId strings like 'master_bed' or 'kitchen'.\n"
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
            '  "floorPlanCropBox": [ymin, xmin, ymax, xmax]|null,\n'
            '  "dimensionsConsistent": true|false|null,\n'
            '  "rooms": [{"roomId":"room_1","name":"Living Room","type":"living_room","printedDimensionText":"5.0m x 4.2m"|null,"widthValue":5.0|null,"lengthValue":4.2|null,"dimensionUnit":"m"|"ft"|null}],\n'
            '  "dimensions": [{"orientation":"horizontal"|"vertical","scope":"overall"|"room"|"wall","verbatimText":"12.0 m","value":12.0,"unit":"m"}],\n'
            '  "openings": [{"elementId":"door_1","isMainEntrance":true|false|null,"hingeSide":"start"|"end"|null,"swingDirection":"left_in"|"right_in"|"left_out"|"right_out"|"double"|"sliding"|null,"classificationCorrection":"door"|"window"|null,"printedWidth":string|null}],\n'
            '  "missingOpenings": [{"kind":"door"|"window","orientation":"horizontal"|"vertical","xNorm":500,"yNorm":300,"widthNorm":75,"isMainEntrance":false,"hingeSide":"start","swingDirection":"left_in"}],\n'
            '  "missingWalls": [{"startXNorm":200,"startYNorm":150,"endXNorm":800,"endYNorm":150,"isExterior":true}],\n'
            '  "notes": [string]\n'
            "}\n"
            "Convert feet/inches or millimeters/centimeters to meters ONLY for overallWidthMeters/overallLengthMeters/wallHeightMeters "
            "while keeping the exact verbatim printed text."
        )

        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=25_000),
        )
        parts: list[Any] = [
            prompt,
            types.Part.from_bytes(data=orig_buf.tobytes(), mime_type="image/png"),
        ]
        if overlay_bytes:
            parts.append(types.Part.from_bytes(data=overlay_bytes, mime_type="image/png"))

        response = None
        last_exc: Optional[Exception] = None
        for attempt in range(3):
            try:
                response = client.models.generate_content(
                    model=settings.gemini_model,
                    contents=parts,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        temperature=0.1,
                        max_output_tokens=8192,
                    ),
                )
                break
            except Exception as api_exc:
                last_exc = api_exc
                msg = str(api_exc).upper()
                if attempt < 2 and ("503" in msg or "UNAVAILABLE" in msg or "429" in msg or "TIMEOUT" in msg):
                    time.sleep(1.5 * (attempt + 1))
                    continue
                raise
        if response is None and last_exc is not None:
            raise last_exc
        raw_text = (response.text or "").strip()
        if raw_text.startswith("```"):
            raw_text = raw_text.strip("`").removeprefix("json").strip()
        try:
            parsed = json.loads(raw_text)
        except json.JSONDecodeError:
            first_b = raw_text.find("{")
            last_b = raw_text.rfind("}")
            if first_b != -1 and last_b > first_b:
                parsed = json.loads(raw_text[first_b : last_b + 1])
            else:
                raise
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
