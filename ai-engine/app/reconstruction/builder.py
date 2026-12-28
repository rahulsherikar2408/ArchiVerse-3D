from __future__ import annotations

import math
import statistics
from typing import Any, Optional

from app.config import settings
from app.detection.cv_detector import CVDetectionResult
from app.interpretation.gemini_interpreter import GeminiSemanticResult
from app.preprocessing.preprocessor import PreprocessedBlueprint
from app.schemas.structural import (
    Bounds,
    DimensionSource,
    Door,
    Floor,
    FloorMaterial,
    Opening,
    Point2D,
    ReconstructionMetadata,
    Roof,
    Room,
    RoomType,
    ScaleInfo,
    Staircase,
    StructuralReconstruction,
    Wall,
    WarningItem,
    Window,
)

VALID_ROOM_TYPES = {
    "living_room",
    "bedroom",
    "master_bedroom",
    "kitchen",
    "dining_room",
    "bathroom",
    "corridor",
    "entrance",
    "study",
    "balcony",
    "utility",
    "storage",
    "garage",
    "stairwell",
    "other",
}

DEFAULT_ROOM_FLOOR: dict[str, FloorMaterial] = {
    "living_room": "wood",
    "bedroom": "wood",
    "master_bedroom": "wood",
    "study": "wood",
    "dining_room": "wood",
    "kitchen": "tile",
    "bathroom": "tile",
    "utility": "tile",
    "balcony": "tile",
    "corridor": "marble",
    "entrance": "marble",
    "stairwell": "marble",
    "storage": "concrete",
    "garage": "concrete",
    "other": "wood",
}

DEFAULT_ROOM_WALL_COLOR: dict[str, str] = {
    "living_room": "#ebe6dd",
    "bedroom": "#e7e4de",
    "master_bedroom": "#e4e0da",
    "kitchen": "#ecebe7",
    "bathroom": "#dde5e8",
    "dining_room": "#ebe4da",
    "corridor": "#e6e3dc",
    "entrance": "#e8e3da",
    "study": "#e1e3de",
    "garage": "#cfd3d6",
}


def _to_meters(val: float, unit: Optional[str]) -> float:
    u = (unit or "m").strip().lower()
    if u in ("ft", "feet", "foot", "'"):
        return val * 0.3048
    if u in ("mm",):
        return val / 1000.0
    if u in ("cm",):
        return val / 100.0
    if u in ("in", "inch", "inches", '"'):
        return val * 0.0254
    return val


def _polygon_area(pts: list[Point2D]) -> float:
    n = len(pts)
    if n < 3:
        return 0.0
    s = 0.0
    for i in range(n):
        j = (i + 1) % n
        s += pts[i].x * pts[j].z - pts[j].x * pts[i].z
    return abs(s) * 0.5


def _resolve_scale(
    cv_res: CVDetectionResult,
    gemini: Optional[GeminiSemanticResult],
    reference_width_meters: Optional[float] = None,
) -> tuple[ScaleInfo, dict[str, Any], dict[str, Any], list[WarningItem]]:
    """
    Resolve blueprint scale using strict priority:
    1. Explicit dimensions printed on blueprint (via Gemini OCR cross-checked with OpenCV spans)
    2. Recognized scale bar / ratio label
    3. Explicit user-provided reference width OR median door opening reference
    4. Estimated fallback (explicitly flagged unverified)
    """
    warnings: list[WarningItem] = []
    measured: dict[str, Any] = {}
    estimated: dict[str, Any] = {}

    _, _, bw_px, bh_px = cv_res.building_bbox_px
    bw_px = max(100, bw_px)
    bh_px = max(100, bh_px)

    # Priority 1: User explicitly supplied calibrated building width
    if reference_width_meters and 2.5 <= reference_width_meters <= 80.0:
        ppm = bw_px / reference_width_meters
        measured["overallWidthMeters"] = round(reference_width_meters, 3)
        measured["overallWidthSource"] = "user_reference_width"
        return (
            ScaleInfo(
                pixelsPerMeter=round(ppm, 4),
                source="reference_ratio",
                label=f"User reference width: {reference_width_meters:.2f} m",
                confidence=0.88,
                verified=True,
                notes="Scale calibrated using user-supplied overall building width.",
            ),
            measured,
            estimated,
            warnings,
        )

    # Priority 1b: Explicit printed overall/room dimensions extracted by Gemini Vision
    ratios: list[float] = []
    labels: list[str] = []
    if gemini:
        if gemini.overallWidthMeters and 2.5 <= gemini.overallWidthMeters <= 120.0:
            ratios.append(bw_px / gemini.overallWidthMeters)
            measured["overallWidthMeters"] = round(gemini.overallWidthMeters, 3)
            measured["overallWidthText"] = gemini.overallWidthText
            labels.append(gemini.overallWidthText or f"{gemini.overallWidthMeters:.2f}m")
        if gemini.overallLengthMeters and 2.5 <= gemini.overallLengthMeters <= 120.0:
            ratios.append(bh_px / gemini.overallLengthMeters)
            measured["overallLengthMeters"] = round(gemini.overallLengthMeters, 3)
            measured["overallLengthText"] = gemini.overallLengthText
            labels.append(gemini.overallLengthText or f"{gemini.overallLengthMeters:.2f}m")

        # Cross-check with printed room dimensions
        room_map = {r.id: r for r in cv_res.rooms}
        for ra in gemini.rooms:
            rr = room_map.get(ra.roomId)
            if not rr:
                continue
            if ra.widthValue and ra.widthValue > 0.6:
                wm = _to_meters(ra.widthValue, ra.dimensionUnit)
                if 0.8 <= wm <= 30.0:
                    ratios.append(rr.bbox_px[2] / wm)
            if ra.lengthValue and ra.lengthValue > 0.6:
                lm = _to_meters(ra.lengthValue, ra.dimensionUnit)
                if 0.8 <= lm <= 30.0:
                    ratios.append(rr.bbox_px[3] / lm)

        if ratios:
            med_ppm = float(statistics.median(ratios))
            spread = (max(ratios) - min(ratios)) / max(med_ppm, 1e-6) if len(ratios) > 1 else 0.0
            conf = 0.92 if spread < 0.12 else (0.78 if spread < 0.25 else 0.62)
            if spread >= 0.25:
                warnings.append(
                    WarningItem(
                        code="SCALE_VARIANCE",
                        severity="warning",
                        message=(
                            f"Printed dimensions showed {spread*100:.0f}% variance against detected wall spans. "
                            "Median scale was selected — verify room dimensions manually."
                        ),
                        suggestion="Supply a known overall building width when uploading to refine accuracy.",
                    )
                )
            return (
                ScaleInfo(
                    pixelsPerMeter=round(med_ppm, 4),
                    source="explicit_annotation",
                    label=gemini.scaleLabel or (", ".join(labels[:2]) if labels else "Printed annotations"),
                    confidence=round(conf, 2),
                    verified=spread < 0.25,
                    notes=f"Derived from {len(ratios)} explicit blueprint dimension(s).",
                ),
                measured,
                estimated,
                warnings,
            )

        # Priority 2: Scale indicator text detected (cannot yield exact ppm without sheet DPI calibration)
        if gemini.scaleLabel:
            warnings.append(
                WarningItem(
                    code="SCALE_INDICATOR_ONLY",
                    severity="warning",
                    message=(
                        f"Scale label '{gemini.scaleLabel}' was detected, but physical print sheet size "
                        "cannot be guaranteed from a raster image alone. Dimensions are marked as estimated."
                    ),
                    suggestion="Upload a vector PDF with explicit dimension labels or provide building width.",
                )
            )
            # Fall through to door reference / estimated with scale label recorded
            scale_label_found = gemini.scaleLabel
        else:
            scale_label_found = None
    else:
        scale_label_found = None

    # Priority 3: Median interior door width heuristic (~0.90m standard door) -> reference_ratio (UNVERIFIED)
    door_widths_px = [d.width_px for d in cv_res.doors if 20.0 <= d.width_px <= bw_px * 0.22]
    if len(door_widths_px) >= 2:
        med_door_px = float(statistics.median(door_widths_px))
        ppm = med_door_px / settings.default_door_width_meters
        est_w = bw_px / ppm
        est_l = bh_px / ppm
        # Sanity guard: keep typical residential house footprint within [5m, 32m]
        if 5.0 <= max(est_w, est_l) <= 32.0:
            estimated["overallWidthMeters"] = round(est_w, 2)
            estimated["overallLengthMeters"] = round(est_l, 2)
            estimated["calibrationNote"] = (
                f"Estimated assuming standard {settings.default_door_width_meters:.2f}m median door opening "
                f"({med_door_px:.1f}px)."
            )
            warnings.append(
                WarningItem(
                    code="ESTIMATED_FROM_DOORS",
                    severity="warning",
                    message=(
                        "No explicit dimensions were extracted from the blueprint. Scale was estimated using "
                        f"median detected door width (~{settings.default_door_width_meters:.2f}m). "
                        "Do not rely on these figures for construction."
                    ),
                    suggestion="Provide a blueprint with printed dimensions or calibrate overall width.",
                )
            )
            return (
                ScaleInfo(
                    pixelsPerMeter=round(ppm, 4),
                    source="reference_ratio",
                    label=scale_label_found or f"Door reference (~{settings.default_door_width_meters:.2f}m)",
                    confidence=0.52,
                    verified=False,
                    notes="Estimated from median detected door gap width; not verified against printed annotations.",
                ),
                measured,
                estimated,
                warnings,
            )

    # Priority 4: Default residential span heuristic (12.0m longest side)
    longest_px = float(max(bw_px, bh_px))
    target_m = 12.0
    ppm = longest_px / target_m
    estimated["overallWidthMeters"] = round(bw_px / ppm, 2)
    estimated["overallLengthMeters"] = round(bh_px / ppm, 2)
    estimated["calibrationNote"] = "No readable dimensions or reliable door reference found; normalized to ~12.0m span."
    warnings.append(
        WarningItem(
            code="MISSING_DIMENSIONS",
            severity="warning",
            message=(
                "Blueprint did not yield verifiable real-world dimensions. "
                "The longest building edge was normalized to an estimated 12.0 m. All dimensions are estimated."
            ),
            suggestion="Upload a higher-resolution dimensioned blueprint or configure GEMINI_API_KEY for OCR.",
        )
    )
    return (
        ScaleInfo(
            pixelsPerMeter=round(ppm, 4),
            source="estimated",
            label=scale_label_found or "Unverified estimate (~12.0m max span)",
            confidence=0.35,
            verified=False,
            notes="Fallback normalization applied because explicit blueprint measurements were unavailable.",
        ),
        measured,
        estimated,
        warnings,
    )


def build_structural_reconstruction(
    project_name: str,
    source_filename: str,
    bp: PreprocessedBlueprint,
    cv_res: CVDetectionResult,
    gemini: Optional[GeminiSemanticResult],
    gemini_used: bool,
    gemini_model: Optional[str],
    initial_warnings: list[WarningItem],
    processing_time_ms: float,
    reference_width_meters: Optional[float] = None,
) -> StructuralReconstruction:
    scale_info, measured, estimated, scale_warnings = _resolve_scale(cv_res, gemini, reference_width_meters)
    warnings: list[WarningItem] = list(initial_warnings) + list(scale_warnings)

    ppm = scale_info.pixelsPerMeter
    bx, by, bw_px, bh_px = cv_res.building_bbox_px
    center_px_x = bx + bw_px * 0.5
    center_px_y = by + bh_px * 0.5

    def px_to_world(px: float, py: float) -> Point2D:
        return Point2D(
            x=round((px - center_px_x) / ppm, 4),
            z=round((py - center_px_y) / ppm, 4),
        )

    wall_height = settings.default_wall_height_meters
    wall_height_src: DimensionSource = "estimated"
    if gemini and gemini.wallHeightMeters and 2.1 <= gemini.wallHeightMeters <= 6.0:
        wall_height = float(gemini.wallHeightMeters)
        wall_height_src = "explicit_annotation"
        measured["wallHeightMeters"] = round(wall_height, 3)
    else:
        estimated["wallHeightMeters"] = round(wall_height, 2)

    floor_id = "floor_0"
    house_width = round(bw_px / ppm, 3)
    house_length = round(bh_px / ppm, 3)

    if scale_info.source == "explicit_annotation" and "overallWidthMeters" not in measured:
        measured["overallWidthMeters"] = house_width
        measured["overallLengthMeters"] = house_length
    elif scale_info.source != "explicit_annotation":
        estimated["overallWidthMeters"] = house_width
        estimated["overallLengthMeters"] = house_length

    # Compute measured vs estimated wall thicknesses (clamped to realistic residential bounds)
    ext_t_m = max(0.16, min(0.45, cv_res.exterior_wall_thickness_px / ppm))
    int_t_m = max(0.09, min(0.24, cv_res.interior_wall_thickness_px / ppm))
    if ext_t_m < int_t_m:
        ext_t_m = settings.default_exterior_wall_thickness
        int_t_m = settings.default_interior_wall_thickness
    estimated["exteriorWallThicknessMeters"] = round(ext_t_m, 3)
    estimated["interiorWallThicknessMeters"] = round(int_t_m, 3)

    # Build floor polygon from bounding box
    floor_poly = [
        Point2D(x=-house_width * 0.5, z=-house_length * 0.5),
        Point2D(x=house_width * 0.5, z=-house_length * 0.5),
        Point2D(x=house_width * 0.5, z=house_length * 0.5),
        Point2D(x=-house_width * 0.5, z=house_length * 0.5),
    ]
    floor = Floor(
        id=floor_id,
        level=0,
        name="Ground Floor",
        elevation=0.0,
        slabThickness=settings.default_slab_thickness_meters,
        wallHeight=wall_height,
        hasCeiling=True,
        polygon=floor_poly,
    )

    # Build Walls
    walls: list[Wall] = []
    wall_map: dict[str, Wall] = {}
    wall_lengths: dict[str, float] = {}
    for rw in cv_res.walls:
        s_pt = px_to_world(rw.x1, rw.y1)
        e_pt = px_to_world(rw.x2, rw.y2)
        seg_len = math.hypot(e_pt.x - s_pt.x, e_pt.z - s_pt.z)
        if seg_len < 0.2:
            continue
        t_m = ext_t_m if rw.is_exterior else int_t_m
        # Slight per-wall adjustment if measured clearly
        if rw.thickness_px > 0:
            raw_t = rw.thickness_px / ppm
            if rw.is_exterior and 0.14 <= raw_t <= 0.45:
                t_m = round(raw_t, 3)
            elif not rw.is_exterior and 0.08 <= raw_t <= 0.24:
                t_m = round(raw_t, 3)
        w_obj = Wall(
            id=rw.id,
            floorId=floor_id,
            start=s_pt,
            end=e_pt,
            thickness=round(t_m, 3),
            height=round(wall_height, 3),
            elevation=0.0,
            isExterior=rw.is_exterior,
            material="painted_plaster",
            confidence=rw.confidence,
            openingIds=[],
        )
        walls.append(w_obj)
        wall_map[w_obj.id] = w_obj
        wall_lengths[w_obj.id] = seg_len

    # Reconcile Gemini opening classification corrections if any
    gemini_opening_notes = {}
    if gemini:
        for note in gemini.openings:
            gemini_opening_notes[note.elementId] = note

    doors: list[Door] = []
    windows: list[Window] = []
    openings: list[Opening] = []

    raw_candidates = list(cv_res.doors) + list(cv_res.windows)
    # Track occupied spans per wall to avoid overlapping openings
    occupied: dict[str, list[tuple[float, float]]] = {}

    def can_place(wid: str, start: float, end: float) -> bool:
        for a, b in occupied.get(wid, []):
            if start < b + 0.06 and end > a - 0.06:
                return False
        return True

    for rc in raw_candidates:
        w_obj = wall_map.get(rc.wall_id)
        if not w_obj:
            continue
        w_len = wall_lengths[w_obj.id]
        note = gemini_opening_notes.get(rc.id)
        kind = rc.kind
        if note and note.classificationCorrection in ("door", "window"):
            kind = note.classificationCorrection  # type: ignore[assignment]

        offset_m = rc.offset_px / ppm
        width_m = rc.width_px / ppm

        # Clamp opening inside host wall keeping safe structural corner jambs
        margin = max(0.08, w_obj.thickness * 0.45)
        if kind == "door":
            width_m = max(0.68, min(width_m, 2.2))
        else:
            width_m = max(0.55, min(width_m, 3.6))

        if width_m > w_len - margin * 2:
            continue
        offset_m = max(margin, min(offset_m, w_len - width_m - margin))
        if not can_place(w_obj.id, offset_m, offset_m + width_m):
            continue
        occupied.setdefault(w_obj.id, []).append((offset_m, offset_m + width_m))

        # World midpoint along wall vector
        ux = (w_obj.end.x - w_obj.start.x) / w_len
        uz = (w_obj.end.z - w_obj.start.z) / w_len
        mid_off = offset_m + width_m * 0.5
        mid_pt = Point2D(x=round(w_obj.start.x + ux * mid_off, 4), z=round(w_obj.start.z + uz * mid_off, 4))

        if kind == "door":
            door_h = min(wall_height - 0.25, settings.default_door_height_meters)
            swing = rc.swing_direction
            if note and note.swingDirection in ("left_in", "right_in", "left_out", "right_out", "double", "sliding"):
                swing = note.swingDirection
            if swing not in ("left_in", "right_in", "left_out", "right_out", "double", "sliding", "unknown"):
                swing = "unknown"
            is_main = bool(note.isMainEntrance) if (note and note.isMainEntrance is not None) else rc.is_main_entrance
            d_id = f"door_{len(doors)+1}"
            op_id = f"op_{len(openings)+1}"
            d_obj = Door(
                id=d_id,
                floorId=floor_id,
                wallId=w_obj.id,
                position=mid_pt,
                offsetAlongWall=round(offset_m, 4),
                width=round(width_m, 3),
                height=round(door_h, 3),
                elevation=0.0,
                swingDirection=swing,  # type: ignore[arg-type]
                hingeSide="end" if rc.hinge_side == "end" else "start",
                isMainEntrance=is_main,
                dimensionSource=scale_info.source if scale_info.verified else "estimated",
                confidence=rc.confidence,
            )
            doors.append(d_obj)
            openings.append(
                Opening(
                    id=op_id,
                    floorId=floor_id,
                    wallId=w_obj.id,
                    kind="door",
                    referenceId=d_id,
                    offsetAlongWall=round(offset_m, 4),
                    width=round(width_m, 3),
                    height=round(door_h, 3),
                    bottomOffset=0.0,
                )
            )
            w_obj.openingIds.append(op_id)
        else:
            sill = settings.default_window_sill_meters
            win_h = min(wall_height - sill - 0.25, settings.default_window_height_meters)
            if win_h < 0.45:
                sill = 0.7
                win_h = max(0.5, wall_height - sill - 0.2)
            win_id = f"win_{len(windows)+1}"
            op_id = f"op_{len(openings)+1}"
            win_obj = Window(
                id=win_id,
                floorId=floor_id,
                wallId=w_obj.id,
                position=mid_pt,
                offsetAlongWall=round(offset_m, 4),
                width=round(width_m, 3),
                height=round(win_h, 3),
                sillHeight=round(sill, 3),
                elevation=0.0,
                windowType="sliding" if width_m > 1.8 else "casement",
                dimensionSource=scale_info.source if scale_info.verified else "estimated",
                confidence=rc.confidence,
            )
            windows.append(win_obj)
            openings.append(
                Opening(
                    id=op_id,
                    floorId=floor_id,
                    wallId=w_obj.id,
                    kind="window",
                    referenceId=win_id,
                    offsetAlongWall=round(offset_m, 4),
                    width=round(width_m, 3),
                    height=round(win_h, 3),
                    bottomOffset=round(sill, 3),
                )
            )
            w_obj.openingIds.append(op_id)

    # Ensure at most one main entrance; if exterior door exists and none flagged, flag widest exterior door
    if doors and not any(d.isMainEntrance for d in doors):
        ext_doors = [d for d in doors if wall_map[d.wallId].isExterior]
        if ext_doors:
            ext_doors.sort(key=lambda d: d.width, reverse=True)
            ext_doors[0].isMainEntrance = True

    # Build Rooms reconciling Gemini room names & types
    gemini_rooms = {ra.roomId: ra for ra in gemini.rooms} if gemini else {}
    rooms: list[Room] = []
    measured_rooms: list[dict[str, Any]] = []
    estimated_rooms: list[dict[str, Any]] = []

    for idx, rr in enumerate(cv_res.rooms):
        poly = [px_to_world(px, py) for px, py in rr.polygon_px]
        if len(poly) < 3:
            continue
        xs = [p.x for p in poly]
        zs = [p.z for p in poly]
        rw = max(0.3, max(xs) - min(xs))
        rl = max(0.3, max(zs) - min(zs))
        area = max(0.25, _polygon_area(poly))
        centroid = Point2D(
            x=round((min(xs) + max(xs)) * 0.5, 4),
            z=round((min(zs) + max(zs)) * 0.5, 4),
        )

        g_room = gemini_rooms.get(rr.id)
        if g_room:
            r_name = g_room.name.strip() or f"Room {idx + 1}"
            r_type: RoomType = g_room.type if g_room.type in VALID_ROOM_TYPES else "other"  # type: ignore[assignment]
            printed = g_room.printedDimensionText
            dim_src: DimensionSource = "explicit_annotation" if printed else scale_info.source
        else:
            r_name = f"Zone {idx + 1}"
            r_type = "other"
            printed = None
            dim_src = scale_info.source

        r_obj = Room(
            id=rr.id,
            floorId=floor_id,
            name=r_name,
            type=r_type,
            polygon=poly,
            centroid=centroid,
            area=round(area, 2),
            width=round(rw, 2),
            length=round(rl, 2),
            labelPrinted=printed,
            dimensionSource=dim_src,
            floorMaterial=DEFAULT_ROOM_FLOOR.get(r_type, "wood"),
            wallColor=DEFAULT_ROOM_WALL_COLOR.get(r_type, "#ebe6dd"),
            confidence=rr.confidence,
        )
        rooms.append(r_obj)

        entry = {"id": r_obj.id, "name": r_obj.name, "width": r_obj.width, "length": r_obj.length, "area": r_obj.area, "printed": printed}
        if dim_src == "explicit_annotation":
            measured_rooms.append(entry)
        else:
            estimated_rooms.append(entry)

    if measured_rooms:
        measured["rooms"] = measured_rooms
    if estimated_rooms:
        estimated["rooms"] = estimated_rooms

    # Build Staircases
    staircases: list[Staircase] = []
    for st in cv_res.staircases:
        sp = px_to_world(st.x1, st.y1)
        ep = px_to_world(st.x2, st.y2)
        staircases.append(
            Staircase(
                id=st.id,
                floorId=floor_id,
                start=sp,
                end=ep,
                width=round(max(0.8, min(2.2, st.width_px / ppm)), 3),
                elevation=0.0,
                totalRise=round(wall_height + settings.default_slab_thickness_meters, 3),
                stepCount=max(8, min(20, st.tread_count)),
                direction="straight",
                confidence=st.confidence,
            )
        )

    roof_type = "gable"
    if gemini and gemini.roofTypeHint in ("flat", "gable", "hip"):
        roof_type = gemini.roofTypeHint
    roof = Roof(
        type=roof_type,  # type: ignore[arg-type]
        height=1.45 if roof_type != "flat" else 0.25,
        overhang=0.45 if roof_type != "flat" else 0.2,
        material="shingle" if roof_type != "flat" else "concrete",
        estimated=True,
    )
    estimated["roof"] = {"type": roof.type, "height": roof.height, "note": "Inferred; 2D floor plans rarely specify roof pitch."}

    # Overall confidence blends CV wall/room confidence and scale verification
    conf_samples = [w.confidence for w in walls] + [r.confidence for r in rooms]
    base_conf = float(statistics.mean(conf_samples)) if conf_samples else 0.3
    overall_conf = round(max(0.15, min(0.96, base_conf * 0.6 + scale_info.confidence * 0.4)), 2)

    if not rooms:
        warnings.append(
            WarningItem(
                code="NO_ROOMS_DETECTED",
                severity="warning",
                message="No closed interior room regions were detected automatically. Check wall line contrast and continuity.",
                suggestion="Ensure exterior walls form a closed loop with clear wall thickness.",
            )
        )

    if bp.metrics.lowResolutionWarning:
        warnings.append(
            WarningItem(
                code="LOW_RESOLUTION",
                severity="warning",
                message=(
                    f"Source blueprint resolution ({bp.metrics.originalWidth}x{bp.metrics.originalHeight}px) "
                    "is low. Fine door swings and dimension text may be missed."
                ),
                suggestion="Upload a blueprint with at least 1200px width or vector PDF.",
            )
        )

    return StructuralReconstruction(
        metadata=ReconstructionMetadata(
            projectName=project_name,
            sourceFileName=source_filename,
            sourceFormat=bp.source_format,  # type: ignore[arg-type]
            sourceWidthPx=bp.metrics.originalWidth,
            sourceHeightPx=bp.metrics.originalHeight,
            pageIndex=bp.metrics.pageIndex,
            analysisMode="cv_and_gemini" if gemini_used else "cv_only",
            geminiUsed=gemini_used,
            geminiModel=gemini_model,
            overallConfidence=overall_conf,
            processingTimeMs=round(processing_time_ms, 1),
        ),
        units="meters",
        scale=scale_info,
        bounds=Bounds(
            width=house_width,
            length=house_length,
            height=round(wall_height + roof.height, 3),
            originX=0.0,
            originZ=0.0,
        ),
        floors=[floor],
        rooms=rooms,
        walls=walls,
        doors=doors,
        windows=windows,
        staircases=staircases,
        openings=openings,
        roof=roof,
        measuredDimensions=measured,
        estimatedDimensions=estimated,
        warnings=warnings,
    )
