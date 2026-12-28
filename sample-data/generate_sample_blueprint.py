"""
Generates a clean, dimensioned residential 2D architectural floor plan (PNG, JPG, PDF)
containing:
- Living Room
- Master Bedroom & Bedroom 2
- Kitchen
- Bathroom
- Interior & Exterior walls (distinct thicknesses)
- Doors with quarter-circle swing arcs
- Windows with double glazing lines
- Main entrance
- Explicit dimension lines & annotations (12.0 m x 10.0 m)

Used strictly as a test/validation fixture for the ArchiVerse 3D reconstruction pipeline.
"""
from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT_DIR = Path(__file__).resolve().parent


def _font(size: int):
    for candidate in ("arial.ttf", "DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/consola.ttf"):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    return ImageFont.load_default()


def generate_sample_floorplan() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # 100 px per meter -> 12.0m = 1200px, 10.0m = 1000px
    ppm = 110
    house_w_m, house_h_m = 12.0, 10.0
    margin_x, margin_y = 260, 220
    img_w = int(house_w_m * ppm + margin_x * 2)
    img_h = int(house_h_m * ppm + margin_y * 2)

    img = Image.new("RGB", (img_w, img_h), (255, 255, 255))
    draw = ImageDraw.Draw(img)

    # Coordinate helper (house meters -> px)
    def px(xm: float, zm: float) -> tuple[int, int]:
        return (int(round(margin_x + xm * ppm)), int(round(margin_y + zm * ppm)))

    def draw_wall(x1, z1, x2, z2, thick_m=0.22):
        p1, p2 = px(x1, z1), px(x2, z2)
        t = max(8, int(round(thick_m * ppm)))
        half = t // 2
        if abs(p1[1] - p2[1]) < 2:
            draw.rectangle([min(p1[0], p2[0]) - half, p1[1] - half, max(p1[0], p2[0]) + half, p1[1] + half], fill=(22, 26, 32))
        else:
            draw.rectangle([p1[0] - half, min(p1[1], p2[1]) - half, p1[0] + half, max(p1[1], p2[1]) + half], fill=(22, 26, 32))

    def cut_gap(x1, z1, x2, z2, thick_m=0.28):
        p1, p2 = px(x1, z1), px(x2, z2)
        t = max(12, int(round(thick_m * ppm)))
        half = t // 2
        if abs(p1[1] - p2[1]) < 2:
            draw.rectangle([min(p1[0], p2[0]), p1[1] - half, max(p1[0], p2[0]), p1[1] + half], fill=(255, 255, 255))
        else:
            draw.rectangle([p1[0] - half, min(p1[1], p2[1]), p1[0] + half, max(p1[1], p2[1])], fill=(255, 255, 255))

    def draw_window(x1, z1, x2, z2):
        cut_gap(x1, z1, x2, z2, 0.30)
        p1, p2 = px(x1, z1), px(x2, z2)
        if abs(p1[1] - p2[1]) < 2:
            y = p1[1]
            draw.rectangle([p1[0], y - 7, p2[0], y + 7], fill=(215, 238, 252))
            draw.line([p1[0], y - 7, p2[0], y - 7], fill=(25, 75, 130), width=3)
            draw.line([p1[0], y, p2[0], y], fill=(35, 115, 190), width=2)
            draw.line([p1[0], y + 7, p2[0], y + 7], fill=(25, 75, 130), width=3)
        else:
            x = p1[0]
            draw.rectangle([x - 7, p1[1], x + 7, p2[1]], fill=(215, 238, 252))
            draw.line([x - 7, p1[1], x - 7, p2[1]], fill=(25, 75, 130), width=3)
            draw.line([x, p1[1], x, p2[1]], fill=(35, 115, 190), width=2)
            draw.line([x + 7, p1[1], x + 7, p2[1]], fill=(25, 75, 130), width=3)

    def draw_door_h(x1, x2, z, swing_up=True):
        cut_gap(x1, z, x2, z, 0.30)
        p1, p2 = px(x1, z), px(x2, z)
        r = p2[0] - p1[0]
        if swing_up:
            draw.line([p1[0], p1[1], p1[0], p1[1] - r], fill=(40, 45, 55), width=4)
            draw.arc([p1[0] - r, p1[1] - r, p1[0] + r, p1[1] + r], start=270, end=360, fill=(75, 85, 100), width=2)
        else:
            draw.line([p1[0], p1[1], p1[0], p1[1] + r], fill=(40, 45, 55), width=4)
            draw.arc([p1[0] - r, p1[1] - r, p1[0] + r, p1[1] + r], start=0, end=90, fill=(75, 85, 100), width=2)

    def draw_door_v(x, z1, z2, swing_right=True):
        cut_gap(x, z1, x, z2, 0.30)
        p1, p2 = px(x, z1), px(x, z2)
        r = p2[1] - p1[1]
        if swing_right:
            draw.line([p1[0], p1[1], p1[0] + r, p1[1]], fill=(40, 45, 55), width=4)
            draw.arc([p1[0] - r, p1[1] - r, p1[0] + r, p1[1] + r], start=0, end=90, fill=(75, 85, 100), width=2)
        else:
            draw.line([p1[0], p1[1], p1[0] - r, p1[1]], fill=(40, 45, 55), width=4)
            draw.arc([p1[0] - r, p1[1] - r, p1[0] + r, p1[1] + r], start=90, end=180, fill=(75, 85, 100), width=2)

    # Outer border frame (architectural sheet margin)
    draw.rectangle([36, 36, img_w - 36, img_h - 36], outline=(180, 188, 198), width=2)

    # Exterior shell walls (0.24 m thick)
    draw_wall(0, 0, 12, 0, 0.24)     # North
    draw_wall(0, 10, 12, 10, 0.24)   # South
    draw_wall(0, 0, 0, 10, 0.24)     # West
    draw_wall(12, 0, 12, 10, 0.24)   # East

    # Interior partition walls (0.14 m thick)
    # Layout:
    # Top row (z: 0..5.2): Master Bedroom (0..4.8), Living Room (4.8..12.0)?
    # Actually even cleaner 2-row architectural plan with central hallway feel:
    # Left wing (x: 0..6.5): Living Room (z: 4.6..10.0), Master Bedroom (x:0..5.0, z:0..4.6)
    # Right wing: Bedroom 2 (x: 7.4..12.0, z: 0..4.6), Bathroom (x: 5.0..7.4, z: 0..4.6), Kitchen (x: 6.5..12.0, z: 4.6..10.0)
    draw_wall(0, 4.6, 12, 4.6, 0.14)    # Middle horizontal divider
    draw_wall(5.0, 0, 5.0, 4.6, 0.14)   # Master Bed | Bath
    draw_wall(7.6, 0, 7.6, 4.6, 0.14)   # Bath | Bedroom 2
    draw_wall(6.8, 4.6, 6.8, 10, 0.14)  # Living | Kitchen

    # Doors (real openings with quarter-circle swing arcs)
    draw_door_h(2.7, 3.8, 10.0, swing_up=True)    # Main Entrance into Living Room
    draw_door_h(3.2, 4.2, 4.6, swing_up=True)     # Living -> Master Bedroom
    draw_door_h(5.6, 6.5, 4.6, swing_up=True)     # Living -> Bathroom
    draw_door_h(8.2, 9.2, 4.6, swing_up=True)     # Kitchen -> Bedroom 2
    draw_door_v(6.8, 6.5, 7.6, swing_right=True)  # Living -> Kitchen

    # Windows (double glazing + cyan glass tint)
    draw_window(1.4, 0, 3.4, 0)       # Master Bedroom North Window
    draw_window(5.8, 0, 6.8, 0)       # Bathroom North Window
    draw_window(9.0, 0, 10.9, 0)      # Bedroom 2 North Window
    draw_window(12, 1.5, 12, 3.3)     # Bedroom 2 East Window
    draw_window(12, 6.4, 12, 8.4)     # Kitchen East Window
    draw_window(0, 6.4, 0, 8.4)       # Living West Window
    draw_window(8.6, 10, 10.6, 10)    # Kitchen South Window
    draw_window(4.6, 10, 6.0, 10)     # Living South Window

    # Room Labels & Printed Explicit Dimensions
    f_title = _font(28)
    f_sub = _font(20)
    f_dim = _font(20)
    f_hdr = _font(26)

    rooms_txt = [
        (2.5, 2.3, "MASTER BEDROOM", "5.0m x 4.6m"),
        (6.3, 2.3, "BATHROOM", "2.6m x 4.6m"),
        (9.8, 2.3, "BEDROOM 2", "4.4m x 4.6m"),
        (3.4, 7.3, "LIVING ROOM", "6.8m x 5.4m"),
        (9.4, 7.3, "KITCHEN", "5.2m x 5.4m"),
    ]
    for xm, zm, name, dim in rooms_txt:
        cx, cy = px(xm, zm)
        tb = draw.textbbox((0, 0), name, font=f_title)
        draw.text((cx - (tb[2] - tb[0]) // 2, cy - 26), name, fill=(45, 55, 70), font=f_title)
        db = draw.textbbox((0, 0), dim, font=f_sub)
        draw.text((cx - (db[2] - db[0]) // 2, cy + 10), dim, fill=(95, 108, 125), font=f_sub)

    # Main Entrance tag
    ex, ey = px(3.25, 10.55)
    ent = "MAIN ENTRANCE"
    eb = draw.textbbox((0, 0), ent, font=f_sub)
    draw.text((ex - (eb[2] - eb[0]) // 2, ey), ent, fill=(180, 95, 20), font=f_sub)

    # Dimension lines (outside walls, thin so OpenCV separates from thick walls!)
    dim_col = (70, 95, 128)
    # Top overall width 12.0 m
    tl, tr = px(0, -0.95), px(12, -0.95)
    draw.line([tl, tr], fill=dim_col, width=2)
    draw.line([px(0, -0.3), px(0, -1.15)], fill=dim_col, width=1)
    draw.line([px(12, -0.3), px(12, -1.15)], fill=dim_col, width=1)
    w_lbl = "12.0 m"
    wb = draw.textbbox((0, 0), w_lbl, font=f_dim)
    draw.text(((tl[0] + tr[0]) // 2 - (wb[2] - wb[0]) // 2, tl[1] - 28), w_lbl, fill=dim_col, font=f_dim)

    # Left overall length 10.0 m
    lt, lb = px(-0.95, 0), px(-0.95, 10)
    draw.line([lt, lb], fill=dim_col, width=2)
    draw.line([px(-0.3, 0), px(-1.15, 0)], fill=dim_col, width=1)
    draw.line([px(-0.3, 10), px(-1.15, 10)], fill=dim_col, width=1)
    l_lbl = "10.0 m"
    draw.text((lt[0] - 88, (lt[1] + lb[1]) // 2 - 12), l_lbl, fill=dim_col, font=f_dim)

    # Header / Title Block
    draw.text((70, 56), "SAMPLE RESIDENTIAL FLOOR PLAN — ARCHIVERSE 3D TEST FIXTURE", fill=(28, 36, 48), font=f_hdr)
    draw.text((70, 94), "Overall: 12.0 m x 10.0 m  |  Ceiling Height: 2.8 m  |  Scale 1:100  |  All units in meters", fill=(90, 105, 122), font=f_sub)

    png_path = OUT_DIR / "sample_house_floorplan.png"
    jpg_path = OUT_DIR / "sample_house_floorplan.jpg"
    pdf_path = OUT_DIR / "sample_house_floorplan.pdf"

    img.save(png_path, format="PNG")
    img.save(jpg_path, format="JPEG", quality=94)
    img.save(pdf_path, format="PDF", resolution=150.0)
    print(f"Generated:\n - {png_path}\n - {jpg_path}\n - {pdf_path}")


if __name__ == "__main__":
    generate_sample_floorplan()
