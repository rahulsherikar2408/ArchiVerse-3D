from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Literal, Optional

import cv2
import numpy as np

from app.preprocessing.preprocessor import PreprocessedBlueprint


@dataclass
class RawWallSegment:
    id: str
    orientation: Literal["H", "V", "A"]
    x1: float
    y1: float
    x2: float
    y2: float
    thickness_px: float
    is_exterior: bool = False
    confidence: float = 0.78


@dataclass
class RawOpening:
    id: str
    wall_id: str
    kind: Literal["door", "window"]
    offset_px: float  # distance from wall (x1, y1) start to opening start
    width_px: float
    cx: float
    cy: float
    swing_direction: str = "unknown"
    hinge_side: str = "start"
    is_main_entrance: bool = False
    confidence: float = 0.68


@dataclass
class RawRoom:
    id: str
    polygon_px: list[tuple[float, float]]
    bbox_px: tuple[int, int, int, int]  # x, y, w, h
    centroid_px: tuple[float, float]
    area_px: float
    confidence: float = 0.72


@dataclass
class RawStaircase:
    id: str
    x1: float
    y1: float
    x2: float
    y2: float
    width_px: float
    tread_count: int
    confidence: float = 0.6


@dataclass
class CVDetectionResult:
    walls: list[RawWallSegment] = field(default_factory=list)
    doors: list[RawOpening] = field(default_factory=list)
    windows: list[RawOpening] = field(default_factory=list)
    rooms: list[RawRoom] = field(default_factory=list)
    staircases: list[RawStaircase] = field(default_factory=list)
    building_bbox_px: tuple[int, int, int, int] = (0, 0, 100, 100)
    median_wall_thickness_px: float = 12.0
    exterior_wall_thickness_px: float = 16.0
    interior_wall_thickness_px: float = 10.0
    wall_mask: Optional[np.ndarray] = None
    notes: list[str] = field(default_factory=list)


def _extract_solid_and_double_walls(bp: PreprocessedBlueprint) -> tuple[np.ndarray, float, float, str]:
    """
    Build a binary wall mask capturing both solid-filled CAD walls AND double-line hollow walls,
    rejecting thin dimension lines, text, and furniture outlines.
    """
    binary = bp.binary_ink
    h, w = binary.shape[:2]
    min_dim = min(h, w)

    # 1. Long horizontal & vertical strokes (kills text, arrows, arcs, small furniture)
    long_k = max(28, int(min_dim * 0.042))
    hk = cv2.getStructuringElement(cv2.MORPH_RECT, (long_k, 1))
    vk = cv2.getStructuringElement(cv2.MORPH_RECT, (1, long_k))
    h_long = cv2.morphologyEx(binary, cv2.MORPH_OPEN, hk)
    v_long = cv2.morphologyEx(binary, cv2.MORPH_OPEN, vk)

    # 2. Check for solid thick walls (stroke width >= ~4px)
    thick_t = max(4, int(min_dim * 0.0042))
    hk_solid = cv2.getStructuringElement(cv2.MORPH_RECT, (max(24, int(min_dim * 0.036)), thick_t))
    vk_solid = cv2.getStructuringElement(cv2.MORPH_RECT, (thick_t, max(24, int(min_dim * 0.036))))
    h_solid = cv2.morphologyEx(binary, cv2.MORPH_OPEN, hk_solid)
    v_solid = cv2.morphologyEx(binary, cv2.MORPH_OPEN, vk_solid)
    solid_union = cv2.bitwise_or(h_solid, v_solid)

    solid_px = int(np.count_nonzero(solid_union))
    long_px = int(np.count_nonzero(cv2.bitwise_or(h_long, v_long)))

    if solid_px >= max(1500, int(long_px * 0.28)):
        # Strong filled-wall floor plan — reject thin dimension lines cleanly!
        # Keep only horizontal/vertical spans that actually have thick ink support
        # Remove small stray blobs
        clean_k = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
        wall_mask = cv2.morphologyEx(solid_union, cv2.MORPH_OPEN, clean_k)
        # Filter tiny fragments
        wall_mask = _filter_small_components(wall_mask, min_area=max(120, int(min_dim * 0.16)))
        mode = "solid_walls"
    else:
        # Hollow double-line CAD plan: pair parallel strong H or V lines within wall-thickness range
        h_double = _pair_parallel_lines(h_long, axis="H", min_gap=3, max_gap=max(18, int(min_dim * 0.022)))
        v_double = _pair_parallel_lines(v_long, axis="V", min_gap=3, max_gap=max(18, int(min_dim * 0.022)))
        double_union = cv2.bitwise_or(h_double, v_double)
        if np.count_nonzero(double_union) > 1200:
            wall_mask = _filter_small_components(double_union, min_area=max(150, int(min_dim * 0.2)))
            mode = "double_line_walls"
        else:
            # Fallback: use long H/V strokes thickened slightly so sketches still reconstruct
            fallback = cv2.bitwise_or(h_long, v_long)
            fallback = cv2.dilate(fallback, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=1)
            wall_mask = _filter_small_components(fallback, min_area=max(120, int(min_dim * 0.15)))
            mode = "thin_stroke_fallback"

    # Measure perpendicular thicknesses along horizontal & vertical walls
    thicknesses = _measure_wall_thicknesses(wall_mask)
    if thicknesses:
        ext_t = float(np.percentile(thicknesses, 80))
        int_t = float(np.percentile(thicknesses, 35))
        ext_t = max(ext_t, int_t)
    else:
        ext_t = max(10.0, min_dim * 0.012)
        int_t = max(6.0, min_dim * 0.008)

    return wall_mask, round(ext_t, 2), round(int_t, 2), mode


def _pair_parallel_lines(line_mask: np.ndarray, axis: Literal["H", "V"], min_gap: int, max_gap: int) -> np.ndarray:
    """Fill between closely spaced parallel strokes (double-line hollow walls)."""
    h, w = line_mask.shape[:2]
    out = np.zeros_like(line_mask)
    if axis == "H":
        # Check vertical spacing at every column x where pairs of black runs exist within [min_gap, max_gap]
        for x in range(0, w, 1):
            col = line_mask[:, x]
            ys = np.where(col > 0)[0]
            if len(ys) < 2:
                continue
            # Collapse contiguous pixels to run centers
            splits = np.where(np.diff(ys) > 2)[0] + 1
            runs = np.split(ys, splits)
            centers = [(int(r[0]), int(r[-1])) for r in runs]
            for i in range(len(centers) - 1):
                gap = centers[i + 1][0] - centers[i][1]
                if min_gap <= gap <= max_gap:
                    out[centers[i][0] : centers[i + 1][1] + 1, x] = 255
        # Remove isolated narrow pairs (e.g., text or dimension bars)
        k = cv2.getStructuringElement(cv2.MORPH_RECT, (max(24, int(min(h, w) * 0.032)), 1))
        out = cv2.morphologyEx(out, cv2.MORPH_OPEN, k)
    else:
        for y in range(0, h, 1):
            row = line_mask[y, :]
            xs = np.where(row > 0)[0]
            if len(xs) < 2:
                continue
            splits = np.where(np.diff(xs) > 2)[0] + 1
            runs = np.split(xs, splits)
            centers = [(int(r[0]), int(r[-1])) for r in runs]
            for i in range(len(centers) - 1):
                gap = centers[i + 1][0] - centers[i][1]
                if min_gap <= gap <= max_gap:
                    out[y, centers[i][0] : centers[i + 1][1] + 1] = 255
        k = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(24, int(min(h, w) * 0.032))))
        out = cv2.morphologyEx(out, cv2.MORPH_OPEN, k)
    return out


def _filter_small_components(mask: np.ndarray, min_area: int) -> np.ndarray:
    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    out = np.zeros_like(mask)
    for i in range(1, num):
        if stats[i, cv2.CC_STAT_AREA] >= min_area:
            out[labels == i] = 255
    return out


def _measure_wall_thicknesses(wall_mask: np.ndarray) -> list[float]:
    h, w = wall_mask.shape[:2]
    max_t = max(40, int(min(h, w) * 0.045))
    samples: list[float] = []
    step = max(8, min(h, w) // 80)

    # Vertical slices measure horizontal wall thicknesses
    for x in range(step // 2, w, step):
        col = wall_mask[:, x]
        ys = np.where(col > 0)[0]
        if len(ys) == 0:
            continue
        splits = np.where(np.diff(ys) > 1)[0] + 1
        for run in np.split(ys, splits):
            t = len(run)
            if 3 <= t <= max_t:
                samples.append(float(t))

    # Horizontal slices measure vertical wall thicknesses
    for y in range(step // 2, h, step):
        row = wall_mask[y, :]
        xs = np.where(row > 0)[0]
        if len(xs) == 0:
            continue
        splits = np.where(np.diff(xs) > 1)[0] + 1
        for run in np.split(xs, splits):
            t = len(run)
            if 3 <= t <= max_t:
                samples.append(float(t))

    return samples


def _extract_orthogonal_strips(
    wall_mask: np.ndarray,
    axis: Literal["H", "V"],
    max_thickness: float,
    min_length: float,
) -> list[tuple[float, float, float, float, float]]:
    """
    Extract horizontal or vertical wall strips as (x1, y1, x2, y2, thickness_px).
    Splits wall mask strictly into dominant axial strips so wall intersections never swallow segments.
    """
    h, w = wall_mask.shape[:2]
    klen = max(24, int(min_length))
    if axis == "H":
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (klen, 1))
    else:
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, klen))
    axial = cv2.morphologyEx(wall_mask, cv2.MORPH_OPEN, kernel)

    num, labels, stats, _ = cv2.connectedComponentsWithStats(axial, connectivity=8)
    raw_strips: list[tuple[float, float, float, float, float]] = []

    for i in range(1, num):
        x, y, bw, bh, area = stats[i]
        if axis == "H":
            if bw < min_length or bh > max_thickness * 2.2:
                continue
            # Compute actual median y centerline and thickness from pixels of this component
            comp = (labels[y : y + bh, x : x + bw] == i)
            col_counts = comp.sum(axis=0)
            valid_cols = col_counts > 0
            if not np.any(valid_cols):
                continue
            thickness = float(np.median(col_counts[valid_cols]))
            if thickness > max_thickness * 1.9 or thickness < 2:
                continue
            y_indices = np.arange(bh)[:, None]
            ys_mean = (y_indices * comp).sum(axis=0)[valid_cols] / col_counts[valid_cols]
            cy = y + float(np.median(ys_mean))
            raw_strips.append((float(x), cy, float(x + bw), cy, thickness))
        else:
            if bh < min_length or bw > max_thickness * 2.2:
                continue
            comp = (labels[y : y + bh, x : x + bw] == i)
            row_counts = comp.sum(axis=1)
            valid_rows = row_counts > 0
            if not np.any(valid_rows):
                continue
            thickness = float(np.median(row_counts[valid_rows]))
            if thickness > max_thickness * 1.9 or thickness < 2:
                continue
            x_indices = np.arange(bw)[None, :]
            xs_mean = (x_indices * comp).sum(axis=1)[valid_rows] / row_counts[valid_rows]
            cx = x + float(np.median(xs_mean))
            raw_strips.append((cx, float(y), cx, float(y + bh), thickness))

    return raw_strips


def _merge_collinear_strips_and_find_gaps(
    strips: list[tuple[float, float, float, float, float]],
    axis: Literal["H", "V"],
    axis_tol: float,
    max_gap_px: float,
) -> tuple[list[tuple[float, float, float, float, float]], list[tuple[int, float, float]]]:
    """
    Merge collinear wall fragments broken by door/window openings into continuous topological walls,
    recording every gap `(wall_idx, gap_start_offset, gap_end_offset)` along the merged wall!
    """
    if not strips:
        return [], []

    # Sort by transverse axis coord then start coord
    if axis == "H":
        sorted_s = sorted(strips, key=lambda s: (s[1], s[0]))
    else:
        sorted_s = sorted(strips, key=lambda s: (s[0], s[1]))

    groups: list[list[tuple[float, float, float, float, float]]] = []
    for s in sorted_s:
        coord = s[1] if axis == "H" else s[0]
        placed = False
        for g in groups:
            g_coord = float(np.median([item[1] if axis == "H" else item[0] for item in g]))
            if abs(coord - g_coord) <= axis_tol:
                g.append(s)
                placed = True
                break
        if not placed:
            groups.append([s])

    merged_walls: list[tuple[float, float, float, float, float]] = []
    gaps: list[tuple[int, float, float]] = []

    for g in groups:
        # Sort along the wall's primary axis
        if axis == "H":
            g.sort(key=lambda item: item[0])
            coord = float(np.median([item[1] for item in g]))
            spans = [(item[0], item[2], item[4]) for item in g]
        else:
            g.sort(key=lambda item: item[1])
            coord = float(np.median([item[0] for item in g]))
            spans = [(item[1], item[3], item[4]) for item in g]

        # Collapse overlapping spans first
        cur_s, cur_e, cur_t_list = spans[0][0], spans[0][1], [spans[0][2]]
        clean_spans: list[tuple[float, float, float]] = []
        for s_start, s_end, s_t in spans[1:]:
            if s_start <= cur_e + 6.0:
                cur_e = max(cur_e, s_end)
                cur_t_list.append(s_t)
            else:
                clean_spans.append((cur_s, cur_e, float(np.median(cur_t_list))))
                cur_s, cur_e, cur_t_list = s_start, s_end, [s_t]
        clean_spans.append((cur_s, cur_e, float(np.median(cur_t_list))))

        # Merge across door/window-sized gaps, recording gaps for opening classification
        chain = [clean_spans[0]]
        for nxt in clean_spans[1:]:
            gap_len = nxt[0] - chain[-1][1]
            if gap_len <= max_gap_px:
                chain.append(nxt)
            else:
                w_idx = len(merged_walls)
                wall_start = chain[0][0]
                wall_end = chain[-1][1]
                thickness = float(np.median([c[2] for c in chain]))
                if axis == "H":
                    merged_walls.append((wall_start, coord, wall_end, coord, thickness))
                else:
                    merged_walls.append((coord, wall_start, coord, wall_end, thickness))
                for k in range(len(chain) - 1):
                    g0 = chain[k][1] - wall_start
                    g1 = chain[k + 1][0] - wall_start
                    if g1 - g0 >= 14.0:
                        gaps.append((w_idx, g0, g1))
                chain = [nxt]

        w_idx = len(merged_walls)
        wall_start = chain[0][0]
        wall_end = chain[-1][1]
        thickness = float(np.median([c[2] for c in chain]))
        if axis == "H":
            merged_walls.append((wall_start, coord, wall_end, coord, thickness))
        else:
            merged_walls.append((coord, wall_start, coord, wall_end, thickness))
        for k in range(len(chain) - 1):
            g0 = chain[k][1] - wall_start
            g1 = chain[k + 1][0] - wall_start
            if g1 - g0 >= 14.0:
                gaps.append((w_idx, g0, g1))

    return merged_walls, gaps


def _classify_gap_and_swing(
    wall: RawWallSegment,
    g_start_px: float,
    g_end_px: float,
    binary_ink: np.ndarray,
    color_bgr: np.ndarray,
) -> tuple[Literal["door", "window"], str, str, float]:
    """
    Distinguish window glazing lines inside a wall gap from door openings (and detect swing arcs!).
    Returns (kind, swing_direction, hinge_side, confidence).
    """
    h, w = binary_ink.shape[:2]
    gap_w = g_end_px - g_start_px
    t = max(6.0, wall.thickness_px)

    if wall.orientation == "H":
        x0 = max(0, int(round(wall.x1 + g_start_px)) + 2)
        x1 = min(w, int(round(wall.x1 + g_end_px)) - 2)
        yc = int(round(wall.y1))
        half_t = max(4, int(round(t * 0.65)))
        y0 = max(0, yc - half_t)
        y1 = min(h, yc + half_t)
        roi = binary_ink[y0:y1, x0:x1]
        color_roi = color_bgr[y0:y1, x0:x1]
        if roi.size == 0 or roi.shape[1] < 6:
            return "door", "unknown", "start", 0.55

        # Window indicator 1: continuous parallel horizontal glazing/sill lines spanning most of the gap
        row_density = np.mean(roi > 0, axis=1)
        continuous_lines = int(np.sum(row_density > 0.55))
        # Window indicator 2: bluish/cyan tint inside glazing gap (common in CAD floor plans)
        b_mean = float(np.mean(color_roi[:, :, 0]))
        r_mean = float(np.mean(color_roi[:, :, 2]))
        has_glazing_tint = (b_mean - r_mean) > 18.0

        # Group contiguous bright rows as distinct parallel lines
        line_rows = np.where(row_density > 0.48)[0]
        distinct_lines = 0
        if len(line_rows) > 0:
            splits = np.where(np.diff(line_rows) > 2)[0] + 1
            distinct_lines = len(np.split(line_rows, splits))

        if (distinct_lines >= 2) or (continuous_lines >= 2 and wall.is_exterior and has_glazing_tint) or (has_glazing_tint and wall.is_exterior):
            return "window", "unknown", "start", 0.82 if distinct_lines >= 2 else 0.72

        # Otherwise check adjacent areas above/below wall for door swing arc ink
        pad = int(max(20, min(gap_w * 1.05, 180)))
        above = binary_ink[max(0, yc - pad) : max(0, yc - int(t * 0.6)), x0:x1]
        below = binary_ink[min(h, yc + int(t * 0.6)) : min(h, yc + pad), x0:x1]
        above_ink = float(np.mean(above > 0)) if above.size else 0.0
        below_ink = float(np.mean(below > 0)) if below.size else 0.0

        # Determine hinge side by checking which jamb edge has higher adjacent leaf/arc density
        mid_x = max(1, (x1 - x0) // 2)
        side = "above" if above_ink >= below_ink else "below"
        patch = above if side == "above" else below
        hinge = "start"
        if patch.size and patch.shape[1] >= 4:
            left_d = float(np.mean(patch[:, :mid_x] > 0))
            right_d = float(np.mean(patch[:, mid_x:] > 0))
            hinge = "start" if left_d >= right_d else "end"

        swing = "left_in" if (hinge == "start" and side == "below") else (
            "right_in" if (hinge == "end" and side == "below") else (
                "left_out" if hinge == "start" else "right_out"
            )
        )
        # Exterior very wide gap with 2+ lines or zero arc near edge could still be a fixed window
        if wall.is_exterior and max(above_ink, below_ink) < 0.015 and distinct_lines >= 1:
            return "window", "unknown", "start", 0.66
        conf = 0.82 if max(above_ink, below_ink) > 0.03 else 0.62
        return "door", swing, hinge, conf

    else:
        y0 = max(0, int(round(wall.y1 + g_start_px)) + 2)
        y1 = min(h, int(round(wall.y1 + g_end_px)) - 2)
        xc = int(round(wall.x1))
        half_t = max(4, int(round(t * 0.65)))
        x0 = max(0, xc - half_t)
        x1 = min(w, xc + half_t)
        roi = binary_ink[y0:y1, x0:x1]
        color_roi = color_bgr[y0:y1, x0:x1]
        if roi.size == 0 or roi.shape[0] < 6:
            return "door", "unknown", "start", 0.55

        col_density = np.mean(roi > 0, axis=0)
        continuous_lines = int(np.sum(col_density > 0.55))
        b_mean = float(np.mean(color_roi[:, :, 0]))
        r_mean = float(np.mean(color_roi[:, :, 2]))
        has_glazing_tint = (b_mean - r_mean) > 18.0

        line_cols = np.where(col_density > 0.48)[0]
        distinct_lines = 0
        if len(line_cols) > 0:
            splits = np.where(np.diff(line_cols) > 2)[0] + 1
            distinct_lines = len(np.split(line_cols, splits))

        if (distinct_lines >= 2) or (continuous_lines >= 2 and wall.is_exterior and has_glazing_tint) or (has_glazing_tint and wall.is_exterior):
            return "window", "unknown", "start", 0.82 if distinct_lines >= 2 else 0.72

        pad = int(max(20, min(gap_w * 1.05, 180)))
        left = binary_ink[y0:y1, max(0, xc - pad) : max(0, xc - int(t * 0.6))]
        right = binary_ink[y0:y1, min(w, xc + int(t * 0.6)) : min(w, xc + pad)]
        left_ink = float(np.mean(left > 0)) if left.size else 0.0
        right_ink = float(np.mean(right > 0)) if right.size else 0.0

        mid_y = max(1, (y1 - y0) // 2)
        side = "left" if left_ink >= right_ink else "right"
        patch = left if side == "left" else right
        hinge = "start"
        if patch.size and patch.shape[0] >= 4:
            top_d = float(np.mean(patch[:mid_y, :] > 0))
            bot_d = float(np.mean(patch[mid_y:, :] > 0))
            hinge = "start" if top_d >= bot_d else "end"

        swing = "left_in" if (hinge == "start" and side == "right") else (
            "right_in" if (hinge == "end" and side == "right") else (
                "left_out" if hinge == "start" else "right_out"
            )
        )
        if wall.is_exterior and max(left_ink, right_ink) < 0.015 and distinct_lines >= 1:
            return "window", "unknown", "start", 0.66
        conf = 0.82 if max(left_ink, right_ink) > 0.03 else 0.62
        return "door", swing, hinge, conf


def _orthogonalize_polygon(pts: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if len(pts) < 4:
        return pts
    out = [list(p) for p in pts]
    for i in range(len(out)):
        x1, y1 = out[i]
        x2, y2 = out[(i + 1) % len(out)]
        if abs(y2 - y1) < 8:
            avg = (y1 + y2) * 0.5
            out[i][1] = avg
            out[(i + 1) % len(out)][1] = avg
        elif abs(x2 - x1) < 8:
            avg = (x1 + x2) * 0.5
            out[i][0] = avg
            out[(i + 1) % len(out)][0] = avg
    return [(float(p[0]), float(p[1])) for p in out]


def _detect_rooms(
    walls: list[RawWallSegment],
    img_shape: tuple[int, int],
    max_gap_px: float,
) -> tuple[list[RawRoom], tuple[int, int, int, int]]:
    """
    Reconstruct closed interior room polygons by rasterizing topological walls (with openings bridged!),
    flood-filling the exterior from image corners, and extracting connected interior compartments.
    """
    h, w = img_shape
    if not walls:
        return [], (0, 0, w, h)

    barrier = np.zeros((h, w), dtype=np.uint8)
    xs_all: list[float] = []
    ys_all: list[float] = []
    for wl in walls:
        t = max(6, int(round(wl.thickness_px)))
        cv2.line(barrier, (int(round(wl.x1)), int(round(wl.y1))), (int(round(wl.x2)), int(round(wl.y2))), 255, t)
        xs_all.extend([wl.x1, wl.x2])
        ys_all.extend([wl.y1, wl.y2])

    # Small closing seals tiny corner mismatches between perpendicular walls
    close_k = cv2.getStructuringElement(cv2.MORPH_RECT, (11, 11))
    barrier_closed = cv2.morphologyEx(barrier, cv2.MORPH_CLOSE, close_k)

    # Bounding box strictly around structural walls
    bx1 = max(0, int(math.floor(min(xs_all))))
    by1 = max(0, int(math.floor(min(ys_all))))
    bx2 = min(w, int(math.ceil(max(xs_all))))
    by2 = min(h, int(math.ceil(max(ys_all))))
    bbox_area = max(1, (bx2 - bx1) * (by2 - by1))

    # Flood fill background from (0,0) on a padded frame
    padded = np.zeros((h + 4, w + 4), dtype=np.uint8)
    padded[2 : h + 2, 2 : w + 2] = barrier_closed
    ff_mask = np.zeros((h + 6, w + 6), dtype=np.uint8)
    free_space = cv2.bitwise_not(padded)
    cv2.floodFill(free_space, ff_mask, (0, 0), 128)

    # Pixels still equal to 255 are enclosed interior spaces!
    interior = np.where(free_space[2 : h + 2, 2 : w + 2] == 255, 255, 0).astype(np.uint8)

    num, labels, stats, centroids = cv2.connectedComponentsWithStats(interior, connectivity=4)
    rooms: list[RawRoom] = []
    min_room_area = max(900.0, bbox_area * 0.022)

    room_idx = 1
    for i in range(1, num):
        area = float(stats[i, cv2.CC_STAT_AREA])
        if area < min_room_area:
            continue
        rx, ry, rw, rh = (
            int(stats[i, cv2.CC_STAT_LEFT]),
            int(stats[i, cv2.CC_STAT_TOP]),
            int(stats[i, cv2.CC_STAT_WIDTH]),
            int(stats[i, cv2.CC_STAT_HEIGHT]),
        )
        # Skip degenerate ultra-thin strips
        if min(rw, rh) < 28:
            continue
        comp_mask = np.where(labels == i, 255, 0).astype(np.uint8)
        contours, _ = cv2.findContours(comp_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        cnt = max(contours, key=cv2.contourArea)
        epsilon = max(4.0, 0.015 * cv2.arcLength(cnt, True))
        approx = cv2.approxPolyDP(cnt, epsilon, True)
        pts = [(float(p[0][0]), float(p[0][1])) for p in approx]
        pts = _orthogonalize_polygon(pts)
        if len(pts) < 3:
            pts = [
                (float(rx), float(ry)),
                (float(rx + rw), float(ry)),
                (float(rx + rw), float(ry + rh)),
                (float(rx), float(ry + rh)),
            ]

        cx, cy = float(centroids[i][0]), float(centroids[i][1])
        # Compute fill ratio for confidence (rectangular rooms close to 1.0)
        fill_ratio = min(1.0, area / max(1.0, float(rw * rh)))
        conf = round(min(0.92, 0.58 + fill_ratio * 0.3), 2)
        rooms.append(
            RawRoom(
                id=f"room_{room_idx}",
                polygon_px=pts,
                bbox_px=(rx, ry, rw, rh),
                centroid_px=(cx, cy),
                area_px=area,
                confidence=conf,
            )
        )
        room_idx += 1

    return rooms, (bx1, by1, bx2 - bx1, by2 - by1)


def _detect_staircases(binary_ink: np.ndarray, wall_mask: np.ndarray, rooms: list[RawRoom]) -> list[RawStaircase]:
    """Detect groups of >= 5 evenly-spaced parallel thin lines inside rooms (stair treads)."""
    # Remove thick walls so only thin stair treads remain
    thin = cv2.bitwise_and(binary_ink, cv2.bitwise_not(cv2.dilate(wall_mask, np.ones((5, 5), np.uint8))))
    h, w = thin.shape[:2]
    lines = cv2.HoughLinesP(thin, 1, np.pi / 180, threshold=45, minLineLength=max(24, int(min(h, w) * 0.025)), maxLineGap=4)
    if lines is None or len(lines) < 5:
        return []

    h_segs: list[tuple[float, float, float]] = []  # (y, x1, x2)
    v_segs: list[tuple[float, float, float]] = []  # (x, y1, y2)
    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        dx, dy = abs(x2 - x1), abs(y2 - y1)
        if dy <= 3 and dx >= 25:
            h_segs.append(((y1 + y2) * 0.5, float(min(x1, x2)), float(max(x1, x2))))
        elif dx <= 3 and dy >= 25:
            v_segs.append(((x1 + x2) * 0.5, float(min(y1, y2)), float(max(y1, y2))))

    def find_clusters(segs, horiz: bool) -> list[RawStaircase]:
        found: list[RawStaircase] = []
        segs.sort(key=lambda s: s[0])
        cluster: list[tuple[float, float, float]] = []
        for s in segs:
            if not cluster:
                cluster = [s]
                continue
            prev = cluster[-1]
            pos_diff = s[0] - prev[0]
            overlap = min(s[2], prev[2]) - max(s[1], prev[1])
            width = max(1.0, min(s[2] - s[1], prev[2] - prev[1]))
            if 6.0 <= pos_diff <= 48.0 and overlap / width >= 0.72:
                cluster.append(s)
            elif pos_diff < 5.0:
                continue
            else:
                if len(cluster) >= 6:
                    spacings = [cluster[k + 1][0] - cluster[k][0] for k in range(len(cluster) - 1)]
                    std = float(np.std(spacings))
                    mean = float(np.mean(spacings))
                    if mean > 0 and (std / mean) < 0.25:
                        a0 = float(np.median([c[1] for c in cluster]))
                        a1 = float(np.median([c[2] for c in cluster]))
                        if horiz:
                            found.append(RawStaircase(f"stair_{len(found)+1}", (a0+a1)/2, cluster[0][0], (a0+a1)/2, cluster[-1][0], a1-a0, len(cluster), 0.72))
                        else:
                            found.append(RawStaircase(f"stair_{len(found)+1}", cluster[0][0], (a0+a1)/2, cluster[-1][0], (a0+a1)/2, a1-a0, len(cluster), 0.72))
                cluster = [s]
        if len(cluster) >= 6:
            spacings = [cluster[k + 1][0] - cluster[k][0] for k in range(len(cluster) - 1)]
            std = float(np.std(spacings))
            mean = float(np.mean(spacings))
            if mean > 0 and (std / mean) < 0.25:
                a0 = float(np.median([c[1] for c in cluster]))
                a1 = float(np.median([c[2] for c in cluster]))
                if horiz:
                    found.append(RawStaircase(f"stair_{len(found)+1}", (a0+a1)/2, cluster[0][0], (a0+a1)/2, cluster[-1][0], a1-a0, len(cluster), 0.72))
                else:
                    found.append(RawStaircase(f"stair_{len(found)+1}", cluster[0][0], (a0+a1)/2, cluster[-1][0], (a0+a1)/2, a1-a0, len(cluster), 0.72))
        return found

    return find_clusters(h_segs, True) + find_clusters(v_segs, False)


def _snap_endpoints_to_orthogonal_walls(walls: list[RawWallSegment], snap_tol: float = 18.0) -> None:
    """Snap nearby H/V wall endpoints to perpendicular wall centerlines so corners meet cleanly."""
    h_walls = [wl for wl in walls if wl.orientation == "H"]
    v_walls = [wl for wl in walls if wl.orientation == "V"]

    for hw in h_walls:
        for vw in v_walls:
            # Check intersection neighborhood
            if (vw.y1 - snap_tol) <= hw.y1 <= (vw.y2 + snap_tol):
                if abs(hw.x1 - vw.x1) <= snap_tol:
                    hw.x1 = vw.x1
                if abs(hw.x2 - vw.x1) <= snap_tol:
                    hw.x2 = vw.x1
            if (hw.x1 - snap_tol) <= vw.x1 <= (hw.x2 + snap_tol):
                if abs(vw.y1 - hw.y1) <= snap_tol:
                    vw.y1 = hw.y1
                if abs(vw.y2 - hw.y1) <= snap_tol:
                    vw.y2 = hw.y1


def run_cv_detection(bp: PreprocessedBlueprint) -> CVDetectionResult:
    h, w = bp.binary_ink.shape[:2]
    min_dim = min(h, w)
    notes: list[str] = []

    wall_mask, ext_t, int_t, wall_mode = _extract_solid_and_double_walls(bp)
    notes.append(f"Wall extraction mode: {wall_mode} (ext~{ext_t:.1f}px, int~{int_t:.1f}px)")

    min_wall_len = max(32.0, min_dim * 0.045)
    # Gap limit covers wide windows and double doors without joining unconnected rooms
    max_gap_px = max(75.0, min(min_dim * 0.19, ext_t * 16.0))
    axis_tol = max(12.0, ext_t * 1.15)

    h_strips = _extract_orthogonal_strips(wall_mask, "H", max_thickness=max(26.0, ext_t * 1.4), min_length=min_wall_len)
    v_strips = _extract_orthogonal_strips(wall_mask, "V", max_thickness=max(26.0, ext_t * 1.4), min_length=min_wall_len)

    h_merged, h_gaps = _merge_collinear_strips_and_find_gaps(h_strips, "H", axis_tol=axis_tol, max_gap_px=max_gap_px)
    v_merged, v_gaps = _merge_collinear_strips_and_find_gaps(v_strips, "V", axis_tol=axis_tol, max_gap_px=max_gap_px)

    walls: list[RawWallSegment] = []
    h_idx_map: dict[int, RawWallSegment] = {}
    v_idx_map: dict[int, RawWallSegment] = {}

    for i, (x1, y1, x2, y2, t) in enumerate(h_merged):
        wl = RawWallSegment(id=f"wall_h{i+1}", orientation="H", x1=x1, y1=y1, x2=x2, y2=y2, thickness_px=t, confidence=0.84)
        walls.append(wl)
        h_idx_map[i] = wl
    for i, (x1, y1, x2, y2, t) in enumerate(v_merged):
        wl = RawWallSegment(id=f"wall_v{i+1}", orientation="V", x1=x1, y1=y1, x2=x2, y2=y2, thickness_px=t, confidence=0.84)
        walls.append(wl)
        v_idx_map[i] = wl

    # Track original wall start before corner snapping so gap offsets remain exact
    orig_starts: dict[str, tuple[float, float]] = {wl.id: (wl.x1, wl.y1) for wl in walls}

    if walls:
        xs = [p for wl in walls for p in (wl.x1, wl.x2)]
        ys = [p for wl in walls for p in (wl.y1, wl.y2)]
        min_x, max_x, min_y, max_y = min(xs), max(xs), min(ys), max(ys)
        ext_tol = max(20.0, ext_t * 2.2)
        for wl in walls:
            if wl.orientation == "H":
                wl.is_exterior = abs(wl.y1 - min_y) <= ext_tol or abs(wl.y1 - max_y) <= ext_tol
            else:
                wl.is_exterior = abs(wl.x1 - min_x) <= ext_tol or abs(wl.x1 - max_x) <= ext_tol
            # Thicker walls near outer shell reinforce exterior classification
            if not wl.is_exterior and ext_t > int_t * 1.28 and wl.thickness_px >= (ext_t + int_t) * 0.52:
                # Only if close to footprint perimeter
                if wl.orientation == "H" and (abs(wl.y1 - min_y) <= (max_y - min_y) * 0.08 or abs(wl.y1 - max_y) <= (max_y - min_y) * 0.08):
                    wl.is_exterior = True
                elif wl.orientation == "V" and (abs(wl.x1 - min_x) <= (max_x - min_x) * 0.08 or abs(wl.x1 - max_x) <= (max_x - min_x) * 0.08):
                    wl.is_exterior = True

    _snap_endpoints_to_orthogonal_walls(walls, snap_tol=max(16.0, ext_t * 1.6))

    doors: list[RawOpening] = []
    windows: list[RawOpening] = []

    def process_gaps(gap_list: list[tuple[int, float, float]], idx_map: dict[int, RawWallSegment]):
        for local_idx, g0, g1 in gap_list:
            wl = idx_map[local_idx]
            orig_x1, orig_y1 = orig_starts[wl.id]
            # Convert gap coordinates relative to snapped wall start
            if wl.orientation == "H":
                delta = orig_x1 - wl.x1
                adj_g0 = g0 + delta
                adj_g1 = g1 + delta
                wall_len = wl.x2 - wl.x1
                cx = wl.x1 + (adj_g0 + adj_g1) * 0.5
                cy = wl.y1
            else:
                delta = orig_y1 - wl.y1
                adj_g0 = g0 + delta
                adj_g1 = g1 + delta
                wall_len = wl.y2 - wl.y1
                cx = wl.x1
                cy = wl.y1 + (adj_g0 + adj_g1) * 0.5

            gap_w = adj_g1 - adj_g0
            if gap_w < max(16.0, ext_t * 1.1) or adj_g0 < 4.0 or adj_g1 > wall_len - 4.0:
                continue

            kind, swing, hinge, conf = _classify_gap_and_swing(wl, adj_g0, adj_g1, bp.binary_ink, bp.color_bgr)
            if kind == "window":
                windows.append(
                    RawOpening(
                        id=f"win_{len(windows)+1}",
                        wall_id=wl.id,
                        kind="window",
                        offset_px=adj_g0,
                        width_px=gap_w,
                        cx=cx,
                        cy=cy,
                        confidence=conf,
                    )
                )
            else:
                doors.append(
                    RawOpening(
                        id=f"door_{len(doors)+1}",
                        wall_id=wl.id,
                        kind="door",
                        offset_px=adj_g0,
                        width_px=gap_w,
                        cx=cx,
                        cy=cy,
                        swing_direction=swing,
                        hinge_side=hinge,
                        is_main_entrance=False,
                        confidence=conf,
                    )
                )

    process_gaps(h_gaps, h_idx_map)
    process_gaps(v_gaps, v_idx_map)

    # Mark likely main entrance (exterior door, preferring widest / lowest-side exterior door)
    ext_doors = [d for d in doors if any(wl.id == d.wall_id and wl.is_exterior for wl in walls)]
    if ext_doors:
        ext_doors.sort(key=lambda d: (d.width_px, d.cy), reverse=True)
        ext_doors[0].is_main_entrance = True

    rooms, bbox = _detect_rooms(walls, (h, w), max_gap_px=max_gap_px)
    staircases = _detect_staircases(bp.binary_ink, wall_mask, rooms)

    notes.append(
        f"Detected {len(walls)} walls ({sum(1 for x in walls if x.is_exterior)} ext), "
        f"{len(rooms)} rooms, {len(doors)} doors, {len(windows)} windows, {len(staircases)} staircases"
    )

    return CVDetectionResult(
        walls=walls,
        doors=doors,
        windows=windows,
        rooms=rooms,
        staircases=staircases,
        building_bbox_px=bbox,
        median_wall_thickness_px=round((ext_t + int_t) * 0.5, 2),
        exterior_wall_thickness_px=ext_t,
        interior_wall_thickness_px=int_t,
        wall_mask=wall_mask,
        notes=notes,
    )
