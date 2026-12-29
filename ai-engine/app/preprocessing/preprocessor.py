from __future__ import annotations

import io
import math
from dataclasses import dataclass
from typing import Tuple

import cv2
import pymupdf
import numpy as np
from PIL import Image, ImageOps

from app.config import settings
from app.schemas.structural import PreprocessMetrics


@dataclass
class PreprocessedBlueprint:
    color_bgr: np.ndarray
    gray: np.ndarray
    denoised: np.ndarray
    binary_ink: np.ndarray  # 255 = ink/line/wall, 0 = background
    wall_enhanced: np.ndarray  # 255 = strong structural candidates
    metrics: PreprocessMetrics
    source_format: str
    is_colored_plan: bool = False


def _detect_format(filename: str, data: bytes) -> str:
    lower = (filename or "").lower()
    if data[:4] == b"%PDF" or lower.endswith(".pdf"):
        return "pdf"
    if data[:8] == b"\x89PNG\r\n\x1a\n" or lower.endswith(".png"):
        return "png"
    if lower.endswith(".jpeg"):
        return "jpeg"
    if data[:2] == b"\xff\xd8" or lower.endswith(".jpg"):
        return "jpg"
    raise ValueError("Unsupported blueprint format. Allowed formats: PDF, JPG, JPEG, PNG.")


def load_blueprint_bgr(data: bytes, filename: str, page_index: int = 0) -> Tuple[np.ndarray, str, int]:
    fmt = _detect_format(filename, data)

    if fmt == "pdf":
        doc = pymupdf.open(stream=data, filetype="pdf")
        try:
            page_count = len(doc)
            if page_count == 0:
                raise ValueError("Uploaded PDF contains no pages.")
            idx = max(0, min(page_index, page_count - 1))
            page = doc[idx]
            rect = page.rect
            max_side_pt = max(rect.width, rect.height, 1.0)
            # Aim for ~2200px longest side preserving crisp dimension glyphs
            zoom = min(4.0, max(1.5, 2200.0 / max_side_pt))
            mat = pymupdf.Matrix(zoom, zoom)
            pix = page.get_pixmap(matrix=mat, colorspace=pymupdf.csRGB, alpha=False)
            img_np = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
            bgr = cv2.cvtColor(img_np, cv2.COLOR_RGB2BGR)
            return bgr, fmt, page_count
        finally:
            doc.close()

    pil_img = Image.open(io.BytesIO(data))
    pil_img = ImageOps.exif_transpose(pil_img)
    if pil_img.mode in ("RGBA", "LA") or (pil_img.mode == "P" and "transparency" in pil_img.info):
        bg = Image.new("RGB", pil_img.size, (255, 255, 255))
        rgba = pil_img.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[3])
        pil_img = bg
    else:
        pil_img = pil_img.convert("RGB")
    rgb = np.array(pil_img)
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    return bgr, fmt, 1


def _estimate_skew_angle(binary_ink: np.ndarray) -> float:
    """Estimate small rotational tilt (within ±12°) from dominant straight lines."""
    h, w = binary_ink.shape[:2]
    min_len = max(60, int(min(h, w) * 0.08))
    lines = cv2.HoughLinesP(binary_ink, 1, np.pi / 720, threshold=120, minLineLength=min_len, maxLineGap=10)
    if lines is None or len(lines) < 4:
        return 0.0

    deviations: list[float] = []
    weights: list[float] = []
    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        dx = float(x2 - x1)
        dy = float(y2 - y1)
        length = math.hypot(dx, dy)
        if length < min_len:
            continue
        angle = math.degrees(math.atan2(dy, dx))
        # Normalize to nearest cardinal axis deviation in [-45, 45]
        dev = ((angle + 45.0) % 90.0) - 45.0
        if abs(dev) <= 12.0:
            deviations.append(dev)
            weights.append(length)

    if len(deviations) < 4:
        return 0.0

    arr = np.array(deviations, dtype=np.float32)
    wts = np.array(weights, dtype=np.float32)
    order = np.argsort(arr)
    arr, wts = arr[order], wts[order]
    cum = np.cumsum(wts)
    median_dev = float(arr[np.searchsorted(cum, cum[-1] * 0.5)])
    # Avoid micro-rotations that blur crisp CAD pixels
    if abs(median_dev) < 0.35:
        return 0.0
    return median_dev


def _rotate_image(img: np.ndarray, angle_deg: float, border_value) -> np.ndarray:
    h, w = img.shape[:2]
    center = (w / 2.0, h / 2.0)
    mat = cv2.getRotationMatrix2D(center, angle_deg, 1.0)
    cos = abs(mat[0, 0])
    sin = abs(mat[0, 1])
    new_w = int(h * sin + w * cos)
    new_h = int(h * cos + w * sin)
    mat[0, 2] += (new_w / 2.0) - center[0]
    mat[1, 2] += (new_h / 2.0) - center[1]
    return cv2.warpAffine(
        img,
        mat,
        (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=border_value,
    )


def _detect_drawing_boundary(binary_ink: np.ndarray) -> tuple[int, int, int, int]:
    """Crop large outer blank margins while retaining safety padding for dimension labels."""
    h, w = binary_ink.shape[:2]
    ys, xs = np.where(binary_ink > 0)
    if len(xs) < 100:
        return 0, 0, w, h

    # Use percentiles only slightly? No — preserve real dimension labels at perimeter.
    # Instead ignore 1px border frame noise via small opening
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    cleaned = cv2.morphologyEx(binary_ink, cv2.MORPH_OPEN, kernel)
    ys, xs = np.where(cleaned > 0)
    if len(xs) < 50:
        return 0, 0, w, h

    pad = max(24, int(min(w, h) * 0.025))
    x1 = max(0, int(xs.min()) - pad)
    y1 = max(0, int(ys.min()) - pad)
    x2 = min(w, int(xs.max()) + pad)
    y2 = min(h, int(ys.max()) + pad)

    # Don't crop if already tight
    if (x2 - x1) >= w * 0.92 and (y2 - y1) >= h * 0.92:
        return 0, 0, w, h
    if (x2 - x1) < 200 or (y2 - y1) < 200:
        return 0, 0, w, h
    return x1, y1, x2, y2


def preprocess_blueprint(data: bytes, filename: str, page_index: int = 0) -> PreprocessedBlueprint:
    bgr, fmt, page_count = load_blueprint_bgr(data, filename, page_index=page_index)
    orig_h, orig_w = bgr.shape[:2]

    low_res = max(orig_w, orig_h) < settings.min_image_dimension
    scale_applied = 1.0
    max_dim = settings.max_image_dimension
    if max(orig_w, orig_h) > max_dim:
        scale_applied = max_dim / float(max(orig_w, orig_h))
        bgr = cv2.resize(bgr, (int(orig_w * scale_applied), int(orig_h * scale_applied)), interpolation=cv2.INTER_AREA)
    elif max(orig_w, orig_h) < 1200 and max(orig_w, orig_h) >= 300:
        # Upscale moderately small clean plans for sharper CV wall thickness & gap detection
        scale_applied = min(2.0, 1400.0 / float(max(orig_w, orig_h)))
        bgr = cv2.resize(bgr, (int(orig_w * scale_applied), int(orig_h * scale_applied)), interpolation=cv2.INTER_CUBIC)

    # Invert dark-background blueprints (cyanotype/dark CAD exports) to dark-ink-on-light
    gray_raw = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    if float(np.median(gray_raw)) < 110.0:
        bgr = cv2.bitwise_not(bgr)
        gray_raw = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    # Mild edge-preserving noise reduction
    denoised = cv2.bilateralFilter(gray_raw, d=5, sigmaColor=35, sigmaSpace=35)

    # Normalize uneven scan lighting using CLAHE
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    contrast = clahe.apply(denoised)

    # Adaptive thresholding + Otsu blend for B&W/CAD plans; dark-stroke isolation for colored furnished plans
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    sat_ratio = float(np.mean(hsv[:, :, 1] > 40))
    bg_ratio = float(np.mean(denoised > 200))
    is_colored_plan = bg_ratio <= 0.72 and sat_ratio >= 0.10

    block_size = 31 if max(bgr.shape[:2]) > 1400 else 21
    adap = cv2.adaptiveThreshold(
        contrast,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        block_size,
        14,
    )
    if is_colored_plan:
        # On colored/furnished plans (wood floors, shaded beds, brown tables), global Otsu floods entire
        # rooms into ink=255. Keep ONLY crisp dark structural strokes + very dark solid ink (< 86).
        very_dark = (denoised < 86).astype(np.uint8) * 255
        binary_ink = cv2.bitwise_or(adap, very_dark)
    else:
        _, otsu = cv2.threshold(denoised, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        # Use Otsu when image is clean/bimodal (high white ratio), otherwise adaptive
        binary_ink = otsu if bg_ratio > 0.72 else cv2.bitwise_or(adap, otsu)

    # Remove single-pixel speckle noise
    speckle_k = cv2.getStructuringElement(cv2.MORPH_RECT, (2, 2))
    binary_ink = cv2.morphologyEx(binary_ink, cv2.MORPH_OPEN, speckle_k)

    # Deskew if rotated
    deskew_angle = _estimate_skew_angle(binary_ink)
    if abs(deskew_angle) >= 0.35:
        bgr = _rotate_image(bgr, deskew_angle, (255, 255, 255))
        gray_raw = _rotate_image(gray_raw, deskew_angle, 255)
        denoised = _rotate_image(denoised, deskew_angle, 255)
        binary_ink = _rotate_image(binary_ink, deskew_angle, 0)
        _, binary_ink = cv2.threshold(binary_ink, 127, 255, cv2.THRESH_BINARY)

    # Detect and crop large blank borders, then add safe exterior white margin
    # so walls touching image edges never clip flood-fill or glazing detectors.
    cx1, cy1, cx2, cy2 = _detect_drawing_boundary(binary_ink)
    bgr = bgr[cy1:cy2, cx1:cx2]
    gray_raw = gray_raw[cy1:cy2, cx1:cx2]
    denoised = denoised[cy1:cy2, cx1:cx2]
    binary_ink = binary_ink[cy1:cy2, cx1:cx2]

    edge_pad = 24
    bgr = cv2.copyMakeBorder(bgr, edge_pad, edge_pad, edge_pad, edge_pad, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    gray_raw = cv2.copyMakeBorder(gray_raw, edge_pad, edge_pad, edge_pad, edge_pad, cv2.BORDER_CONSTANT, value=255)
    denoised = cv2.copyMakeBorder(denoised, edge_pad, edge_pad, edge_pad, edge_pad, cv2.BORDER_CONSTANT, value=255)
    binary_ink = cv2.copyMakeBorder(binary_ink, edge_pad, edge_pad, edge_pad, edge_pad, cv2.BORDER_CONSTANT, value=0)

    # Build line-enhanced structural candidate mask (long H/V strokes)
    h, w = binary_ink.shape[:2]
    line_len = max(18, int(min(h, w) * 0.025))
    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (line_len, 1))
    v_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, line_len))
    h_lines = cv2.morphologyEx(binary_ink, cv2.MORPH_OPEN, h_kernel)
    v_lines = cv2.morphologyEx(binary_ink, cv2.MORPH_OPEN, v_kernel)
    wall_enhanced = cv2.bitwise_or(h_lines, v_lines)

    metrics = PreprocessMetrics(
        originalWidth=orig_w,
        originalHeight=orig_h,
        processedWidth=w,
        processedHeight=h,
        deskewAngleDeg=round(deskew_angle, 3),
        pageCount=page_count,
        pageIndex=max(0, min(page_index, page_count - 1)),
        lowResolutionWarning=low_res,
        boundaryCropBox=[cx1, cy1, cx2, cy2],
        scaleFactorApplied=round(scale_applied, 4),
    )

    return PreprocessedBlueprint(
        color_bgr=bgr,
        gray=gray_raw,
        denoised=denoised,
        binary_ink=binary_ink,
        wall_enhanced=wall_enhanced,
        metrics=metrics,
        source_format=fmt,
        is_colored_plan=is_colored_plan,
    )
