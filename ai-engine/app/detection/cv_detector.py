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


def _drop_isolated_legend_and_furniture_components(
    wall_mask: np.ndarray,
    binary_ink: np.ndarray,
    color_bgr: np.ndarray,
    min_dim: int,
) -> np.ndarray:
    """
    Remove detached Legend swatches (e.g., straight black 'Wall' sample bars in a sidebar),
    compass rose stems, and tiny disconnected straight bars that have NO perpendicular corner
    and NO glazing/window evidence connecting them to the building wall network.
    """
    h, w = wall_mask.shape[:2]
    num, labels, stats, _ = cv2.connectedComponentsWithStats(wall_mask, connectivity=8)
    if num <= 2:
        return wall_mask

    # Identify core structural components: L/T corners or large spans (at least ~3.5% of total wall ink)
    total_px = int(np.count_nonzero(wall_mask))
    if total_px <= 0:
        return wall_mask

    # Check if a component is a simple flat bar (aspect ratio >= 4.5, no corner turn)
    is_flat_bar: dict[int, bool] = {}
    for i in range(1, num):
        bw = int(stats[i, cv2.CC_STAT_WIDTH])
        bh = int(stats[i, cv2.CC_STAT_HEIGHT])
        area = int(stats[i, cv2.CC_STAT_AREA])
        bbox_fill = area / max(1.0, float(bw * bh))
        aspect = max(bw / max(1.0, bh), bh / max(1.0, bw))
        is_flat_bar[i] = (aspect >= 4.2 and bbox_fill > 0.72)

    # First pass: build core bounding box from cornered / major components (excludes flat legend bars)
    core_xs, core_ys = [], []
    for i in range(1, num):
        if not is_flat_bar[i] and int(stats[i, cv2.CC_STAT_AREA]) >= max(600, int(total_px * 0.025)):
            x, y, bw, bh = stats[i, :4]
            core_xs.extend([int(x), int(x + bw)])
            core_ys.extend([int(y), int(y + bh)])

    if not core_xs:
        return wall_mask

    cbx0, cbx1 = min(core_xs), max(core_xs)
    cby0, cby1 = min(core_ys), max(core_ys)
    pad = max(18, int(min_dim * 0.025))

    out = np.zeros_like(wall_mask)
    for i in range(1, num):
        x, y, bw, bh, area = (int(v) for v in stats[i])
        cx, cy = x + bw * 0.5, y + bh * 0.5
        inside_core = (cbx0 - pad) <= cx <= (cbx1 + pad) and (cby0 - pad) <= cy <= (cby1 + pad)
        if not is_flat_bar[i]:
            # Keep cornered structural wall piers (unless way outside main core & tiny)
            far_out = (x > cbx1 + pad * 2) or (x + bw < cbx0 - pad * 2) or (y > cby1 + pad * 2) or (y + bh < cby0 - pad * 2)
            if far_out and area < total_px * 0.06:
                continue
            out[labels == i] = 255
        else:
            # Flat bar: keep if inside main core, OR if it is a thick structural exterior pier
            # aligned within the core's perpendicular span (e.g. a kitchen bottom wall below an L-core).
            min_side = min(bw, bh)
            max_side = max(bw, bh)
            if not inside_core:
                is_horiz_bar = bw >= bh
                aligned_span = (
                    (is_horiz_bar and (cbx0 - pad) <= x and (x + bw) <= (cbx1 + pad) and y <= cby1 + int(min_dim * 0.25))
                    or (not is_horiz_bar and (cby0 - pad) <= y and (y + bh) <= (cby1 + pad) and x <= cbx1 + int(min_dim * 0.25))
                )
                is_wall_thick = min_side >= max(11, int(min_dim * 0.013))
                if not (aligned_span and is_wall_thick):
                    continue
            if max_side < min_dim * 0.14 and min_side < max(10, int(min_dim * 0.011)):
                continue
            out[labels == i] = 255

    return out


def _keep_dominant_building_cluster(wall_mask: np.ndarray, min_dim: int) -> np.ndarray:
    """
    Isolate the main connected architectural wall network by bridging wide window/door gaps
    and keeping only components belonging to the dominant house structure.
    """
    # Wide bridge handles large living-room windows (up to ~35% of shorter image edge)
    bridge_k = max(120, int(min_dim * 0.28))
    hk = cv2.getStructuringElement(cv2.MORPH_RECT, (bridge_k, 9))
    vk = cv2.getStructuringElement(cv2.MORPH_RECT, (9, bridge_k))
    grouped = cv2.bitwise_or(cv2.dilate(wall_mask, hk), cv2.dilate(wall_mask, vk))

    num, labels, stats, _ = cv2.connectedComponentsWithStats(grouped, connectivity=8)
    if num <= 2:
        return wall_mask

    scores: list[tuple[int, int]] = []
    for i in range(1, num):
        cluster_wall_px = int(np.count_nonzero(wall_mask[labels == i]))
        scores.append((cluster_wall_px, i))
    scores.sort(reverse=True)

    best_px, best_id = scores[0]
    if best_px <= 0:
        return wall_mask

    keep_mask = np.zeros_like(wall_mask)
    keep_mask[labels == best_id] = 255
    best_ys, best_xs = np.where((wall_mask > 0) & (labels == best_id))
    bx0, bx1 = int(best_xs.min()), int(best_xs.max())
    by0, by1 = int(best_ys.min()), int(best_ys.max())
    pad = max(24, int(min_dim * 0.04))
    max_step = int(min_dim * 0.28)
    for px_count, cid in scores[1:]:
        if px_count >= best_px * 0.18:
            keep_mask[labels == cid] = 255
        elif px_count >= best_px * 0.05:
            cys, cxs = np.where((wall_mask > 0) & (labels == cid))
            if len(cxs) == 0:
                continue
            cx0, cx1 = int(cxs.min()), int(cxs.max())
            cy0, cy1 = int(cys.min()), int(cys.max())
            # Keep structural wing/extension walls aligned inside the building's X or Y span
            x_overlap = cx0 >= bx0 - pad and cx1 <= bx1 + pad and cy0 <= by1 + max_step and cy1 >= by0 - max_step
            y_overlap = cy0 >= by0 - pad and cy1 <= by1 + pad and cx0 <= bx1 + max_step and cx1 >= bx0 - max_step
            if x_overlap or y_overlap:
                keep_mask[labels == cid] = 255

    return cv2.bitwise_and(wall_mask, keep_mask)


def _extract_colored_double_line_walls(
    bp: PreprocessedBlueprint,
) -> tuple[np.ndarray, str]:
    """
    Extract architectural walls from colored/furnished floor plans (e.g. wood floors,
    shaded beds, gray sofas, dimension borders). Pairs parallel crisp dark strokes whose
    interior band is neutral low-saturation gray/charcoal wall fill, plus optional solid
    black architectural wall strokes. Rejects wood floors, tables, wide beds, and single
    dimension lines cleanly.
    """
    gray = bp.denoised
    hsv = cv2.cvtColor(bp.color_bgr, cv2.COLOR_BGR2HSV)
    sat = hsv[:, :, 1]
    h, w = gray.shape[:2]
    min_dim = min(h, w)

    # Crisp dark edge strokes (no warm floor fill)
    dark_ink = bp.binary_ink
    long_k = max(24, int(min_dim * 0.036))
    h_edge = cv2.morphologyEx(dark_ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (long_k, 1)))
    v_edge = cv2.morphologyEx(dark_ink, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, long_k)))

    # Neutral low-saturation wall fill (gray 35..226, sat < 32) — catches light-gray CAD/rendered walls
    # while rejecting warm wood floors, brown tables, and pure-white room backgrounds (> 235).
    neutral = ((sat < 32) & (gray >= 35) & (gray <= 226)).astype(np.uint8) * 255
    bright_glass = (gray >= 228)

    min_gap = max(3, int(min_dim * 0.004))
    max_gap = max(18, int(min_dim * 0.025))
    max_total_t = max_gap + 6

    wall_h = np.zeros_like(gray)
    for x in range(w):
        ys = np.where(h_edge[:, x] > 0)[0]
        if len(ys) < 2:
            continue
        splits = np.where(np.diff(ys) > 2)[0] + 1
        runs = [(int(r[0]), int(r[-1])) for r in np.split(ys, splits)]
        for i in range(len(runs) - 1):
            y0, y1 = runs[i][0], runs[i + 1][1]
            t = y1 - y0 + 1
            gap = runs[i + 1][0] - runs[i][1]
            if min_gap <= gap <= max_gap and t <= max_total_t:
                mid = neutral[runs[i][1] : runs[i + 1][0] + 1, x]
                glass = bright_glass[runs[i][1] : runs[i + 1][0] + 1, x]
                if mid.size and float(np.mean(mid > 0)) >= 0.72 and not np.any(glass):
                    wall_h[y0 : y1 + 1, x] = 255

    wall_v = np.zeros_like(gray)
    for y in range(h):
        xs = np.where(v_edge[y, :] > 0)[0]
        if len(xs) < 2:
            continue
        splits = np.where(np.diff(xs) > 2)[0] + 1
        runs = [(int(r[0]), int(r[-1])) for r in np.split(xs, splits)]
        for i in range(len(runs) - 1):
            x0, x1 = runs[i][0], runs[i + 1][1]
            t = x1 - x0 + 1
            gap = runs[i + 1][0] - runs[i][1]
            if min_gap <= gap <= max_gap and t <= max_total_t:
                mid = neutral[y, runs[i][1] : runs[i + 1][0] + 1]
                glass = bright_glass[y, runs[i][1] : runs[i + 1][0] + 1]
                if mid.size and float(np.mean(mid > 0)) >= 0.72 and not np.any(glass):
                    wall_v[y, x0 : x1 + 1] = 255

    # Open along axis to remove short pillow edges, chair backs, and shower hinges
    open_len = max(28, int(min_dim * 0.048))
    wall_h = cv2.morphologyEx(wall_h, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (open_len, 1)))
    wall_v = cv2.morphologyEx(wall_v, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, open_len)))
    paired = cv2.bitwise_or(wall_h, wall_v)

    # Also support colored floor plans that draw SOLID black walls (not gray-filled)
    solid_dark = ((sat < 45) & (gray < 68)).astype(np.uint8) * 255
    thick_t = max(4, int(min_dim * 0.0045))
    sd_h = cv2.morphologyEx(solid_dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (open_len, thick_t)))
    sd_v = cv2.morphologyEx(solid_dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (thick_t, open_len)))
    solid_union = cv2.bitwise_or(sd_h, sd_v)

    paired_px = int(np.count_nonzero(paired))
    solid_px = int(np.count_nonzero(solid_union))
    if solid_px > max(2000, paired_px * 1.4):
        wall_mask = solid_union
        mode = "colored_solid_walls"
    else:
        wall_mask = cv2.bitwise_or(paired, solid_union) if solid_px >= 1200 else paired
        mode = "colored_double_line_walls"

    wall_mask = _filter_small_components(wall_mask, min_area=max(200, int(min_dim * 0.28)))
    wall_mask = _drop_isolated_legend_and_furniture_components(wall_mask, dark_ink, bp.color_bgr, min_dim)
    wall_mask = _keep_dominant_building_cluster(wall_mask, min_dim)
    return wall_mask, mode


def _extract_solid_and_double_walls(bp: PreprocessedBlueprint) -> tuple[np.ndarray, float, float, str]:
    """
    Build a binary wall mask capturing solid-filled CAD walls, double-line hollow walls,
    and colored/furnished gray-filled walls, rejecting thin dimension lines, text,
    furniture outlines, wood floors, and detached legend bars.
    """
    binary = bp.binary_ink
    h, w = binary.shape[:2]
    min_dim = min(h, w)

    if getattr(bp, "is_colored_plan", False):
        colored_mask, colored_mode = _extract_colored_double_line_walls(bp)
        if np.count_nonzero(colored_mask) >= max(1200, int(h * w * 0.008)):
            thicknesses = _measure_wall_thicknesses(colored_mask)
            max_wall_t = max(18.0, min_dim * 0.032)
            if thicknesses:
                ext_t = min(max_wall_t, float(np.percentile(thicknesses, 75)))
                int_t = min(ext_t, max(6.0, float(np.percentile(thicknesses, 35))))
            else:
                ext_t = max(10.0, min_dim * 0.012)
                int_t = max(6.0, min_dim * 0.008)
            return colored_mask, round(ext_t, 2), round(int_t, 2), colored_mode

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
        clean_k = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
        wall_mask = cv2.morphologyEx(solid_union, cv2.MORPH_OPEN, clean_k)
        # Filter tiny fragments and keep only the dominant house cluster (removes Legend wall bars!)
        wall_mask = _filter_small_components(wall_mask, min_area=max(160, int(min_dim * 0.22)))
        wall_mask = _drop_isolated_legend_and_furniture_components(wall_mask, binary, bp.color_bgr, min_dim)
        wall_mask = _keep_dominant_building_cluster(wall_mask, min_dim)
        mode = "solid_walls"
    else:
        # Hollow double-line CAD plan: pair parallel strong H or V lines within wall-thickness range
        h_double = _pair_parallel_lines(h_long, axis="H", min_gap=3, max_gap=max(18, int(min_dim * 0.022)))
        v_double = _pair_parallel_lines(v_long, axis="V", min_gap=3, max_gap=max(18, int(min_dim * 0.022)))
        double_union = cv2.bitwise_or(h_double, v_double)
        if np.count_nonzero(double_union) > 1200:
            wall_mask = _filter_small_components(double_union, min_area=max(160, int(min_dim * 0.22)))
            wall_mask = _drop_isolated_legend_and_furniture_components(wall_mask, binary, bp.color_bgr, min_dim)
            wall_mask = _keep_dominant_building_cluster(wall_mask, min_dim)
            mode = "double_line_walls"
        else:
            # Fallback: use long H/V strokes thickened slightly so sketches still reconstruct
            fallback = cv2.bitwise_or(h_long, v_long)
            fallback = cv2.dilate(fallback, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=1)
            wall_mask = _filter_small_components(fallback, min_area=max(140, int(min_dim * 0.18)))
            wall_mask = _drop_isolated_legend_and_furniture_components(wall_mask, binary, bp.color_bgr, min_dim)
            wall_mask = _keep_dominant_building_cluster(wall_mask, min_dim)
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
    # Keep axial kernel compact (~20-32px) so short masonry piers between windows/doors survive!
    klen = max(20, min(32, int(round(min_length * 0.62))))
    if axis == "H":
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (klen, 1))
    else:
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, klen))
    axial = cv2.morphologyEx(wall_mask, cv2.MORPH_OPEN, kernel)

    # Critical architectural separation: strip perpendicular wall/cabinet junctions whose transverse
    # run exceeds wall thickness (1.8 * max_thickness). Otherwise a vertical corner/cabinet bridge
    # merges two parallel walls hundreds of pixels apart into a single oversized bounding box and drops both!
    pure = axial.copy()
    cut_t = max(8, int(round(max_thickness * 1.8)))
    if axis == "H":
        for x in range(w):
            ys = np.where(axial[:, x] > 0)[0]
            if len(ys) <= cut_t:
                continue
            splits = np.where(np.diff(ys) > 1)[0] + 1
            for run in np.split(ys, splits):
                if len(run) > cut_t:
                    pure[run[0] : run[-1] + 1, x] = 0
    else:
        for y in range(h):
            xs = np.where(axial[y, :] > 0)[0]
            if len(xs) <= cut_t:
                continue
            splits = np.where(np.diff(xs) > 1)[0] + 1
            for run in np.split(xs, splits):
                if len(run) > cut_t:
                    pure[y, run[0] : run[-1] + 1] = 0

    # Drop tiny residual fragments left over right around severed junctions, keeping true wall piers
    seg_k = max(14, int(round(klen * 0.55)))
    pure = cv2.morphologyEx(
        pure,
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (seg_k, 1) if axis == "H" else (1, seg_k)),
    )

    num, labels, stats, _ = cv2.connectedComponentsWithStats(pure, connectivity=8)
    raw_strips: list[tuple[float, float, float, float, float]] = []

    for i in range(1, num):
        x, y, bw, bh, area = stats[i]
        if axis == "H":
            if bw < seg_k or bh > max_thickness * 2.2:
                continue
            comp = (labels[y : y + bh, x : x + bw] == i)
            col_counts = comp.sum(axis=0)
            valid_cols = col_counts > 0
            if not np.any(valid_cols):
                continue
            thickness = float(np.median(col_counts[valid_cols]))
            if thickness > max_thickness * 1.45 or thickness < 2 or bw < thickness * 1.35:
                continue
            y_indices = np.arange(bh)[:, None]
            ys_mean = (y_indices * comp).sum(axis=0)[valid_cols] / col_counts[valid_cols]
            cy = y + float(np.median(ys_mean))
            raw_strips.append((float(x), cy, float(x + bw), cy, thickness))
        else:
            if bh < seg_k or bw > max_thickness * 2.2:
                continue
            comp = (labels[y : y + bh, x : x + bw] == i)
            row_counts = comp.sum(axis=1)
            valid_rows = row_counts > 0
            if not np.any(valid_rows):
                continue
            thickness = float(np.median(row_counts[valid_rows]))
            if thickness > max_thickness * 1.45 or thickness < 2 or bh < thickness * 1.35:
                continue
            x_indices = np.arange(bw)[None, :]
            xs_mean = (x_indices * comp).sum(axis=1)[valid_rows] / row_counts[valid_rows]
            cx = x + float(np.median(xs_mean))
            raw_strips.append((cx, float(y), cx, float(y + bh), thickness))

    return raw_strips


def _count_glazing_lines(
    roi_bin: np.ndarray,
    roi_gray: Optional[np.ndarray],
    axis: Literal["H", "V"],
) -> tuple[int, int, int]:
    """Return (distinct_lines, continuous_lines, solid_glazing_lines) using both binary_ink and gray glazing strokes."""
    mean_axis = 1 if axis == "H" else 0
    row_density = np.mean(roi_bin > 0, axis=mean_axis)
    cont_bin = int(np.sum(row_density > 0.55))
    solid_bin = int(np.sum(row_density > 0.68))
    lc_bin = np.where(row_density > 0.48)[0]
    dist_bin = len(np.split(lc_bin, np.where(np.diff(lc_bin) > 2)[0] + 1)) if len(lc_bin) else 0

    if roi_gray is None or roi_gray.size == 0:
        return dist_bin, cont_bin, solid_bin

    # Gray threshold (< 218) captures crisp CAD window mullions/sills erased by binary Otsu thresholding
    gray_density = np.mean(roi_gray < 218, axis=mean_axis)
    cont_gray = int(np.sum(gray_density > 0.52))
    solid_gray = int(np.sum(gray_density > 0.65))
    lc_gray = np.where(gray_density > 0.45)[0]
    dist_gray = len(np.split(lc_gray, np.where(np.diff(lc_gray) > 2)[0] + 1)) if len(lc_gray) else 0

    return max(dist_bin, dist_gray), max(cont_bin, cont_gray), max(solid_bin, solid_gray)


def _has_opening_evidence(
    axis: Literal["H", "V"],
    coord: float,
    g_start: float,
    g_end: float,
    thickness: float,
    binary_ink: np.ndarray,
    color_bgr: np.ndarray,
    gray: Optional[np.ndarray] = None,
) -> bool:
    """Check whether a gap between collinear wall piers contains glazing lines, cyan tint, or door swing arc."""
    h, w = binary_ink.shape[:2]
    half_t = max(6, int(round(thickness * 0.65)))
    gap_len = g_end - g_start
    if axis == "H":
        x0 = max(0, int(round(g_start)) + 3)
        x1 = min(w, int(round(g_end)) - 3)
        y0 = max(0, int(round(coord)) - half_t)
        y1 = min(h, int(round(coord)) + half_t)
        if x1 - x0 < 12 or y1 - y0 < 4:
            return False
        roi = binary_ink[y0:y1, x0:x1]
        roi_g = gray[y0:y1, x0:x1] if gray is not None else None
        color_roi = color_bgr[y0:y1, x0:x1]
        distinct, cont, _ = _count_glazing_lines(roi, roi_g, "H")
        b_mean = float(np.mean(color_roi[:, :, 0]))
        r_mean = float(np.mean(color_roi[:, :, 2]))
        if distinct >= 2 or (cont >= 1 and (b_mean - r_mean) > 12.0):
            return True
        # Check for jamb-attached door swing arc if gap is within double-door / door+sidelight span
        if gap_len <= 240.0:
            near_off = int(thickness * 0.5 + 2)
            near_end = int(thickness * 0.5 + min(30, max(16, gap_len * 0.28)))
            edge_w = max(5, min(10, (x1 - x0) // 10))
            for sy0, sy1 in (
                (max(0, int(round(coord)) - near_end), max(0, int(round(coord)) - near_off)),
                (min(h, int(round(coord)) + near_off), min(h, int(round(coord)) + near_end)),
            ):
                npatch = binary_ink[sy0:sy1, x0:x1]
                if npatch.size and npatch.shape[1] >= edge_w * 2:
                    jl = float(np.mean(npatch[:, :edge_w] > 0))
                    jr = float(np.mean(npatch[:, -edge_w:] > 0))
                    if max(jl, jr) >= 0.14 and abs(jl - jr) >= 0.08:
                        return True
        return False
    else:
        y0 = max(0, int(round(g_start)) + 3)
        y1 = min(h, int(round(g_end)) - 3)
        x0 = max(0, int(round(coord)) - half_t)
        x1 = min(w, int(round(coord)) + half_t)
        if y1 - y0 < 12 or x1 - x0 < 4:
            return False
        roi = binary_ink[y0:y1, x0:x1]
        roi_g = gray[y0:y1, x0:x1] if gray is not None else None
        color_roi = color_bgr[y0:y1, x0:x1]
        distinct, cont, _ = _count_glazing_lines(roi, roi_g, "V")
        b_mean = float(np.mean(color_roi[:, :, 0]))
        r_mean = float(np.mean(color_roi[:, :, 2]))
        if distinct >= 2 or (cont >= 1 and (b_mean - r_mean) > 12.0):
            return True
        if gap_len <= 240.0:
            near_off = int(thickness * 0.5 + 2)
            near_end = int(thickness * 0.5 + min(30, max(16, gap_len * 0.28)))
            edge_h = max(5, min(10, (y1 - y0) // 10))
            for sx0, sx1 in (
                (max(0, int(round(coord)) - near_end), max(0, int(round(coord)) - near_off)),
                (min(w, int(round(coord)) + near_off), min(w, int(round(coord)) + near_end)),
            ):
                npatch = binary_ink[y0:y1, sx0:sx1]
                if npatch.size and npatch.shape[0] >= edge_h * 2:
                    jt = float(np.mean(npatch[:edge_h, :] > 0))
                    jb = float(np.mean(npatch[-edge_h:, :] > 0))
                    if max(jt, jb) >= 0.14 and abs(jt - jb) >= 0.08:
                        return True
        return False


def _merge_collinear_strips_and_find_gaps(
    strips: list[tuple[float, float, float, float, float]],
    axis: Literal["H", "V"],
    axis_tol: float,
    max_gap_px: float,
    wide_gap_px: float = 0.0,
    single_door_px: float = 0.0,
    binary_ink: Optional[np.ndarray] = None,
    color_bgr: Optional[np.ndarray] = None,
    gray: Optional[np.ndarray] = None,
) -> tuple[list[tuple[float, float, float, float, float]], list[tuple[int, float, float]]]:
    """
    Merge collinear wall fragments broken by door/window openings into continuous topological walls,
    recording every gap `(wall_idx, gap_start_offset, gap_end_offset)` along the merged wall!
    Supports evidence-guided merging across windows and doors while rejecting empty corridor spans.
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

        # Merge across door/window gaps; interior spans wider than a single door require opening evidence!
        chain = [clean_spans[0]]
        eff_single = single_door_px if single_door_px > 0 else max_gap_px
        for nxt in clean_spans[1:]:
            gap_len = nxt[0] - chain[-1][1]
            avg_t = float(np.median([c[2] for c in chain] + [nxt[2]]))
            should_merge = gap_len <= eff_single
            if not should_merge and gap_len <= max_gap_px:
                # Thick exterior walls can enclose side-by-side openings/recesses; thin interior gaps > eff_single
                # MUST show glazing lines or door-arc evidence so open hallways/entries never get walled shut!
                if binary_ink is not None and color_bgr is not None:
                    should_merge = _has_opening_evidence(
                        axis, coord, chain[-1][1], nxt[0], avg_t, binary_ink, color_bgr, gray=gray
                    )
                if not should_merge and max(c[2] for c in chain + [nxt]) >= avg_t and avg_t >= 20.0:
                    should_merge = True
            elif not should_merge and wide_gap_px > max_gap_px and gap_len <= wide_gap_px:
                if binary_ink is not None and color_bgr is not None:
                    should_merge = _has_opening_evidence(
                        axis, coord, chain[-1][1], nxt[0], avg_t, binary_ink, color_bgr, gray=gray
                    )
            if should_merge:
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
    gray: Optional[np.ndarray] = None,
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
        half_t = max(4, int(round(t * (0.56 if wall.is_exterior else 0.42))))
        y0 = max(0, yc - half_t)
        y1 = min(h, yc + half_t)
        roi = binary_ink[y0:y1, x0:x1]
        roi_g = gray[y0:y1, x0:x1] if gray is not None else None
        color_roi = color_bgr[y0:y1, x0:x1]
        if roi.size == 0 or roi.shape[1] < 6:
            return "door", "unknown", "start", 0.55

        # Window indicator 1: continuous parallel horizontal glazing/sill lines spanning most of the gap
        distinct_lines, continuous_lines, solid_glazing_lines = _count_glazing_lines(roi, roi_g, "H")
        # Window indicator 2: bluish/cyan tint inside glazing gap (common in CAD floor plans)
        b_mean = float(np.mean(color_roi[:, :, 0]))
        r_mean = float(np.mean(color_roi[:, :, 2]))
        has_glazing_tint = (b_mean - r_mean) > 18.0

        # Check adjacent areas AND direct wall-face leaf attachment (distinguishes real doors from nearby pianos/tables)
        pad = int(max(20, min(gap_w * 1.05, 180)))
        near_off = int(t * 0.5 + 2)
        near_end = int(t * 0.5 + min(24, max(14, gap_w * 0.24)))
        above = binary_ink[max(0, yc - pad) : max(0, yc - int(t * 0.65)), x0:x1]
        below = binary_ink[min(h, yc + int(t * 0.65)) : min(h, yc + pad), x0:x1]
        above_near = binary_ink[max(0, yc - near_end) : max(0, yc - near_off), x0:x1]
        below_near = binary_ink[min(h, yc + near_off) : min(h, yc + near_end), x0:x1]
        above_ink = float(np.mean(above > 0)) if above.size else 0.0
        below_ink = float(np.mean(below > 0)) if below.size else 0.0

        mid_x = max(1, (x1 - x0) // 2)
        side = "above" if above_ink >= below_ink else "below"
        patch = above if side == "above" else below
        near_patch = above_near if side == "above" else below_near
        hinge = "start"
        asym = 0.0
        jamb_leaf = False
        if patch.size and patch.shape[1] >= 8:
            left_d = float(np.mean(patch[:, :mid_x] > 0))
            right_d = float(np.mean(patch[:, mid_x:] > 0))
            hinge = "start" if left_d >= right_d else "end"
            asym = abs(left_d - right_d) / max(left_d + right_d, 1e-4)
            edge_w = max(4, min(8, patch.shape[1] // 8))
            if near_patch.size and near_patch.shape[1] >= edge_w * 2:
                jl = float(np.mean(near_patch[:, :edge_w] > 0))
                jr = float(np.mean(near_patch[:, -edge_w:] > 0))
                jamb_leaf = max(jl, jr) >= 0.12

        # Crisp multi-line glazing on exterior wall (without an attached swing leaf) is ALWAYS a window,
        # even when exterior dimension numbers sit inside above/below padding!
        if wall.is_exterior and distinct_lines >= 2 and not (jamb_leaf and asym >= 0.25 and solid_glazing_lines < 2):
            return "window", "unknown", "start", 0.86 if distinct_lines >= 3 else 0.80

        has_strong_door_arc = (jamb_leaf and asym >= 0.20) or (
            max(above_ink, below_ink) >= 0.032 and asym >= 0.28 and solid_glazing_lines < 2
        )
        if not has_strong_door_arc:
            if (wall.is_exterior and (distinct_lines >= 2 or (continuous_lines >= 2 and has_glazing_tint) or has_glazing_tint)) or (
                not wall.is_exterior and distinct_lines >= 3 and max(above_ink, below_ink) < 0.03
            ):
                return "window", "unknown", "start", 0.82 if distinct_lines >= 2 else 0.72

        swing = "left_in" if (hinge == "start" and side == "below") else (
            "right_in" if (hinge == "end" and side == "below") else (
                "left_out" if hinge == "start" else "right_out"
            )
        )
        # Exterior very wide gap with glazing lines or symmetric non-arc text/frame ink -> window
        if wall.is_exterior and max(above_ink, below_ink) < 0.015 and distinct_lines >= 1:
            return "window", "unknown", "start", 0.66
        if wall.is_exterior and distinct_lines >= 1 and patch.size and patch.shape[1] >= 8:
            left_d = float(np.mean(patch[:, :mid_x] > 0))
            right_d = float(np.mean(patch[:, mid_x:] > 0))
            asym = abs(left_d - right_d) / max(left_d + right_d, 1e-4)
            if asym < 0.24 and max(above_ink, below_ink) < 0.16:
                return "window", "unknown", "start", 0.68
        conf = 0.82 if max(above_ink, below_ink) > 0.03 else 0.62
        return "door", swing, hinge, conf

    else:
        y0 = max(0, int(round(wall.y1 + g_start_px)) + 2)
        y1 = min(h, int(round(wall.y1 + g_end_px)) - 2)
        xc = int(round(wall.x1))
        half_t = max(4, int(round(t * (0.56 if wall.is_exterior else 0.42))))
        x0 = max(0, xc - half_t)
        x1 = min(w, xc + half_t)
        roi = binary_ink[y0:y1, x0:x1]
        roi_g = gray[y0:y1, x0:x1] if gray is not None else None
        color_roi = color_bgr[y0:y1, x0:x1]
        if roi.size == 0 or roi.shape[0] < 6:
            return "door", "unknown", "start", 0.55

        distinct_lines, continuous_lines, solid_glazing_lines = _count_glazing_lines(roi, roi_g, "V")
        b_mean = float(np.mean(color_roi[:, :, 0]))
        r_mean = float(np.mean(color_roi[:, :, 2]))
        has_glazing_tint = (b_mean - r_mean) > 18.0

        pad = int(max(20, min(gap_w * 1.05, 180)))
        near_off = int(t * 0.5 + 2)
        near_end = int(t * 0.5 + min(24, max(14, gap_w * 0.24)))
        left = binary_ink[y0:y1, max(0, xc - pad) : max(0, xc - int(t * 0.65))]
        right = binary_ink[y0:y1, min(w, xc + int(t * 0.65)) : min(w, xc + pad)]
        left_near = binary_ink[y0:y1, max(0, xc - near_end) : max(0, xc - near_off)]
        right_near = binary_ink[y0:y1, min(w, xc + near_off) : min(w, xc + near_end)]
        left_ink = float(np.mean(left > 0)) if left.size else 0.0
        right_ink = float(np.mean(right > 0)) if right.size else 0.0

        mid_y = max(1, (y1 - y0) // 2)
        side = "left" if left_ink >= right_ink else "right"
        patch = left if side == "left" else right
        near_patch = left_near if side == "left" else right_near
        hinge = "start"
        asym = 0.0
        jamb_leaf = False
        if patch.size and patch.shape[0] >= 8:
            top_d = float(np.mean(patch[:mid_y, :] > 0))
            bot_d = float(np.mean(patch[mid_y:, :] > 0))
            hinge = "start" if top_d >= bot_d else "end"
            asym = abs(top_d - bot_d) / max(top_d + bot_d, 1e-4)
            edge_h = max(4, min(8, patch.shape[0] // 8))
            if near_patch.size and near_patch.shape[0] >= edge_h * 2:
                jt = float(np.mean(near_patch[:edge_h, :] > 0))
                jb = float(np.mean(near_patch[-edge_h:, :] > 0))
                jamb_leaf = max(jt, jb) >= 0.12

        if wall.is_exterior and distinct_lines >= 2 and not (jamb_leaf and asym >= 0.25 and solid_glazing_lines < 2):
            return "window", "unknown", "start", 0.86 if distinct_lines >= 3 else 0.80

        has_strong_door_arc = (jamb_leaf and asym >= 0.20) or (
            max(left_ink, right_ink) >= 0.032 and asym >= 0.28 and solid_glazing_lines < 2
        )
        if not has_strong_door_arc:
            if (wall.is_exterior and (distinct_lines >= 2 or (continuous_lines >= 2 and has_glazing_tint) or has_glazing_tint)) or (
                not wall.is_exterior and distinct_lines >= 3 and max(left_ink, right_ink) < 0.03
            ):
                return "window", "unknown", "start", 0.82 if distinct_lines >= 2 else 0.72

        swing = "left_in" if (hinge == "start" and side == "right") else (
            "right_in" if (hinge == "end" and side == "right") else (
                "left_out" if hinge == "start" else "right_out"
            )
        )
        if wall.is_exterior and max(left_ink, right_ink) < 0.015 and distinct_lines >= 1:
            return "window", "unknown", "start", 0.66
        if wall.is_exterior and distinct_lines >= 1 and patch.size and patch.shape[0] >= 8:
            top_d = float(np.mean(patch[:mid_y, :] > 0))
            bot_d = float(np.mean(patch[mid_y:, :] > 0))
            asym = abs(top_d - bot_d) / max(top_d + bot_d, 1e-4)
            if asym < 0.24 and max(left_ink, right_ink) < 0.16:
                return "window", "unknown", "start", 0.68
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
    # Lower area floor (0.8% of building bbox) preserves compact rooms like Utility Closets, WCs, and Saunas
    min_room_area = max(900.0, bbox_area * 0.008)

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


def _split_gap_on_intersections(
    wl: RawWallSegment,
    g0: float,
    g1: float,
    walls: list[RawWallSegment],
    ext_t: float,
) -> list[tuple[float, float]]:
    """
    If an opening gap spans directly across a perpendicular intersecting wall
    (common at 3-way/4-way corner hubs where multiple room doors meet at one junction),
    split or trim the gap around the crossing wall so no door ever bisects a wall!
    """
    perp_tol = max(14.0, ext_t * 1.4)
    cross_half = max(7.0, ext_t * 0.55)
    cuts: list[float] = []
    for other in walls:
        if other.id == wl.id or other.orientation == wl.orientation:
            continue
        if wl.orientation == "H":
            if (other.y1 - perp_tol) <= wl.y1 <= (other.y2 + perp_tol):
                t_cross = other.x1 - wl.x1
                if (g0 + 6.0) < t_cross < (g1 - 6.0):
                    cuts.append(t_cross)
        else:
            if (other.x1 - perp_tol) <= wl.x1 <= (other.x2 + perp_tol):
                t_cross = other.y1 - wl.y1
                if (g0 + 6.0) < t_cross < (g1 - 6.0):
                    cuts.append(t_cross)

    if not cuts:
        return [(g0, g1)]

    cuts.sort()
    spans: list[tuple[float, float]] = []
    cur = g0
    for c in cuts:
        c0 = c - cross_half
        c1 = c + cross_half
        if c0 - cur >= 12.0:
            spans.append((cur, c0))
        cur = max(cur, c1)
    if g1 - cur >= 12.0:
        spans.append((cur, g1))
    return spans


def _split_gap_on_hidden_pier(
    wall: RawWallSegment,
    g0: float,
    g1: float,
    wall_mask: np.ndarray,
) -> list[tuple[float, float]]:
    """
    If a detected gap is long and actually contains a short solid wall pier inside it
    (for example, between two adjacent room doors like Bedroom 1 & Bathroom),
    split it into separate openings cleanly so they never merge into one giant door.
    """
    h, w = wall_mask.shape[:2]
    gap_len = g1 - g0
    if gap_len < max(55.0, wall.thickness_px * 4.5):
        return [(g0, g1)]

    half_t = max(4, int(round(wall.thickness_px * 0.45)))
    if wall.orientation == "H":
        x0 = max(0, int(round(wall.x1 + g0)))
        x1 = min(w, int(round(wall.x1 + g1)))
        yc = int(round(wall.y1))
        y0, y1 = max(0, yc - half_t), min(h, yc + half_t)
        roi = wall_mask[y0:y1, x0:x1]
        if roi.size == 0:
            return [(g0, g1)]
        solid = np.mean(roi > 0, axis=0) > 0.55
    else:
        y0 = max(0, int(round(wall.y1 + g0)))
        y1 = min(h, int(round(wall.y1 + g1)))
        xc = int(round(wall.x1))
        x0, x1 = max(0, xc - half_t), min(w, xc + half_t)
        roi = wall_mask[y0:y1, x0:x1]
        if roi.size == 0:
            return [(g0, g1)]
        solid = np.mean(roi > 0, axis=1) > 0.55

    # Extract contiguous non-solid (open) runs at least 16px wide
    open_idx = np.where(~solid)[0]
    if len(open_idx) == 0:
        return []
    splits = np.where(np.diff(open_idx) > 6)[0] + 1
    runs = np.split(open_idx, splits)
    out: list[tuple[float, float]] = []
    for r in runs:
        if len(r) >= 16:
            out.append((g0 + float(r[0]), g0 + float(r[-1])))
    return out if out else [(g0, g1)]


def _extend_corner_door_gaps(
    walls: list[RawWallSegment],
    binary_ink: np.ndarray,
    color_bgr: np.ndarray,
    ext_t: float,
    min_dim: int,
) -> list[RawOpening]:
    """
    Detect doors located right at a wall T-junction where a partition wall terminates
    one door-width short of a perpendicular wall (leaving no stub pier on the hinge side).
    Only bridges the endpoint when genuine door-swing arc ink exists in the gap neighborhood!
    """
    extra_doors: list[RawOpening] = []
    max_door_px = max(95.0, min(min_dim * 0.14, ext_t * 9.5))
    min_door_px = max(28.0, ext_t * 2.1)
    perp_tol = max(14.0, ext_t * 1.4)

    for wl in walls:
        if wl.is_exterior:
            continue
        for side in ("start", "end"):
            ex, ey = (wl.x1, wl.y1) if side == "start" else (wl.x2, wl.y2)
            # Only consider this end already joined if a perpendicular wall meets right at the endpoint
            # or blocks the forward extension direction (never let an interior cross-wall *behind* the endpoint
            # stop us from reaching the corner wall across a doorway!).
            touch_tol = max(12.0, wl.thickness_px * 0.85)
            already_joined = False
            for other in walls:
                if other.id == wl.id:
                    continue
                if _point_to_seg_px(ex, ey, other.x1, other.y1, other.x2, other.y2) <= touch_tol:
                    already_joined = True
                    break
            if already_joined:
                continue

            best_dist = max_door_px + 1.0
            best_target: Optional[tuple[float, float]] = None
            for other in walls:
                if other.id == wl.id or other.orientation == wl.orientation:
                    continue
                if wl.orientation == "H":
                    # other is V at x = other.x1 spanning [other.y1, other.y2]
                    if not (other.y1 - perp_tol <= ey <= other.y2 + perp_tol):
                        continue
                    dist = other.x1 - ex if side == "end" else ex - other.x1
                    if min_door_px <= dist <= max_door_px and dist < best_dist:
                        best_dist = dist
                        best_target = (other.x1, ey)
                else:
                    if not (other.x1 - perp_tol <= ex <= other.x2 + perp_tol):
                        continue
                    dist = other.y1 - ey if side == "end" else ey - other.y1
                    if min_door_px <= dist <= max_door_px and dist < best_dist:
                        best_dist = dist
                        best_target = (ex, other.y1)

            if best_target is None:
                continue

            # Verify actual door swing arc / leaf ink exists adjacent to the gap (reject open-plan rooms!)
            h, w = binary_ink.shape[:2]
            tx, ty = best_target
            pad = int(max(18, min(best_dist * 0.95, 110)))
            if wl.orientation == "H":
                x0, x1 = max(0, int(min(ex, tx)) + 3), min(w, int(max(ex, tx)) - 3)
                yc = int(round(ey))
                above = binary_ink[max(0, yc - pad) : max(0, yc - 8), x0:x1]
                below = binary_ink[min(h, yc + 8) : min(h, yc + pad), x0:x1]
                a_d = float(np.mean(above > 0)) if above.size else 0.0
                b_d = float(np.mean(below > 0)) if below.size else 0.0
                if max(a_d, b_d) < 0.025:
                    continue
                if side == "start":
                    old_len_shift = ex - tx
                    wl.x1 = tx
                    off = 0.0
                else:
                    off = ex - wl.x1
                    wl.x2 = tx
                cx, cy = (ex + tx) * 0.5, ey
                swing = "left_in" if b_d >= a_d else "left_out"
            else:
                y0, y1 = max(0, int(min(ey, ty)) + 3), min(h, int(max(ey, ty)) - 3)
                xc = int(round(ex))
                left = binary_ink[y0:y1, max(0, xc - pad) : max(0, xc - 8)]
                right = binary_ink[y0:y1, min(w, xc + 8) : min(w, xc + pad)]
                l_d = float(np.mean(left > 0)) if left.size else 0.0
                r_d = float(np.mean(right > 0)) if right.size else 0.0
                if max(l_d, r_d) < 0.025:
                    continue
                if side == "start":
                    wl.y1 = ty
                    off = 0.0
                else:
                    off = ey - wl.y1
                    wl.y2 = ty
                cx, cy = ex, (ey + ty) * 0.5
                swing = "left_in" if r_d >= l_d else "left_out"

            extra_doors.append(
                RawOpening(
                    id=f"door_corner_{len(extra_doors)+1}",
                    wall_id=wl.id,
                    kind="door",
                    offset_px=off,
                    width_px=best_dist,
                    cx=cx,
                    cy=cy,
                    swing_direction=swing,
                    hinge_side="end" if side == "end" else "start",
                    is_main_entrance=False,
                    confidence=0.72,
                )
            )

    return extra_doors


def _snap_endpoints_to_orthogonal_walls(walls: list[RawWallSegment], snap_tol: float = 18.0) -> None:
    """
    Snap nearby H/V wall endpoints to perpendicular wall centerlines so corners meet cleanly.
    Never collapses a short pier by snapping BOTH ends onto the same perpendicular wall or shrinking >35%!
    """
    h_walls = [wl for wl in walls if wl.orientation == "H"]
    v_walls = [wl for wl in walls if wl.orientation == "V"]

    for hw in h_walls:
        orig_len = max(1.0, hw.x2 - hw.x1)
        max_shrink = max(6.0, orig_len * 0.35)
        for vw in v_walls:
            if not ((vw.y1 - snap_tol) <= hw.y1 <= (vw.y2 + snap_tol)):
                continue
            inward_cap = min(max_shrink, max(10.0, vw.thickness_px * 0.72))
            d1 = abs(hw.x1 - vw.x1)
            d2 = abs(hw.x2 - vw.x1)
            if d1 <= snap_tol and d1 <= d2:
                shrink = vw.x1 - hw.x1  # >0 means moving inward right
                if shrink <= inward_cap and (hw.x2 - vw.x1) >= 8.0:
                    hw.x1 = vw.x1
            elif d2 <= snap_tol and d2 < d1:
                shrink = hw.x2 - vw.x1  # >0 means moving inward left
                if shrink <= inward_cap and (vw.x1 - hw.x1) >= 8.0:
                    hw.x2 = vw.x1

    for vw in v_walls:
        orig_len = max(1.0, vw.y2 - vw.y1)
        max_shrink = max(6.0, orig_len * 0.35)
        for hw in h_walls:
            if not ((hw.x1 - snap_tol) <= vw.x1 <= (hw.x2 + snap_tol)):
                continue
            inward_cap = min(max_shrink, max(10.0, hw.thickness_px * 0.72))
            d1 = abs(vw.y1 - hw.y1)
            d2 = abs(vw.y2 - hw.y1)
            if d1 <= snap_tol and d1 <= d2:
                shrink = hw.y1 - vw.y1
                if shrink <= inward_cap and (vw.y2 - hw.y1) >= 8.0:
                    vw.y1 = hw.y1
            elif d2 <= snap_tol and d2 < d1:
                shrink = vw.y2 - hw.y1
                if shrink <= inward_cap and (hw.y1 - vw.y1) >= 8.0:
                    vw.y2 = hw.y1


def _dedupe_parallel_echo_walls(walls: list[RawWallSegment], ext_t: float) -> list[RawWallSegment]:
    """
    Drop thin interior 'echo' bars (e.g. sofa backrests, counter lips, headboards, window blinds)
    that run strictly parallel and < 2.5× exterior wall thickness from a longer or exterior wall.
    Real corridors and closets are wider (~0.9m+), whereas furniture backs hug walls within ~0.4m.
    """
    if len(walls) <= 4:
        return walls
    max_echo_dist = max(38.0, ext_t * 2.5)
    kept: list[RawWallSegment] = []
    for wl in walls:
        if wl.is_exterior:
            kept.append(wl)
            continue
        is_echo = False
        wl_len = math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1)
        if wl_len < 1e-6:
            continue
        for other in walls:
            if other.id == wl.id or other.orientation != wl.orientation:
                continue
            o_len = math.hypot(other.x2 - other.x1, other.y2 - other.y1)
            if not other.is_exterior and o_len <= wl_len:
                continue
            if wl.orientation == "H":
                dist = abs(wl.y1 - other.y1)
                overlap = min(wl.x2, other.x2) - max(wl.x1, other.x1)
            else:
                dist = abs(wl.x1 - other.x1)
                overlap = min(wl.y2, other.y2) - max(wl.y1, other.y1)
            if dist <= max_echo_dist and overlap / wl_len >= 0.60:
                is_echo = True
                break
        if not is_echo:
            kept.append(wl)
    return kept


def _drop_isolated_furniture_bars(walls: list[RawWallSegment], min_dim: int, ext_t: float) -> list[RawWallSegment]:
    """Remove short interior floating bars (e.g. TV units, tables, legend ticks) disconnected from any perpendicular wall."""
    if len(walls) <= 4:
        return walls
    tol = max(24.0, ext_t * 2.2)
    min_free_len = max(90.0, min_dim * 0.16)
    kept: list[RawWallSegment] = []
    for wl in walls:
        wlen = math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1)
        if wl.is_exterior or wlen >= min_free_len:
            kept.append(wl)
            continue
        start_connected = False
        end_connected = False
        for other in walls:
            if other.id == wl.id:
                continue
            if _point_to_seg_px(wl.x1, wl.y1, other.x1, other.y1, other.x2, other.y2) <= tol:
                start_connected = True
            if _point_to_seg_px(wl.x2, wl.y2, other.x1, other.y1, other.x2, other.y2) <= tol:
                end_connected = True
        if start_connected or end_connected:
            kept.append(wl)
    return kept


def _point_to_seg_px(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    if l2 < 1e-9:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def run_cv_detection(
    bp: PreprocessedBlueprint,
    crop_bbox_px: Optional[tuple[int, int, int, int]] = None,
) -> CVDetectionResult:
    h, w = bp.binary_ink.shape[:2]
    min_dim = min(h, w)
    notes: list[str] = []

    wall_mask, ext_t, int_t, wall_mode = _extract_solid_and_double_walls(bp)
    if crop_bbox_px is not None:
        cx0, cy0, cx1, cy1 = crop_bbox_px
        roi_mask = np.zeros_like(wall_mask)
        roi_mask[max(0, cy0) : min(h, cy1), max(0, cx0) : min(w, cx1)] = 255
        wall_mask = cv2.bitwise_and(wall_mask, roi_mask)
        wall_mask = _keep_dominant_building_cluster(wall_mask, min_dim)
        notes.append(f"Applied floor-plan crop region: {crop_bbox_px}")
    notes.append(f"Wall extraction mode: {wall_mode} (ext~{ext_t:.1f}px, int~{int_t:.1f}px)")

    min_wall_len = max(32.0, min_dim * 0.045)
    # Primary gap limit covers doors & standard windows; single_door_px governs blind interior merging;
    # wide_gap_px handles wide living-room sliding windows when glazing lines or door swing exist!
    single_door_px = max(85.0, min(min_dim * 0.125, ext_t * 4.8))
    max_gap_px = max(85.0, min(min_dim * 0.22, ext_t * 18.0))
    wide_gap_px = max(max_gap_px, min(w, h) * 0.48)
    axis_tol = max(12.0, ext_t * 1.15)

    h_strips = _extract_orthogonal_strips(wall_mask, "H", max_thickness=max(26.0, ext_t * 1.4), min_length=min_wall_len)
    v_strips = _extract_orthogonal_strips(wall_mask, "V", max_thickness=max(26.0, ext_t * 1.4), min_length=min_wall_len)

    # Filter out ultra-thin furniture/countertop edges (e.g. 4px cabinet lines) on plans with thick walls
    if int_t >= 9.0:
        min_wall_t = max(4.8, int_t * 0.36)
        h_strips = [s for s in h_strips if s[4] >= min_wall_t]
        v_strips = [s for s in v_strips if s[4] >= min_wall_t]

    h_merged, h_gaps = _merge_collinear_strips_and_find_gaps(
        h_strips, "H", axis_tol=axis_tol, max_gap_px=max_gap_px,
        wide_gap_px=wide_gap_px, single_door_px=single_door_px,
        binary_ink=bp.binary_ink, color_bgr=bp.color_bgr, gray=bp.gray,
    )
    v_merged, v_gaps = _merge_collinear_strips_and_find_gaps(
        v_strips, "V", axis_tol=axis_tol, max_gap_px=max_gap_px,
        wide_gap_px=wide_gap_px, single_door_px=single_door_px,
        binary_ink=bp.binary_ink, color_bgr=bp.color_bgr, gray=bp.gray,
    )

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

    # Drop isolated floating exterior symbols/arrows (e.g. entrance porch arrow cross) that sit
    # outside/disconnected from the main building wall graph so they never skew exterior bbox!
    def _drop_disconnected_wall_islands(wlist: list[RawWallSegment]) -> list[RawWallSegment]:
        if len(wlist) <= 4:
            return wlist
        conn_tol = min(28.0, max(14.0, ext_t * 0.90))
        n = len(wlist)
        # First drop short unmerged stubs (< min_wall_len) that don't bridge two long structural walls
        long_flags = [math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1) >= min_wall_len for wl in wlist]
        adj_g: list[list[int]] = [[] for _ in range(n)]
        for i in range(n):
            for j in range(i + 1, n):
                a, b = wlist[i], wlist[j]
                if (
                    _point_to_seg_px(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2) <= conn_tol
                    or _point_to_seg_px(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) <= conn_tol
                    or _point_to_seg_px(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2) <= conn_tol
                    or _point_to_seg_px(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2) <= conn_tol
                ):
                    adj_g[i].append(j)
                    adj_g[j].append(i)
        seen = [False] * n
        comps: list[tuple[float, list[int]]] = []
        for i in range(n):
            if seen[i]:
                continue
            stack = [i]
            seen[i] = True
            comp: list[int] = []
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for nb in adj_g[cur]:
                    if not seen[nb]:
                        seen[nb] = True
                        stack.append(nb)
            total_l = sum(math.hypot(wlist[k].x2 - wlist[k].x1, wlist[k].y2 - wlist[k].y1) for k in comp)
            comps.append((total_l, comp))
        comps.sort(key=lambda c: c[0], reverse=True)
        max_comp_len = comps[0][0] if comps else 0.0
        kept_indices: set[int] = set()
        for clen, comp in comps:
            max_seg = max(math.hypot(wlist[k].x2 - wlist[k].x1, wlist[k].y2 - wlist[k].y1) for k in comp)
            if clen >= max_comp_len * 0.20 or max_seg >= max(min_wall_len * 2.2, min_dim * 0.16):
                for k in comp:
                    # Keep short (< min_wall_len) wall ONLY if it connects directly to at least one long wall
                    if long_flags[k] or any(long_flags[nb] for nb in adj_g[k]):
                        kept_indices.add(k)
        return [wlist[k] for k in range(n) if k in kept_indices]

    walls = _drop_disconnected_wall_islands(walls)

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
                if wl.orientation == "H" and (abs(wl.y1 - min_y) <= (max_y - min_y) * 0.08 or abs(wl.y1 - max_y) <= (max_y - min_y) * 0.08):
                    wl.is_exterior = True
                elif wl.orientation == "V" and (abs(wl.x1 - min_x) <= (max_x - min_x) * 0.08 or abs(wl.x1 - max_x) <= (max_x - min_x) * 0.08):
                    wl.is_exterior = True

    _snap_endpoints_to_orthogonal_walls(walls, snap_tol=min(35.0, max(18.0, ext_t * 1.1)))
    walls = [wl for wl in walls if math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1) >= max(14.0, min_wall_len * 0.4)]
    walls = _dedupe_parallel_echo_walls(walls, ext_t)
    walls = _drop_isolated_furniture_bars(walls, min_dim, ext_t)
    kept_ids = {wl.id for wl in walls}

    doors: list[RawOpening] = []
    windows: list[RawOpening] = []

    def process_gaps(gap_list: list[tuple[int, float, float]], idx_map: dict[int, RawWallSegment]):
        for local_idx, g0, g1 in gap_list:
            wl = idx_map[local_idx]
            if wl.id not in kept_ids:
                continue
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

            sub_gaps = _split_gap_on_hidden_pier(wl, adj_g0, adj_g1, wall_mask)
            refined_gaps: list[tuple[float, float]] = []
            for sg0, sg1 in sub_gaps:
                refined_gaps.extend(_split_gap_on_intersections(wl, sg0, sg1, walls, ext_t))

            for sg0, sg1 in refined_gaps:
                sg_w = sg1 - sg0
                if sg_w < max(12.0, ext_t * 0.85):
                    continue
                if wl.orientation == "H":
                    scx, scy = wl.x1 + (sg0 + sg1) * 0.5, wl.y1
                else:
                    scx, scy = wl.x1, wl.y1 + (sg0 + sg1) * 0.5

                kind, swing, hinge, conf = _classify_gap_and_swing(
                    wl, sg0, sg1, bp.binary_ink, bp.color_bgr, gray=bp.gray
                )
                if kind == "window":
                    windows.append(
                        RawOpening(
                            id=f"win_{len(windows)+1}",
                            wall_id=wl.id,
                            kind="window",
                            offset_px=sg0,
                            width_px=sg_w,
                            cx=scx,
                            cy=scy,
                            confidence=conf,
                        )
                    )
                else:
                    doors.append(
                        RawOpening(
                            id=f"door_{len(doors)+1}",
                            wall_id=wl.id,
                            kind="door",
                            offset_px=sg0,
                            width_px=sg_w,
                            cx=scx,
                            cy=scy,
                            swing_direction=swing,
                            hinge_side=hinge,
                            is_main_entrance=False,
                            confidence=conf,
                        )
                    )

    process_gaps(h_gaps, h_idx_map)
    process_gaps(v_gaps, v_idx_map)

    # Detect corner/T-junction doors (e.g. Bedroom 2 door right next to a perpendicular wall)
    corner_doors = _extend_corner_door_gaps(walls, bp.binary_ink, bp.color_bgr, ext_t, min_dim)
    for cd in corner_doors:
        cd.id = f"door_{len(doors)+1}"
        doors.append(cd)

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
