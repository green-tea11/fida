"""Выпускает фирменные ресурсы Fida из геометрии logo.py — одного источника для всех форм знака.

1) Иконки приложения (PNG) в CourseApp/assets: монограмма «fi» с шаром вместо точки над i.
2) Модуль CourseApp/src/components/ui/brandGeometry.ts — та же геометрия для react-native-svg
   (надпись «fida» на экранах приложения рисуется вектором).

Запуск: python docs/brand/export_assets.py
"""
from __future__ import annotations

import json
import math
import os

from PIL import Image, ImageDraw

from logo import ASC, AX, BASE, DX, FX, IX, STROKE, TITTLE_Y, XH, fibonacci_points

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ASSETS = os.path.join(ROOT, "CourseApp", "assets")
TS_OUT = os.path.join(ROOT, "CourseApp", "src", "components", "ui", "brandGeometry.ts")
WHITE = (244, 244, 244)
BLACK = (0, 0, 0)
SS = 4  # сглаживание: рисуем в 4 раза крупнее и уменьшаем
TITTLE_KIND = "sparse"  # шар над i — вариант, который выбрал автор (редкий шар)

R_BOWL = (BASE - XH) / 2 - STROKE / 2
CY_BOWL = (BASE + XH) / 2


def arc(cx, cy, r, a0, a1, step=2.0):
    """Точки дуги (углы в градусах, y вниз — как в SVG)."""
    n = max(8, int(abs(a1 - a0) / step))
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * k / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * k / n))) for k in range(n + 1)]


def strokes(letters: str):
    """Линии букв (ломаные), ширина — STROKE, концы и стыки скруглены."""
    out = []
    if "f" in letters:
        out.append([(FX, BASE), (FX, ASC + 34)] + arc(FX + 34, ASC + 34, 34, 180, 270)[1:] + [(FX + 52, ASC)])
        out.append([(FX - 22, XH + 4), (FX + 40, XH + 4)])
    if "i" in letters:
        out.append([(IX, BASE), (IX, XH + 4)])
    if "d" in letters:
        out.append(arc(DX, CY_BOWL, R_BOWL, 0, 360))
        out.append([(DX + R_BOWL, BASE), (DX + R_BOWL, ASC)])
    if "a" in letters:
        out.append(arc(AX, CY_BOWL, R_BOWL, 0, 360))
        out.append([(AX + R_BOWL, BASE), (AX + R_BOWL, XH + 6)])
    return out


def tittle_dots():
    """Шар над i: (x, y, радиус, непрозрачность), от дальних точек к ближним."""
    radius, count, rmin, rmax, omin = (15, 26, 1.1, 2.6, 0.35) if TITTLE_KIND == "sparse" else (17, 72, 1.05, 2.25, 0.55)
    dots = []
    for x, y, d in sorted(fibonacci_points(radius, count), key=lambda p: p[2]):
        if d < -0.12:
            continue
        t = (d + 1) / 2
        dots.append((IX + x, TITTLE_Y - y, rmin + (rmax - rmin) * t, omin + (1 - omin) * t))
    return dots


def bbox(letters: str):
    right = {"fi": IX + STROKE / 2, "fida": AX + R_BOWL + STROKE / 2}[letters]
    top = min(y - r for _, y, r, _ in tittle_dots())
    return FX - 22 - STROKE / 2, top, right, BASE + STROKE / 2


def render(letters: str, canvas: int, fraction: float, color, background):
    """Знак по центру квадрата canvas×canvas, большая сторона знака = fraction стороны холста."""
    size = canvas * SS
    img = Image.new("RGBA", (size, size), background)
    draw = ImageDraw.Draw(img)
    x0, y0, x1, y1 = bbox(letters)
    k = size * fraction / max(x1 - x0, y1 - y0)
    ox = size / 2 - k * (x0 + x1) / 2
    oy = size / 2 - k * (y0 + y1) / 2
    tx = lambda p: (ox + k * p[0], oy + k * p[1])  # noqa: E731
    w = STROKE * k
    solid = (*color, 255)
    for line in strokes(letters):
        # «штамп» кругом вдоль линии: ровные края на дугах, круглые концы и стыки
        pts = [tx(p) for p in line]
        step = max(1.0, w / 8)
        for (ax_, ay_), (bx_, by_) in zip(pts, pts[1:]):
            n = max(1, int(math.hypot(bx_ - ax_, by_ - ay_) / step))
            for j in range(n + 1):
                cx, cy = ax_ + (bx_ - ax_) * j / n, ay_ + (by_ - ay_) * j / n
                draw.ellipse([cx - w / 2, cy - w / 2, cx + w / 2, cy + w / 2], fill=solid)
    opaque = background[3] == 255 if len(background) == 4 else True
    for x, y, r, o in tittle_dots():
        cx, cy = tx((x, y))
        rr = r * k
        if opaque:  # на непрозрачном фоне смешиваем цвет с фоном
            fill = tuple(round(c * o + b * (1 - o)) for c, b in zip(color, background[:3])) + (255,)
        else:
            fill = (*color, round(255 * o))
        draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=fill)
    return img.resize((canvas, canvas), Image.LANCZOS)


def save(img, name, mode="RGBA"):
    img.convert(mode).save(os.path.join(ASSETS, name), optimize=True)
    print("иконка", name, img.size)


def write_geometry() -> None:
    """Геометрия для приложения: пути букв, чаши, шар над i и рамки для «fida» и «fi»."""
    s2 = lambda v: round(v, 2)  # noqa: E731
    paths = {
        "f": [
            f"M{FX},{BASE} V{ASC + 34} A34,34 0 0 1 {FX + 34},{ASC} H{FX + 52}",
            f"M{FX - 22},{XH + 4} H{FX + 40}",
        ],
        "i": [f"M{IX},{BASE} V{XH + 4}"],
        "d": [f"M{s2(DX + R_BOWL)},{BASE} V{ASC}"],
        "a": [f"M{s2(AX + R_BOWL)},{BASE} V{XH + 6}"],
    }
    bowls = [{"cx": DX, "cy": CY_BOWL, "r": R_BOWL}, {"cx": AX, "cy": CY_BOWL, "r": R_BOWL}]
    dots = [{"cx": s2(x), "cy": s2(y), "r": s2(r), "o": s2(o)} for x, y, r, o in tittle_dots()]
    boxes = {}
    for letters in ("fida", "fi"):
        x0, y0, x1, y1 = bbox(letters)
        boxes[letters] = [s2(x0), s2(y0), s2(x1 - x0), s2(y1 - y0)]
    ts = f"""// Сгенерировано docs/brand/export_assets.py — не править вручную.
// Надпись «fida»: буквы из линий толщиной STROKE со скруглёнными концами, точка над i — шар из точек.

export const STROKE = {STROKE};
export const PATHS = {json.dumps(paths, ensure_ascii=False)} as const;
export const BOWLS = {json.dumps(bowls)} as const;
export const TITTLE_DOTS = {json.dumps(dots)} as const;
/** Рамки (x, y, ширина, высота) для полной надписи и для монограммы «fi». */
export const VIEW_BOXES = {json.dumps(boxes)} as const;
"""
    with open(TS_OUT, "w", encoding="utf-8") as fh:
        fh.write(ts)
    print("геометрия ->", TS_OUT)


def main() -> None:
    clear = (0, 0, 0, 0)
    save(render("fi", 1024, 0.56, WHITE, (*BLACK, 255)), "icon.png", "RGB")
    save(render("fi", 512, 0.42, WHITE, clear), "android-icon-foreground.png")
    save(Image.new("RGBA", (512, 512), (*BLACK, 255)), "android-icon-background.png")
    save(render("fi", 432, 0.42, WHITE, clear), "android-icon-monochrome.png")
    save(render("fida", 1024, 0.42, WHITE, clear), "splash-icon.png")
    save(render("fi", 48, 0.74, WHITE, (*BLACK, 255)), "favicon.png")
    write_geometry()


if __name__ == "__main__":
    main()
