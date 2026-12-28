from __future__ import annotations

import base64
import math

import cv2
import numpy as np

from app.schemas.structural import StructuralReconstruction


ROOM_PALETTE_BGR = {
    "living_room": (68, 56, 42),
    "bedroom": (64, 52, 62),
    "master_bedroom": (76, 54, 58),
    "kitchen": (52, 64, 56),
    "dining_room": (68, 60, 44),
    "bathroom": (74, 66, 42),
    "corridor": (46, 50, 56),
    "entrance": (58, 60, 46),
    "study": (60, 54, 68),
    "garage": (48, 52, 54),
    "other": (44, 52, 62),
}


def render_structural_preview_png(data: StructuralReconstruction, width: int = 960, height: int = 640) -> str:
    """Render a crisp dark-slate architectural reconstruction thumbnail PNG encoded in base64."""
    canvas = np.full((height, width, 3), (18, 13, 9), dtype=np.uint8)

    # Subtle architectural grid
    for x in range(0, width, 32):
        cv2.line(canvas, (x, 0), (x, height), (32, 24, 18), 1)
    for y in range(0, height, 32):
        cv2.line(canvas, (0, y), (width, y), (32, 24, 18), 1)

    pad = 64
    bw = max(1.0, data.bounds.width)
    bl = max(1.0, data.bounds.length)
    scale = min((width - pad * 2) / bw, (height - pad * 2) / bl)
    cx = width * 0.5
    cy = height * 0.5

    def to_px(x: float, z: float) -> tuple[int, int]:
        return (int(round(cx + x * scale)), int(round(cy + z * scale)))

    # Draw rooms
    for r in data.rooms:
        pts = np.array([to_px(p.x, p.z) for p in r.polygon], dtype=np.int32)
        color = ROOM_PALETTE_BGR.get(r.type, (44, 52, 62))
        cv2.fillPoly(canvas, [pts], color)
        cv2.polylines(canvas, [pts], True, (110, 95, 76), 1, cv2.LINE_AA)

    # Draw walls
    wall_map = {w.id: w for w in data.walls}
    for w in data.walls:
        p1 = to_px(w.start.x, w.start.z)
        p2 = to_px(w.end.x, w.end.z)
        thick_px = max(3, int(round(w.thickness * scale)))
        color = (232, 224, 212) if w.isExterior else (175, 168, 154)
        cv2.line(canvas, p1, p2, color, thick_px, cv2.LINE_AA)

    # Draw openings (clear wall band + door arc or window cyan bar)
    for d in data.doors:
        wl = wall_map.get(d.wallId)
        if not wl:
            continue
        wlen = max(1e-6, math.hypot(wl.end.x - wl.start.x, wl.end.z - wl.start.z))
        ux, uz = (wl.end.x - wl.start.x) / wlen, (wl.end.z - wl.start.z) / wlen
        s = to_px(wl.start.x + ux * d.offsetAlongWall, wl.start.z + uz * d.offsetAlongWall)
        e = to_px(wl.start.x + ux * (d.offsetAlongWall + d.width), wl.start.z + uz * (d.offsetAlongWall + d.width))
        t = max(4, int(round(wl.thickness * scale)) + 2)
        cv2.line(canvas, s, e, (18, 13, 9), t)
        accent = (84, 179, 234) if d.isMainEntrance else (110, 195, 240)
        cv2.circle(canvas, s, max(3, int(d.width * scale * 0.12)), accent, -1)
        cv2.line(canvas, s, e, accent, 2, cv2.LINE_AA)

    for wn in data.windows:
        wl = wall_map.get(wn.wallId)
        if not wl:
            continue
        wlen = max(1e-6, math.hypot(wl.end.x - wl.start.x, wl.end.z - wl.start.z))
        ux, uz = (wl.end.x - wl.start.x) / wlen, (wl.end.z - wl.start.z) / wlen
        s = to_px(wl.start.x + ux * wn.offsetAlongWall, wl.start.z + uz * wn.offsetAlongWall)
        e = to_px(wl.start.x + ux * (wn.offsetAlongWall + wn.width), wl.start.z + uz * (wn.offsetAlongWall + wn.width))
        t = max(4, int(round(wl.thickness * scale)) + 2)
        cv2.line(canvas, s, e, (18, 13, 9), t)
        cv2.line(canvas, s, e, (250, 190, 90), 3, cv2.LINE_AA)

    # Room labels
    for r in data.rooms:
        c = r.centroid
        if not c:
            continue
        tx, ty = to_px(c.x, c.z)
        label = r.name[:16]
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.45, 1)
        cv2.putText(canvas, label, (tx - tw // 2, ty - 2), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (238, 236, 228), 1, cv2.LINE_AA)
        dim_lbl = f"{r.width:.1f}x{r.length:.1f}m"
        (dw, _), _ = cv2.getTextSize(dim_lbl, cv2.FONT_HERSHEY_SIMPLEX, 0.34, 1)
        cv2.putText(canvas, dim_lbl, (tx - dw // 2, ty + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.34, (165, 185, 205), 1, cv2.LINE_AA)

    # Overall title badge & dimensions footer
    badge = f"{data.metadata.projectName[:28]}  |  {data.bounds.width:.1f}m x {data.bounds.length:.1f}m"
    mode_tag = "GEMINI + CV" if data.metadata.geminiUsed else "CV-ONLY"
    scale_tag = "VERIFIED" if data.scale.verified else "ESTIMATED"
    cv2.putText(canvas, badge, (24, 34), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (238, 232, 220), 1, cv2.LINE_AA)
    cv2.putText(canvas, f"{mode_tag}  •  SCALE: {scale_tag}", (24, height - 20), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (84, 179, 234), 1, cv2.LINE_AA)

    ok, buf = cv2.imencode(".png", canvas)
    return base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""


def render_annotated_overlay_b64(color_bgr: np.ndarray, data: StructuralReconstruction) -> str:
    """Return a resized preview of the original blueprint encoded as base64 PNG."""
    h, w = color_bgr.shape[:2]
    max_s = 1000.0
    if max(h, w) > max_s:
        r = max_s / max(h, w)
        img = cv2.resize(color_bgr, (int(w * r), int(h * r)), interpolation=cv2.INTER_AREA)
    else:
        img = color_bgr
    ok, buf = cv2.imencode(".png", img)
    return base64.b64encode(buf.tobytes()).decode("ascii") if ok else ""
