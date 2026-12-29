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


def _apply_spacious_unverified_scale(
    cv_res: CVDetectionResult,
    bw_px: float,
    bh_px: float,
    base_ppm: float,
) -> tuple[float, bool]:
    """
    When blueprint dimensions are unverified/estimated (no printed dimensions or user reference width),
    prevent multi-room plans from shrinking into cramped ~2m boxes or low-height tunnels.
    Ensures median interior rooms feel spacious (~3.85m+ shorter span) for free 3D exploration.
    """
    n_rooms = len(cv_res.rooms)
    # Exclude long narrow corridors/hallways (aspect > 2.6) when sizing spacious room spans
    room_min_spans_px = [
        float(min(r.bbox_px[2], r.bbox_px[3]))
        for r in cv_res.rooms
        if min(r.bbox_px[2], r.bbox_px[3]) > 20
        and max(r.bbox_px[2], r.bbox_px[3]) / max(1.0, float(min(r.bbox_px[2], r.bbox_px[3]))) <= 2.6
    ]
    candidate_ppms = [base_ppm]

    if room_min_spans_px:
        med_room_px = float(statistics.median(room_min_spans_px))
        min_room_px = float(min(room_min_spans_px))
        candidate_ppms.append(med_room_px / 4.0)
        candidate_ppms.append(min_room_px / 2.65)

    longest_px = float(max(bw_px, bh_px))
    target_longest_m = max(15.0, 11.0 + 1.15 * min(max(n_rooms, 1), 8))
    candidate_ppms.append(longest_px / target_longest_m)

    # Larger house = lower pixelsPerMeter; cap total span at <= 22.0m so single-story houses stay proportional
    min_allowed_ppm = longest_px / 22.0
    spacious_ppm = max(min_allowed_ppm, min(candidate_ppms))
    applied = spacious_ppm < base_ppm * 0.96
    return spacious_ppm, applied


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
    overall_ratios: list[float] = []
    room_ratios: list[float] = []
    labels: list[str] = []
    if gemini:
        contradictory = gemini.dimensionsConsistent is False
        ow_m = gemini.overallWidthMeters if (gemini.overallWidthMeters and 2.5 <= gemini.overallWidthMeters <= 120.0) else None
        ol_m = gemini.overallLengthMeters if (gemini.overallLengthMeters and 2.5 <= gemini.overallLengthMeters <= 120.0) else None

        if ow_m:
            overall_ratios.append(bw_px / ow_m)
            measured["overallWidthMeters"] = round(ow_m, 3)
            measured["overallWidthText"] = gemini.overallWidthText
            labels.append(gemini.overallWidthText or f"{ow_m:.2f}m")
        if ol_m:
            overall_ratios.append(bh_px / ol_m)
            measured["overallLengthMeters"] = round(ol_m, 3)
            measured["overallLengthText"] = gemini.overallLengthText
            labels.append(gemini.overallLengthText or f"{ol_m:.2f}m")

        aspect_mismatch = False
        if ow_m and ol_m:
            aspect_printed = ow_m / ol_m
            aspect_px = bw_px / bh_px
            aspect_err = abs(aspect_printed - aspect_px) / max(aspect_printed, aspect_px, 1e-6)
            if aspect_err > 0.22:
                aspect_mismatch = True
                warnings.append(
                    WarningItem(
                        code="DIMENSION_ASPECT_MISMATCH",
                        severity="warning",
                        message=(
                            f"Printed overall dimensions ({ow_m:.1f}m × {ol_m:.1f}m) disagree with the "
                            f"drawing's pixel aspect ratio ({aspect_px:.2f} vs {aspect_printed:.2f}). "
                            "Dimensions cannot be verified automatically — supply a known building width to calibrate."
                        ),
                        suggestion="Check whether the blueprint contains inconsistent or non-to-scale labels.",
                    )
                )

        if contradictory:
            warnings.append(
                WarningItem(
                    code="CONTRADICTORY_DIMENSIONS",
                    severity="warning",
                    message=(
                        "The blueprint contains contradictory or inconsistent printed dimension annotations. "
                        "Reconstructed measurements are marked as estimated rather than verified."
                    ),
                    suggestion="Upload a properly dimensioned CAD plan or enter the verified exterior width.",
                )
            )

        # Cross-check with printed room dimensions — reject tiny bogus pockets & outliers (>22% off overall scale)
        anchor_ppm = float(statistics.median(overall_ratios)) if overall_ratios else None
        room_map = {r.id: r for r in cv_res.rooms}
        rejected_room_ratios = 0
        for ra in gemini.rooms:
            rr = room_map.get(ra.roomId)
            if not rr:
                continue
            if rr.bbox_px[2] < bw_px * 0.12 or rr.bbox_px[3] < bh_px * 0.12:
                rejected_room_ratios += 1
                continue
            for val, span_px in ((ra.widthValue, rr.bbox_px[2]), (ra.lengthValue, rr.bbox_px[3])):
                if not val or val <= 0.6:
                    continue
                dim_m = _to_meters(val, ra.dimensionUnit)
                if not (0.8 <= dim_m <= 30.0):
                    continue
                cand_ppm = span_px / dim_m
                if anchor_ppm is not None and abs(cand_ppm - anchor_ppm) / max(anchor_ppm, 1e-6) > 0.22:
                    rejected_room_ratios += 1
                    continue
                room_ratios.append(cand_ppm)

        ratios = overall_ratios + room_ratios if overall_ratios else room_ratios
        if ratios:
            med_ppm = float(statistics.median(ratios))
            spread = (max(ratios) - min(ratios)) / max(med_ppm, 1e-6) if len(ratios) > 1 else 0.0
            is_verified = (spread < 0.20) and (not aspect_mismatch) and (not contradictory)
            spacious_applied = False
            if not is_verified:
                med_ppm, spacious_applied = _apply_spacious_unverified_scale(cv_res, bw_px, bh_px, med_ppm)
            conf = 0.90 if (is_verified and spread < 0.12) else (0.74 if is_verified else 0.52)
            if spread >= 0.20 or rejected_room_ratios > 0:
                warnings.append(
                    WarningItem(
                        code="SCALE_VARIANCE",
                        severity="warning",
                        message=(
                            f"Printed dimensions showed {spread*100:.0f}% variance against detected wall spans"
                            + (f" ({rejected_room_ratios} outlier room annotation(s) excluded)." if rejected_room_ratios else ".")
                            + " Verify room dimensions manually."
                        ),
                        suggestion="Supply a known overall building width when uploading to refine accuracy.",
                    )
                )
            if spacious_applied:
                warnings.append(
                    WarningItem(
                        code="SPACIOUS_SCALE_APPLIED",
                        severity="info",
                        message=(
                            "Scaled unverified dimensions generously (~3.85m+ room spans) so every room feels "
                            "spacious and comfortable to explore in 3D."
                        ),
                    )
                )
            return (
                ScaleInfo(
                    pixelsPerMeter=round(med_ppm, 4),
                    source="explicit_annotation" if is_verified else "reference_ratio",
                    label=gemini.scaleLabel or (", ".join(labels[:2]) if labels else "Printed annotations"),
                    confidence=round(conf, 2),
                    verified=is_verified,
                    notes=(
                        f"Derived from {len(ratios)} consistent blueprint dimension(s)."
                        if is_verified
                        else f"Unverified spacious estimate derived from {len(ratios)} annotation(s) (excluded {rejected_room_ratios} outlier(s))."
                    ),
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

    # Priority 3: Door-reference heuristic expanded cleanly for spacious real-life 3D exploration (UNVERIFIED)
    door_widths_px = [d.width_px for d in cv_res.doors if 20.0 <= d.width_px <= bw_px * 0.22]
    if len(door_widths_px) >= 2:
        med_door_px = float(statistics.median(door_widths_px))
        door_ppm = med_door_px / settings.default_door_width_meters
        ppm, spacious_applied = _apply_spacious_unverified_scale(cv_res, bw_px, bh_px, door_ppm)
        est_w = bw_px / ppm
        est_l = bh_px / ppm
        if 5.0 <= max(est_w, est_l) <= 32.0:
            estimated["overallWidthMeters"] = round(est_w, 2)
            estimated["overallLengthMeters"] = round(est_l, 2)
            estimated["calibrationNote"] = (
                f"Estimated from door reference ({med_door_px:.1f}px)"
                + (" and spaciously expanded for walkable room proportions." if spacious_applied else ".")
            )
            warnings.append(
                WarningItem(
                    code="ESTIMATED_FROM_DOORS",
                    severity="warning",
                    message=(
                        "No explicit dimensions were extracted from the blueprint. Scale was estimated "
                        + ("with spacious residential room proportions (~3.85m+ room spans) for comfortable 3D exploration. "
                           if spacious_applied else f"using median detected door width (~{settings.default_door_width_meters:.2f}m). ")
                        + "Do not rely on estimated figures for construction."
                    ),
                    suggestion="Provide a blueprint with printed dimensions or calibrate overall width.",
                )
            )
            return (
                ScaleInfo(
                    pixelsPerMeter=round(ppm, 4),
                    source="reference_ratio",
                    label=scale_label_found or ("Spacious residential estimate" if spacious_applied else f"Door reference (~{settings.default_door_width_meters:.2f}m)"),
                    confidence=0.52,
                    verified=False,
                    notes="Estimated from door openings with spacious residential room scaling; not verified against printed annotations.",
                ),
                measured,
                estimated,
                warnings,
            )

    # Priority 4: Spacious default residential span heuristic (never cramped 12.0m box for multi-room plans)
    longest_px = float(max(bw_px, bh_px))
    ppm, _ = _apply_spacious_unverified_scale(cv_res, bw_px, bh_px, longest_px / 15.0)
    est_w = bw_px / ppm
    est_l = bh_px / ppm
    estimated["overallWidthMeters"] = round(est_w, 2)
    estimated["overallLengthMeters"] = round(est_l, 2)
    estimated["calibrationNote"] = f"No readable dimensions found; normalized spaciously to {max(est_w, est_l):.1f}m span."
    warnings.append(
        WarningItem(
            code="MISSING_DIMENSIONS",
            severity="warning",
            message=(
                f"Blueprint did not yield verifiable real-world dimensions. "
                f"Normalized spaciously ({est_w:.1f}m × {est_l:.1f}m) so rooms and hallways stay walkable. All dimensions are estimated."
            ),
            suggestion="Upload a higher-resolution dimensioned blueprint or configure GEMINI_API_KEY for OCR.",
        )
    )
    return (
        ScaleInfo(
            pixelsPerMeter=round(ppm, 4),
            source="estimated",
            label=scale_label_found or f"Spacious estimate (~{max(est_w, est_l):.1f}m max span)",
            confidence=0.38,
            verified=False,
            notes="Spacious fallback normalization applied because explicit blueprint measurements were unavailable.",
        ),
        measured,
        estimated,
        warnings,
    )


def _window_dimensions_for_room(room_type: Optional[str], wall_height: float) -> tuple[float, float]:
    """Return architecturally appropriate (sill_height, window_height) based on adjacent room type."""
    if room_type == "bathroom":
        sill, win_h = 1.45, 0.65  # High privacy clerestory window
    elif room_type == "kitchen":
        sill, win_h = 1.05, 1.05  # Clears standard 0.90m countertop + backsplash
    elif room_type in ("living_room", "dining_room"):
        sill, win_h = 0.80, 1.40  # Generous daylight window
    elif room_type in ("bedroom", "master_bedroom", "study"):
        sill, win_h = 0.85, 1.30
    else:
        sill, win_h = settings.default_window_sill_meters, settings.default_window_height_meters

    max_h = max(0.45, wall_height - sill - 0.22)
    win_h = min(win_h, max_h)
    if win_h < 0.45:
        sill = 0.7
        win_h = max(0.5, wall_height - sill - 0.2)
    return round(sill, 3), round(win_h, 3)


def _nearest_room_type(pt: Point2D, rooms: list[Room]) -> Optional[str]:
    best_dist = 999.0
    best_type: Optional[str] = None
    for r in rooms:
        xs = [p.x for p in r.polygon]
        zs = [p.z for p in r.polygon]
        min_x, max_x, min_z, max_z = min(xs), max(xs), min(zs), max(zs)
        dx = max(min_x - pt.x, 0.0, pt.x - max_x)
        dz = max(min_z - pt.z, 0.0, pt.z - max_z)
        d = math.hypot(dx, dz)
        if d < best_dist and d <= 0.85:
            best_dist = d
            best_type = r.type
    return best_type


def _ensure_closed_exterior_shell(
    walls: list[Wall],
    floor_id: str,
    ext_t_m: float,
    wall_height: float,
    warnings: list[WarningItem],
) -> None:
    """
    Guarantee the outer house shell is completely closed by snapping dangling exterior
    wall endpoints to the nearest orthogonal corner or sealing unintentional perimeter gaps.
    """
    ext_walls = [w for w in walls if w.isExterior]
    if len(ext_walls) < 3:
        return

    def dist_to_seg(px: float, pz: float, wl: Wall) -> float:
        dx, dz = wl.end.x - wl.start.x, wl.end.z - wl.start.z
        l2 = dx * dx + dz * dz
        if l2 < 1e-9:
            return math.hypot(px - wl.start.x, pz - wl.start.z)
        t = max(0.0, min(1.0, ((px - wl.start.x) * dx + (pz - wl.start.z) * dz) / l2))
        return math.hypot(px - (wl.start.x + t * dx), pz - (wl.start.z + t * dz))

    # 1. Check dangling exterior wall endpoints; extend toward intersecting exterior/perimeter line (up to 1.6m)
    xs = [p for w in ext_walls for p in (w.start.x, w.end.x)]
    zs = [p for w in ext_walls for p in (w.start.z, w.end.z)]
    min_x, max_x, min_z, max_z = min(xs), max(xs), min(zs), max(zs)
    closed_count = 0

    for wl in list(ext_walls):
        is_h = abs(wl.end.z - wl.start.z) < abs(wl.end.x - wl.start.x)
        for endpoint_name in ("start", "end"):
            pt = wl.start if endpoint_name == "start" else wl.end
            connected = any(
                other.id != wl.id and dist_to_seg(pt.x, pt.z, other) <= max(0.28, ext_t_m * 1.4)
                for other in walls
            )
            if connected:
                continue

            # Find closest perpendicular exterior wall line within 2.5m
            best_target: Optional[Point2D] = None
            best_d = 2.6
            for other in ext_walls:
                if other.id == wl.id:
                    continue
                other_h = abs(other.end.z - other.start.z) < abs(other.end.x - other.start.x)
                if other_h == is_h:
                    continue
                if is_h:
                    cand_x = other.start.x
                    if abs(pt.z - other.start.z) <= 2.6 or min(other.start.z, other.end.z) - 0.6 <= pt.z <= max(other.start.z, other.end.z) + 0.6:
                        d = abs(cand_x - pt.x)
                        if 0.25 < d < best_d:
                            best_d = d
                            best_target = Point2D(x=round(cand_x, 4), z=pt.z)
                else:
                    cand_z = other.start.z
                    if abs(pt.x - other.start.x) <= 2.6 or min(other.start.x, other.end.x) - 0.6 <= pt.x <= max(other.start.x, other.end.x) + 0.6:
                        d = abs(cand_z - pt.z)
                        if 0.25 < d < best_d:
                            best_d = d
                            best_target = Point2D(x=pt.x, z=round(cand_z, 4))

            if best_target:
                new_w = Wall(
                    id=f"wall_close_{closed_count+1}",
                    floorId=floor_id,
                    start=pt,
                    end=best_target,
                    thickness=round(ext_t_m, 3),
                    height=round(wall_height, 3),
                    elevation=0.0,
                    isExterior=True,
                    material="painted_plaster",
                    confidence=0.62,
                    openingIds=[],
                )
                walls.append(new_w)
                ext_walls.append(new_w)
                closed_count += 1

    # 2. Verify all 4 outer shell sides have full exterior interval coverage (not just a stub!); fill uncovered gaps
    side_specs = [
        ("north", True, min_z, min_x, max_x),
        ("south", True, max_z, min_x, max_x),
        ("west", False, min_x, min_z, max_z),
        ("east", False, max_x, min_z, max_z),
    ]
    for side_name, is_h, coord, lo, hi in side_specs:
        covered: list[tuple[float, float]] = []
        for w in ext_walls:
            w_is_h = abs(w.end.z - w.start.z) < abs(w.end.x - w.start.x)
            if w_is_h != is_h:
                continue
            w_coord = (w.start.z + w.end.z) * 0.5 if is_h else (w.start.x + w.end.x) * 0.5
            if abs(w_coord - coord) <= 0.65:
                a = min(w.start.x, w.end.x) if is_h else min(w.start.z, w.end.z)
                b = max(w.start.x, w.end.x) if is_h else max(w.start.z, w.end.z)
                covered.append((a, b))
        covered.sort()
        cur = lo
        missing_spans: list[tuple[float, float]] = []
        for a, b in covered:
            if a - cur > 0.35:
                missing_spans.append((cur, min(hi, a)))
            cur = max(cur, b)
        if hi - cur > 0.35:
            missing_spans.append((cur, hi))

        for m_idx, (ms, me) in enumerate(missing_spans):
            s_pt = Point2D(x=round(ms, 4), z=round(coord, 4)) if is_h else Point2D(x=round(coord, 4), z=round(ms, 4))
            e_pt = Point2D(x=round(me, 4), z=round(coord, 4)) if is_h else Point2D(x=round(coord, 4), z=round(me, 4))
            new_w = Wall(
                id=f"wall_close_{side_name}_{m_idx+1}",
                floorId=floor_id,
                start=s_pt,
                end=e_pt,
                thickness=round(ext_t_m, 3),
                height=round(wall_height, 3),
                elevation=0.0,
                isExterior=True,
                material="painted_plaster",
                confidence=0.55,
                openingIds=[],
            )
            walls.append(new_w)
            ext_walls.append(new_w)
            closed_count += 1

    if closed_count > 0:
        warnings.append(
            WarningItem(
                code="CLOSED_PERIMETER_GAP",
                severity="info",
                message=(
                    f"Architecturally sealed {closed_count} open exterior wall gap(s) so the reconstructed "
                    "3D house envelope is completely closed."
                ),
            )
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

    # Reconcile Gemini missingWalls (only adding orthogonally snapped walls that don't duplicate existing ones)
    if gemini and gemini.missingWalls:
        img_w = float(bp.metrics.processedWidth)
        img_h = float(bp.metrics.processedHeight)
        for mw in gemini.missingWalls[:12]:
            sx_px, sy_px = (mw.startXNorm / 1000.0) * img_w, (mw.startYNorm / 1000.0) * img_h
            ex_px, ey_px = (mw.endXNorm / 1000.0) * img_w, (mw.endYNorm / 1000.0) * img_h
            # Snap near-orthogonal lines cleanly
            if abs(ey_px - sy_px) < abs(ex_px - sx_px) * 0.15:
                mid_y = (sy_px + ey_px) * 0.5
                sy_px = ey_px = mid_y
            elif abs(ex_px - sx_px) < abs(ey_px - sy_px) * 0.15:
                mid_x = (sx_px + ex_px) * 0.5
                sx_px = ex_px = mid_x
            sp, ep = px_to_world(sx_px, sy_px), px_to_world(ex_px, ey_px)
            seg_len = math.hypot(ep.x - sp.x, ep.z - sp.z)
            if seg_len < 0.7 or seg_len > max(house_width, house_length) * 1.15:
                continue
            # Ensure midpoint isn't already covered by an existing parallel wall within 0.45m
            mx, mz = (sp.x + ep.x) * 0.5, (sp.z + ep.z) * 0.5
            is_h = abs(ep.z - sp.z) < abs(ep.x - sp.x)
            duplicate = any(
                (abs(exw.end.z - exw.start.z) < abs(exw.end.x - exw.start.x)) == is_h
                and abs((exw.start.z if is_h else exw.start.x) - (mz if is_h else mx)) < 0.45
                and (min(exw.start.x, exw.end.x) - 0.3 <= mx <= max(exw.start.x, exw.end.x) + 0.3 if is_h else min(exw.start.z, exw.end.z) - 0.3 <= mz <= max(exw.start.z, exw.end.z) + 0.3)
                for exw in walls
            )
            if duplicate:
                continue
            w_id = f"wall_ai_{len(walls)+1}"
            w_obj = Wall(
                id=w_id,
                floorId=floor_id,
                start=sp,
                end=ep,
                thickness=round(ext_t_m if mw.isExterior else int_t_m, 3),
                height=round(wall_height, 3),
                elevation=0.0,
                isExterior=bool(mw.isExterior),
                material="painted_plaster",
                confidence=0.64,
                openingIds=[],
            )
            walls.append(w_obj)
            wall_map[w_id] = w_obj
            wall_lengths[w_id] = seg_len

    # Guarantee closed watertight exterior house envelope
    pre_close_len = len(walls)
    _ensure_closed_exterior_shell(walls, floor_id, ext_t_m, wall_height, warnings)
    for new_w in walls[pre_close_len:]:
        wall_map[new_w.id] = new_w
        wall_lengths[new_w.id] = math.hypot(new_w.end.x - new_w.start.x, new_w.end.z - new_w.start.z)

    # Build Rooms FIRST so architectural window sill/height rules know adjacent room types!
    gemini_rooms = {ra.roomId: ra for ra in gemini.rooms} if gemini else {}
    rooms: list[Room] = []
    measured_rooms: list[dict[str, Any]] = []
    estimated_rooms: list[dict[str, Any]] = []

    mismatched_rooms: list[str] = []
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
            dim_matches = True
            if g_room.widthValue and g_room.lengthValue and g_room.widthValue > 0.4 and g_room.lengthValue > 0.4:
                pw_m = _to_meters(g_room.widthValue, g_room.dimensionUnit)
                pl_m = _to_meters(g_room.lengthValue, g_room.dimensionUnit)
                err_normal = max(abs(rw - pw_m) / max(pw_m, 0.1), abs(rl - pl_m) / max(pl_m, 0.1))
                err_rot = max(abs(rw - pl_m) / max(pl_m, 0.1), abs(rl - pw_m) / max(pw_m, 0.1))
                if min(err_normal, err_rot) > 0.18:
                    dim_matches = False
                    mismatched_rooms.append(f"{r_name} ({rw:.1f}×{rl:.1f}m vs printed {printed or f'{pw_m:.1f}×{pl_m:.1f}m'})")
            dim_src: DimensionSource = (
                "explicit_annotation" if (scale_info.verified and printed and dim_matches) else "estimated"
            )
        else:
            r_name = f"Zone {idx + 1}"
            r_type = "other"
            printed = None
            dim_src = scale_info.source if scale_info.verified else "estimated"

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
            confidence=rr.confidence if dim_src == "explicit_annotation" else min(rr.confidence, 0.65),
        )
        rooms.append(r_obj)

        entry = {"id": r_obj.id, "name": r_obj.name, "width": r_obj.width, "length": r_obj.length, "area": r_obj.area, "printed": printed}
        if dim_src == "explicit_annotation":
            measured_rooms.append(entry)
        else:
            estimated_rooms.append(entry)

    if mismatched_rooms:
        warnings.append(
            WarningItem(
                code="ROOM_DIMENSION_MISMATCH",
                severity="warning",
                message=(
                    "Reconstructed room geometry differed by >18% from printed label(s): "
                    + "; ".join(mismatched_rooms[:4])
                    + ". Those rooms are labeled as estimated instead of measured."
                ),
                suggestion="Check blueprint readability or provide a cleaner CAD floor plan.",
            )
        )

    if measured_rooms:
        measured["rooms"] = measured_rooms
    if estimated_rooms:
        estimated["rooms"] = estimated_rooms

    # Reconcile Gemini opening classification corrections if any
    gemini_opening_notes = {}
    if gemini:
        for note in gemini.openings:
            gemini_opening_notes[note.elementId] = note

    doors: list[Door] = []
    windows: list[Window] = []
    openings: list[Opening] = []

    raw_candidates = list(cv_res.doors) + list(cv_res.windows)
    # Precompute perpendicular crossing zones on EVERY wall so doors NEVER bisect an intersecting wall
    # and end-corner openings always stay cleanly clear of perpendicular wall faces.
    wall_end_margins: dict[str, list[float]] = {w.id: [max(0.10, w.thickness * 0.45), max(0.10, w.thickness * 0.45)] for w in walls}
    wall_cross_blocks: dict[str, list[tuple[float, float]]] = {w.id: [] for w in walls}

    for w_obj in walls:
        w_len = wall_lengths[w_obj.id]
        if w_len < 0.2:
            continue
        ux = (w_obj.end.x - w_obj.start.x) / w_len
        uz = (w_obj.end.z - w_obj.start.z) / w_len
        for other in walls:
            if other.id == w_obj.id:
                continue
            o_len = wall_lengths[other.id]
            if o_len < 0.2:
                continue
            vx = (other.end.x - other.start.x) / o_len
            vz = (other.end.z - other.start.z) / o_len
            det = ux * vz - uz * vx
            if abs(det) < 0.25:
                continue  # collinear / parallel
            rx = other.start.x - w_obj.start.x
            rz = other.start.z - w_obj.start.z
            tw = (rx * vz - rz * vx) / det
            tp = (rx * uz - rz * ux) / det
            reach_w = max(0.28, other.thickness * 0.5 + w_obj.thickness * 0.5 + 0.10)
            if (-reach_w <= tp <= o_len + reach_w) and (-reach_w <= tw <= w_len + reach_w):
                jamb_pad = other.thickness * 0.5 + 0.10
                if tw <= 0.18:
                    wall_end_margins[w_obj.id][0] = max(wall_end_margins[w_obj.id][0], tw + jamb_pad)
                elif tw >= w_len - 0.18:
                    wall_end_margins[w_obj.id][1] = max(wall_end_margins[w_obj.id][1], (w_len - tw) + jamb_pad)
                else:
                    wall_cross_blocks[w_obj.id].append((tw - jamb_pad, tw + jamb_pad))

    # Track occupied spans per wall to avoid overlapping openings
    occupied: dict[str, list[tuple[float, float]]] = {}

    def free_bays_on_wall(wid: str) -> list[tuple[float, float]]:
        w_len = wall_lengths[wid]
        m0, m1 = wall_end_margins[wid]
        start_lim, end_lim = m0, w_len - m1
        if end_lim - start_lim < 0.4:
            return []
        blocks = list(wall_cross_blocks[wid]) + [(a - 0.06, b + 0.06) for a, b in occupied.get(wid, [])]
        blocks.sort()
        bays: list[tuple[float, float]] = []
        cur = start_lim
        for b0, b1 in blocks:
            hi = min(b0, end_lim)
            if hi - cur > 0.3:
                bays.append((cur, hi))
            cur = max(cur, b1)
        if end_lim - cur > 0.3:
            bays.append((cur, end_lim))
        return bays

    def add_opening_on_wall(
        w_obj: Wall,
        kind: str,
        offset_m: float,
        width_m: float,
        swing: str,
        hinge: str,
        is_main: bool,
        conf: float,
    ) -> Optional[Door]:
        w_len = wall_lengths[w_obj.id]
        min_fit = 0.76 if kind == "door" else 0.55
        if kind == "door":
            max_door_w = 1.90 if swing in ("double", "sliding") else (1.40 if is_main else 1.25)
            width_m = max(0.92 if not scale_info.verified else 0.78, min(width_m, max_door_w))
        else:
            width_m = max(0.55, min(width_m, 4.2))

        bays = [b for b in free_bays_on_wall(w_obj.id) if (b[1] - b[0]) >= min_fit]
        if not bays:
            return None

        desired_c = max(0.0, min(w_len, offset_m + width_m * 0.5))
        # Prefer bay already containing desired center, else closest bay cleanly clearing junctions
        best_bay: Optional[tuple[float, float]] = None
        best_score = 1e9
        for b0, b1 in bays:
            if b0 <= desired_c <= b1 and (b1 - b0) >= min_fit:
                best_bay = (b0, b1)
                best_score = 0.0
                break
            dist = 0.0 if b0 <= desired_c <= b1 else min(abs(desired_c - b0), abs(desired_c - b1))
            if dist < best_score:
                best_score = dist
                best_bay = (b0, b1)
        if best_bay is None or best_score > 1.8:
            return None

        b0, b1 = best_bay
        bay_w = b1 - b0
        width_m = min(width_m, bay_w)
        if width_m < min_fit:
            return None
        offset_m = max(b0, min(offset_m, b1 - width_m))
        occupied.setdefault(w_obj.id, []).append((offset_m, offset_m + width_m))

        ux = (w_obj.end.x - w_obj.start.x) / w_len
        uz = (w_obj.end.z - w_obj.start.z) / w_len
        mid_off = offset_m + width_m * 0.5
        mid_pt = Point2D(x=round(w_obj.start.x + ux * mid_off, 4), z=round(w_obj.start.z + uz * mid_off, 4))

        if kind == "door":
            door_h = min(wall_height - 0.22, max(2.15, settings.default_door_height_meters) if not w_obj.isExterior else 2.2)
            if swing not in ("left_in", "right_in", "left_out", "right_out", "double", "sliding", "unknown"):
                swing = "unknown"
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
                hingeSide="end" if hinge == "end" else "start",
                isMainEntrance=is_main,
                dimensionSource=scale_info.source if scale_info.verified else "estimated",
                confidence=conf,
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
            return d_obj
        else:
            adj_type = _nearest_room_type(mid_pt, rooms)
            sill, win_h = _window_dimensions_for_room(adj_type, wall_height)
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
                confidence=conf,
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
            return None

    for rc in raw_candidates:
        w_obj = wall_map.get(rc.wall_id)
        if not w_obj:
            continue
        note = gemini_opening_notes.get(rc.id)
        kind = rc.kind
        if note and note.classificationCorrection in ("door", "window"):
            kind = note.classificationCorrection
        swing = rc.swing_direction
        if note and note.swingDirection in ("left_in", "right_in", "left_out", "right_out", "double", "sliding"):
            swing = note.swingDirection
        hinge = rc.hinge_side
        if note and note.hingeSide in ("start", "end"):
            hinge = note.hingeSide
        is_main = bool(note.isMainEntrance) if (note and note.isMainEntrance is not None) else rc.is_main_entrance
        add_opening_on_wall(w_obj, kind, rc.offset_px / ppm, rc.width_px / ppm, swing, hinge, is_main, rc.confidence)

    # Reconcile Gemini missingOpenings (snapping cleanly to nearest collinear wall)
    if gemini and gemini.missingOpenings:
        img_w = float(bp.metrics.processedWidth)
        img_h = float(bp.metrics.processedHeight)
        for mo in gemini.missingOpenings[:12]:
            if mo.kind not in ("door", "window"):
                continue
            pt_w = px_to_world((mo.xNorm / 1000.0) * img_w, (mo.yNorm / 1000.0) * img_h)
            want_h = mo.orientation.lower().startswith("h")
            best_w: Optional[Wall] = None
            best_dist = 0.75
            best_off = 0.0
            for w_obj in walls:
                w_is_h = abs(w_obj.end.z - w_obj.start.z) < abs(w_obj.end.x - w_obj.start.x)
                if w_is_h != want_h:
                    continue
                w_len = wall_lengths[w_obj.id]
                if w_len < 0.8:
                    continue
                ux, uz = (w_obj.end.x - w_obj.start.x) / w_len, (w_obj.end.z - w_obj.start.z) / w_len
                proj = (pt_w.x - w_obj.start.x) * ux + (pt_w.z - w_obj.start.z) * uz
                if proj < 0.1 or proj > w_len - 0.1:
                    continue
                px_on = w_obj.start.x + ux * proj
                pz_on = w_obj.start.z + uz * proj
                d = math.hypot(pt_w.x - px_on, pt_w.z - pz_on)
                if d < best_dist:
                    best_dist = d
                    best_w = w_obj
                    best_off = proj
            if best_w is not None:
                est_width = ((mo.widthNorm or 80.0) / 1000.0) * (img_w if want_h else img_h) / ppm
                if est_width < 0.75:
                    est_width = settings.default_door_width_meters if mo.kind == "door" else 1.2
                add_opening_on_wall(
                    best_w,
                    mo.kind,
                    best_off - est_width * 0.5,
                    est_width,
                    mo.swingDirection or "left_in",
                    mo.hingeSide or "start",
                    bool(mo.isMainEntrance),
                    0.66,
                )

    # Ensure at most one main entrance; if exterior door exists and none flagged, flag widest exterior door
    if doors and not any(d.isMainEntrance for d in doors):
        ext_doors = [d for d in doors if wall_map[d.wallId].isExterior]
        if ext_doors:
            ext_doors.sort(key=lambda d: d.width, reverse=True)
            ext_doors[0].isMainEntrance = True

    # Guarantee 100% room reachability: if any detected room cannot be reached by door from the main hub,
    # carve a clean intersection-free interior door on the shared boundary wall.
    if len(rooms) >= 2:
        def _room_edge_dist(px: float, pz: float, rm: Room) -> float:
            xs = [p.x for p in rm.polygon]
            zs = [p.z for p in rm.polygon]
            dx = max(min(xs) - px, 0.0, px - max(xs))
            dz = max(min(zs) - pz, 0.0, pz - max(zs))
            return math.hypot(dx, dz)

        def _connected_rooms() -> tuple[dict[str, set[str]], str]:
            adj: dict[str, set[str]] = {r.id: set() for r in rooms}
            for d in doors:
                w_obj = wall_map.get(d.wallId)
                if not w_obj or w_obj.isExterior:
                    continue
                reach = max(0.55, w_obj.thickness + 0.35)
                touching = [r.id for r in rooms if _room_edge_dist(d.position.x, d.position.z, r) <= reach]
                for i in range(len(touching)):
                    for j in range(i + 1, len(touching)):
                        adj[touching[i]].add(touching[j])
                        adj[touching[j]].add(touching[i])
            main_d = next((d for d in doors if d.isMainEntrance), None)
            if main_d:
                near = min(rooms, key=lambda r: _room_edge_dist(main_d.position.x, main_d.position.z, r))
                return adj, near.id
            hub = max(
                rooms,
                key=lambda r: (2 if r.type in ("living_room", "corridor", "dining_room") else 0, r.area),
            )
            return adj, hub.id

        added_access = 0
        for _ in range(len(rooms)):
            adj_map, root_id = _connected_rooms()
            visited: set[str] = set()
            q = [root_id]
            while q:
                cur = q.pop(0)
                if cur in visited:
                    continue
                visited.add(cur)
                for nb in adj_map.get(cur, ()):
                    if nb not in visited:
                        q.append(nb)

            unreached = [r for r in rooms if r.id not in visited]
            if not unreached:
                break

            placed_bridge = False
            best_candidate = None  # (score, wall, offset, width, swing)
            for u_room in unreached:
                uxs = [p.x for p in u_room.polygon]
                uzs = [p.z for p in u_room.polygon]
                umin_x, umax_x, umin_z, umax_z = min(uxs), max(uxs), min(uzs), max(uzs)

                for v_room in rooms:
                    if v_room.id not in visited:
                        continue
                    vxs = [p.x for p in v_room.polygon]
                    vzs = [p.z for p in v_room.polygon]
                    vmin_x, vmax_x, vmin_z, vmax_z = min(vxs), max(vxs), min(vzs), max(vzs)

                    for w_obj in walls:
                        if w_obj.isExterior:
                            continue
                        w_len = wall_lengths[w_obj.id]
                        if w_len < 0.9:
                            continue
                        is_h = abs(w_obj.end.z - w_obj.start.z) < abs(w_obj.end.x - w_obj.start.x)
                        ux = (w_obj.end.x - w_obj.start.x) / w_len
                        uz = (w_obj.end.z - w_obj.start.z) / w_len
                        if is_h:
                            wz = (w_obj.start.z + w_obj.end.z) * 0.5
                            if not ((abs(umax_z - wz) <= 0.45 and abs(vmin_z - wz) <= 0.45) or (abs(umin_z - wz) <= 0.45 and abs(vmax_z - wz) <= 0.45)):
                                continue
                            ov0 = max(umin_x, vmin_x)
                            ov1 = min(umax_x, vmax_x)
                        else:
                            wx = (w_obj.start.x + w_obj.end.x) * 0.5
                            if not ((abs(umax_x - wx) <= 0.45 and abs(vmin_x - wx) <= 0.45) or (abs(umin_x - wx) <= 0.45 and abs(vmax_x - wx) <= 0.45)):
                                continue
                            ov0 = max(umin_z, vmin_z)
                            ov1 = min(umax_z, vmax_z)

                        if ov1 - ov0 < 0.85:
                            continue
                        t0 = ((ov0 - (w_obj.start.x if is_h else w_obj.start.z)) * (ux if is_h else uz))
                        t1 = ((ov1 - (w_obj.start.x if is_h else w_obj.start.z)) * (ux if is_h else uz))
                        s_lo, s_hi = min(t0, t1), max(t0, t1)
                        for b0, b1 in free_bays_on_wall(w_obj.id):
                            c0, c1 = max(b0, s_lo), min(b1, s_hi)
                            if c1 - c0 >= 0.78:
                                door_w = min(settings.default_door_width_meters, c1 - c0)
                                off = (c0 + c1 - door_w) * 0.5
                                hub_bonus = 2.0 if v_room.type in ("living_room", "corridor", "dining_room") else 0.0
                                score = hub_bonus + (c1 - c0)
                                if best_candidate is None or score > best_candidate[0]:
                                    best_candidate = (score, w_obj, off, door_w, "left_in")

            if best_candidate:
                _, cw, coff, cwidth, cswing = best_candidate
                if add_opening_on_wall(cw, "door", coff, cwidth, cswing, "start", False, 0.70):
                    added_access += 1
                    placed_bridge = True
            if not placed_bridge:
                break

        if added_access > 0:
            warnings.append(
                WarningItem(
                    code="ACCESSIBILITY_DOOR_ADDED",
                    severity="info",
                    message=(
                        f"Added {added_access} clearance-safe interior access door(s) along shared walls so every "
                        "room in the house can be reached in the walkthrough."
                    ),
                )
            )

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
    overall_conf = round(max(0.15, min(0.96 if scale_info.verified else 0.68, base_conf * 0.6 + scale_info.confidence * 0.4)), 2)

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
