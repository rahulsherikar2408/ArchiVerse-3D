from __future__ import annotations

import math

from app.schemas.structural import Point2D, StructuralReconstruction, WarningItem


def _wall_length(start: Point2D, end: Point2D) -> float:
    return math.hypot(end.x - start.x, end.z - start.z)


def _point_to_segment_dist(px: float, pz: float, x1: float, z1: float, x2: float, z2: float) -> float:
    dx, dz = x2 - x1, z2 - z1
    l2 = dx * dx + dz * dz
    if l2 <= 1e-9:
        return math.hypot(px - x1, pz - z1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (pz - z1) * dz) / l2))
    proj_x, proj_z = x1 + t * dx, z1 + t * dz
    return math.hypot(px - proj_x, pz - proj_z)


def _point_in_poly(px: float, pz: float, poly: list[Point2D]) -> bool:
    inside = False
    n = len(poly)
    for i in range(n):
        j = (i - 1) % n
        xi, zi = poly[i].x, poly[i].z
        xj, zj = poly[j].x, poly[j].z
        intersect = ((zi > pz) != (zj > pz)) and (px < (xj - xi) * (pz - zi) / max(zj - zi, 1e-12 if zj >= zi else -1e-12) + xi)
        if intersect:
            inside = not inside
    return inside


def _estimate_polygon_overlap_ratio(poly_a: list[Point2D], poly_b: list[Point2D]) -> float:
    """Fast deterministic grid sampling overlap ratio relative to the smaller polygon bbox."""
    ax = [p.x for p in poly_a]
    az = [p.z for p in poly_a]
    bx = [p.x for p in poly_b]
    bz = [p.z for p in poly_b]
    ix0, ix1 = max(min(ax), min(bx)), min(max(ax), max(bx))
    iz0, iz1 = max(min(az), min(bz)), min(max(az), max(bz))
    if ix1 <= ix0 + 0.05 or iz1 <= iz0 + 0.05:
        return 0.0
    smaller_bbox_area = min((max(ax) - min(ax)) * (max(az) - min(az)), (max(bx) - min(bx)) * (max(bz) - min(bz)))
    if smaller_bbox_area <= 1e-6:
        return 0.0

    steps = 10
    hits = 0
    for i in range(steps):
        for j in range(steps):
            px = ix0 + (i + 0.5) / steps * (ix1 - ix0)
            pz = iz0 + (j + 0.5) / steps * (iz1 - iz0)
            if _point_in_poly(px, pz, poly_a) and _point_in_poly(px, pz, poly_b):
                hits += 1
    inter_area = (hits / float(steps * steps)) * (ix1 - ix0) * (iz1 - iz0)
    return inter_area / smaller_bbox_area


def validate_reconstruction(data: StructuralReconstruction) -> list[WarningItem]:
    """
    Validate geometry integrity, topological connectivity, openings alignment,
    room overlaps, scale validity, and architectural sanity.
    """
    warnings: list[WarningItem] = []

    # 1. Scale check
    if not math.isfinite(data.scale.pixelsPerMeter) or data.scale.pixelsPerMeter <= 0:
        warnings.append(
            WarningItem(
                code="INVALID_SCALE",
                severity="error",
                message="Invalid scale pixelsPerMeter value (must be finite and positive).",
            )
        )
    elif not data.scale.verified:
        warnings.append(
            WarningItem(
                code="UNVERIFIED_SCALE",
                severity="info",
                message=f"Scale source is '{data.scale.source}' (confidence {int(data.scale.confidence*100)}%). Measurements are marked as estimated.",
            )
        )

    # 2. Walls validation & connectivity
    wall_map = {}
    if not data.walls:
        warnings.append(
            WarningItem(
                code="NO_WALLS_DETECTED",
                severity="error",
                message="No wall segments were extracted from the blueprint.",
                suggestion="Verify that the uploaded image is a clear, high-contrast 2D floor plan.",
            )
        )

    for wl in data.walls:
        length = _wall_length(wl.start, wl.end)
        if not math.isfinite(length) or length < 0.15:
            warnings.append(
                WarningItem(
                    code="INVALID_WALL_LENGTH",
                    severity="error",
                    elementId=wl.id,
                    message=f"Wall {wl.id} has degenerate length ({length:.3f}m).",
                )
            )
            continue
        if wl.thickness <= 0.04 or wl.thickness > 1.2:
            warnings.append(
                WarningItem(
                    code="INVALID_WALL_THICKNESS",
                    severity="warning",
                    elementId=wl.id,
                    message=f"Wall {wl.id} thickness ({wl.thickness:.2f}m) falls outside normal residential bounds.",
                )
            )
        wall_map[wl.id] = wl

    # Check disconnected endpoints (tolerating T-junctions!)
    disconnect_tol = 0.45
    wall_list = list(wall_map.values())
    for wl in wall_list:
        for label, pt in (("start", wl.start), ("end", wl.end)):
            connected = False
            for other in wall_list:
                if other.id == wl.id:
                    continue
                if _point_to_segment_dist(pt.x, pt.z, other.start.x, other.start.z, other.end.x, other.end.z) <= disconnect_tol:
                    connected = True
                    break
            if not connected and len(wall_list) > 2:
                warnings.append(
                    WarningItem(
                        code="DISCONNECTED_WALL_ENDPOINT",
                        severity="warning",
                        elementId=wl.id,
                        message=f"Wall {wl.id} {label} endpoint appears disconnected from neighboring walls (> {disconnect_tol}m gap).",
                        suggestion="Check blueprint image for faded corners or wide gaps.",
                    )
                )

    # 3. Rooms validation & overlap checks
    for r in data.rooms:
        if len(r.polygon) < 3:
            warnings.append(
                WarningItem(
                    code="INVALID_ROOM_BOUNDARY",
                    severity="error",
                    elementId=r.id,
                    message=f"Room {r.id} has fewer than 3 polygon vertices.",
                )
            )
        elif r.area < 0.7:
            warnings.append(
                WarningItem(
                    code="TINY_ROOM_SLIVER",
                    severity="warning",
                    elementId=r.id,
                    message=f"Room '{r.name}' area is unusually small ({r.area:.2f} m²). It may be a shaft or artifact.",
                )
            )

    for i in range(len(data.rooms)):
        for j in range(i + 1, len(data.rooms)):
            ra, rb = data.rooms[i], data.rooms[j]
            if ra.floorId != rb.floorId:
                continue
            overlap = _estimate_polygon_overlap_ratio(ra.polygon, rb.polygon)
            if overlap > 0.18:
                warnings.append(
                    WarningItem(
                        code="OVERLAPPING_ROOMS",
                        severity="warning",
                        elementId=f"{ra.id},{rb.id}",
                        message=f"Rooms '{ra.name}' and '{rb.name}' overlap by ~{int(overlap*100)}%.",
                    )
                )

    # 4. Opening / Door / Window host validation
    opening_by_ref = {op.referenceId: op for op in data.openings if op.referenceId}
    for d in data.doors:
        wl = wall_map.get(d.wallId)
        if not wl:
            warnings.append(
                WarningItem(
                    code="DOOR_MISSING_WALL",
                    severity="error",
                    elementId=d.id,
                    message=f"Door {d.id} references unknown wall '{d.wallId}'.",
                )
            )
            continue
        w_len = _wall_length(wl.start, wl.end)
        if d.id not in opening_by_ref:
            warnings.append(
                WarningItem(
                    code="DOOR_WITHOUT_OPENING",
                    severity="error",
                    elementId=d.id,
                    message=f"Door {d.id} does not have a corresponding wall cutout opening.",
                )
            )
        if d.offsetAlongWall < -0.01 or (d.offsetAlongWall + d.width) > w_len + 0.01:
            warnings.append(
                WarningItem(
                    code="DOOR_OUTSIDE_WALL",
                    severity="error",
                    elementId=d.id,
                    message=f"Door {d.id} exceeds host wall {wl.id} length ({w_len:.2f}m).",
                )
            )

    for wn in data.windows:
        wl = wall_map.get(wn.wallId)
        if not wl:
            warnings.append(
                WarningItem(
                    code="WINDOW_MISSING_WALL",
                    severity="error",
                    elementId=wn.id,
                    message=f"Window {wn.id} references unknown wall '{wn.wallId}'.",
                )
            )
            continue
        w_len = _wall_length(wl.start, wl.end)
        if wn.offsetAlongWall < -0.01 or (wn.offsetAlongWall + wn.width) > w_len + 0.01:
            warnings.append(
                WarningItem(
                    code="WINDOW_OUTSIDE_WALL",
                    severity="error",
                    elementId=wn.id,
                    message=f"Window {wn.id} falls outside host wall {wl.id} bounds ({w_len:.2f}m).",
                )
            )
        if wn.sillHeight + wn.height > wl.height + 0.01:
            warnings.append(
                WarningItem(
                    code="WINDOW_EXCEEDS_WALL_HEIGHT",
                    severity="warning",
                    elementId=wn.id,
                    message=f"Window {wn.id} top exceeds host wall height ({wl.height:.2f}m).",
                )
            )

    if data.doors and not any(d.isMainEntrance for d in data.doors):
        warnings.append(
            WarningItem(
                code="NO_MAIN_ENTRANCE",
                severity="info",
                message="No exterior door was unambiguously flagged as the main entrance; defaulting walkthrough spawn to nearest room.",
            )
        )

    # Deduplicate identical (code, elementId, message)
    seen = set()
    unique: list[WarningItem] = []
    for w in warnings:
        key = (w.code, w.elementId, w.message)
        if key not in seen:
            seen.add(key)
            unique.append(w)
    return unique
