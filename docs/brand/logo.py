"""Логотип Fida: три концепции знака из точек и надпись «fida», всё в векторе (SVG).

Fida — от лат. fidus, «верный». Знак продолжает образ приложения: шар из точек.
Запуск: python docs/brand/logo.py  → SVG в docs/brand/, превью — docs/brand/preview.html
"""
from __future__ import annotations

import math
import os

OUT = os.path.dirname(os.path.abspath(__file__))
WHITE, BLACK = "#f4f4f4", "#000000"


def rot_x(p, a):
    x, y, z = p
    return x, y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a)


def rot_z(p, a):
    x, y, z = p
    return x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z


def sphere_points(radius, gap, tilt=math.radians(18), latitudes=range(-75, 76, 15)):
    """Точки на параллелях сферы, наклонённой к зрителю: (x, y, глубина от −1 до 1)."""
    points = []
    for lat in latitudes:
        phi = math.radians(lat)
        ring = radius * math.cos(phi)
        count = max(6, round(2 * math.pi * ring / gap))
        for k in range(count):
            theta = 2 * math.pi * k / count + (lat / 15) * 0.21  # сдвиг рядов — точки не выстраиваются в столбцы
            x, y, z = rot_x((ring * math.cos(theta), radius * math.sin(phi), ring * math.sin(theta)), tilt)
            points.append((x, y, z / radius))
    return points


def fibonacci_points(radius, count, tilt=math.radians(16)):
    """Равномерно разложенные точки сферы (золотой угол): (x, y, глубина от −1 до 1)."""
    golden = math.pi * (3 - math.sqrt(5))
    points = []
    for i in range(count):
        y = 1 - 2 * (i + 0.5) / count
        ring = math.sqrt(1 - y * y)
        theta = golden * i
        x, y3, z = rot_x((radius * ring * math.cos(theta), radius * y, radius * ring * math.sin(theta)), tilt)
        points.append((x, y3, z / radius))
    return points


def dot(cx, cy, r, color, opacity=1.0):
    op = "" if opacity >= 0.999 else f' fill-opacity="{opacity:.2f}"'
    return f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.2f}" fill="{color}"{op}/>'


def draw_sphere(cx, cy, radius, color, count=520, rmin=1.6, rmax=6.0):
    parts = []
    for x, y, d in sorted(fibonacci_points(radius, count), key=lambda p: p[2]):
        if d < -0.12:
            continue  # задняя половина не видна
        t = (d + 1) / 2
        parts.append(dot(cx + x, cy - y, rmin + (rmax - rmin) * t, color, 0.28 + 0.72 * t))
    return parts


def svg(body, size=512, bg=None):
    back = f'<rect width="{size}" height="{size}" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">{back}{"".join(body)}</svg>'


# ---------- 1. «Сфера» — шар из точек, как в приложении ----------

def concept_sphere(color):
    return draw_sphere(256, 256, 190, color)


# ---------- 2. «Верный спутник» — шар и орбита с одной яркой точкой ----------

def concept_companion(color):
    cx, cy, radius = 256, 262, 124
    items = []  # (глубина, svg) — рисуем от дальних к ближним, чтобы орбита шла и за шаром, и перед ним
    for x, y, d in fibonacci_points(radius, 300):
        if d < -0.1:
            continue
        t = (d + 1) / 2
        items.append((d * radius, dot(cx + x, cy - y, 1.3 + 3.9 * t, color, 0.28 + 0.72 * t)))
    orbit_r, count = 228, 90
    tilt, spin = math.radians(13), math.radians(-17)
    satellite_k = 8
    for k in range(count):
        a = 2 * math.pi * k / count
        x, y, z = rot_z(rot_x((orbit_r * math.cos(a), 0, orbit_r * math.sin(a)), tilt), spin)
        if z < 0 and x * x + y * y < (radius + 6) ** 2:
            continue  # орбита за шаром
        if k == satellite_k:
            items.append((z, dot(cx + x, cy - y, 14, color)))
            continue
        depth = (z / orbit_r + 1) / 2
        items.append((z, dot(cx + x, cy - y, 1.8 + 1.9 * depth, color, 0.3 + 0.7 * depth)))
    return [svg_part for _, svg_part in sorted(items, key=lambda item: item[0])]


# ---------- 3. «Союз» — два круга из точек, общее поле в пересечении ----------

def concept_union(color):
    parts = []
    r, off, gap = 150, 72, 16
    centers = [(256 - off, 256), (256 + off, 256)]
    for (cx, cy) in centers:
        count = round(2 * math.pi * r / gap)
        for k in range(count):
            a = 2 * math.pi * k / count
            x, y = cx + r * math.cos(a), cy + r * math.sin(a)
            other = centers[1] if (cx, cy) == centers[0] else centers[0]
            inside_other = math.hypot(x - other[0], y - other[1]) < r - 4
            parts.append(dot(x, y, 3.0, color, 0.45 if inside_other else 1.0))
    # пересечение — общая память человека и ассистента: плотная сетка ярких точек
    step = 17
    for j in range(-12, 13):
        for i in range(-12, 13):
            x = 256 + i * step + (step / 2 if j % 2 else 0)
            y = 256 + j * step * 0.866
            if all(math.hypot(x - cx, y - cy) < r - 10 for cx, cy in centers):
                parts.append(dot(x, y, 3.4, color))
    return parts


# ---------- надпись «fida»: геометрические буквы из линий, точка над i — маленький шар ----------

BASE, XH, ASC, STROKE = 200, 104, 62, 17
FX, IX, DX, AX = 40, 134, 210, 326
TITTLE_Y = ASC + 6  # центр точки над i


def tittle(color, kind, cx=IX, cy=TITTLE_Y):
    """Точка над i: sparse — редкий шар (первая версия), dense — плотный шар, solid — сплошная точка."""
    if kind == "solid":
        return [dot(cx, cy, 11.5, color)]
    radius, count, rmin, rmax, omin = (15, 26, 1.1, 2.6, 0.35) if kind == "sparse" else (17, 72, 1.05, 2.25, 0.55)
    parts = []
    for x, y, d in sorted(fibonacci_points(radius, count), key=lambda p: p[2]):
        if d < -0.12:
            continue
        t = (d + 1) / 2
        parts.append(dot(cx + x, cy - y, rmin + (rmax - rmin) * t, color, omin + (1 - omin) * t))
    return parts


def letters(color):
    s = f'fill="none" stroke="{color}" stroke-width="{STROKE}" stroke-linecap="round"'
    r = (BASE - XH) / 2 - STROKE / 2  # радиус чаш d и a
    cy = (BASE + XH) / 2
    return {
        "f": [
            f'<path d="M{FX},{BASE} V{ASC + 34} A34,34 0 0 1 {FX + 34},{ASC} H{FX + 52}" {s}/>',  # ножка и крючок
            f'<path d="M{FX - 22},{XH + 4} H{FX + 40}" {s}/>',  # перекладина
        ],
        "i": [f'<path d="M{IX},{BASE} V{XH + 4}" {s}/>'],
        "d": [f'<circle cx="{DX}" cy="{cy}" r="{r}" {s}/>', f'<path d="M{DX + r},{BASE} V{ASC}" {s}/>'],
        "a": [f'<circle cx="{AX}" cy="{cy}" r="{r}" {s}/>', f'<path d="M{AX + r},{BASE} V{XH + 6}" {s}/>'],
    }


def wordmark(color, kind="dense"):
    parts = letters(color)
    return parts["f"] + parts["i"] + parts["d"] + parts["a"] + tittle(color, kind), (0, 30, 394, 200)


def wordmark_svg(color, bg=None, kind="dense"):
    body, (x, y, w, h) = wordmark(color, kind)
    back = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {w} {h}" width="{w * 2}" height="{h * 2}">{back}{"".join(body)}</svg>'


def fi_icon(color, bg=BLACK, kind="dense"):
    """Иконка-монограмма «fi» из той же надписи: f и i с шаром вместо точки, по центру квадрата."""
    parts = letters(color)
    left, right = FX - 22 - STROKE / 2, IX + STROKE / 2
    top, bottom = TITTLE_Y - 18, BASE + STROKE / 2
    k = 2.25
    tx = 256 - k * (left + right) / 2
    ty = 256 - k * (top + bottom) / 2
    group = "".join(parts["f"] + parts["i"] + tittle(color, kind))
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" fill="{bg}"/><g transform="translate({tx:.1f},{ty:.1f}) scale({k})">{group}</g></svg>'


def orb_icon(color, bg=BLACK):
    """Иконка — один шар, как точка над i, только крупно."""
    return svg(draw_sphere(256, 256, 176, color, count=420, rmin=2.0, rmax=7.2), bg=bg)


CONCEPTS = {
    "sphere": ("1. Сфера", "шар из точек — продолжает образ приложения", concept_sphere),
    "companion": ("2. Верный спутник", "шар и орбита с одной яркой точкой: Fida — верный спутник", concept_companion),
    "union": ("3. Союз", "два круга — человек и ассистент; в пересечении общая память", concept_union),
}


def icon_svg(fn):
    """Иконка приложения: знак на чёрном квадрате со скруглением (маску делает система)."""
    return svg(fn(WHITE), bg=BLACK)


def main() -> None:
    cards = []
    for key, (title, note, fn) in CONCEPTS.items():
        for variant, color, bg in (("white", WHITE, None), ("black", BLACK, None)):
            with open(os.path.join(OUT, f"fida-{key}-{variant}.svg"), "w", encoding="utf-8") as fh:
                fh.write(svg(fn(color), bg=bg))
        icon = icon_svg(fn)
        sizes = "".join(f'<div class="sz"><div class="ic" style="width:{n}px;height:{n}px">{icon}</div><span>{n}</span></div>' for n in (96, 48, 32, 16))
        cards.append(f"""
<section>
  <h2>{title}</h2><p>{note}</p>
  <div class="row">
    <div class="tile dark">{svg(fn(WHITE))}</div>
    <div class="tile light">{svg(fn(BLACK))}</div>
    <div class="col"><div class="app">{icon}</div><div class="sizes">{sizes}</div></div>
  </div>
</section>""")
    for variant, color in (("white", WHITE), ("black", BLACK)):
        with open(os.path.join(OUT, f"fida-wordmark-{variant}.svg"), "w", encoding="utf-8") as fh:
            fh.write(wordmark_svg(color))
    lockup_dark = f'<div class="lock dark"><div class="mark">{svg(concept_companion(WHITE))}</div><div class="word">{wordmark_svg(WHITE)}</div></div>'
    lockup_light = f'<div class="lock light"><div class="mark">{svg(concept_companion(BLACK))}</div><div class="word">{wordmark_svg(BLACK)}</div></div>'
    html = f"""<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Fida — логотип</title>
<style>
body{{margin:0;background:#0a0a0a;color:#f4f4f4;font:15px/1.4 system-ui,sans-serif;padding:32px 40px}}
h1{{font-weight:600;margin:0 0 4px}} h2{{margin:28px 0 2px;font-weight:600}} p{{margin:0 0 12px;color:#a1a1a1}}
.row{{display:flex;gap:20px;align-items:center}}
.tile{{width:220px;height:220px;border-radius:18px;display:flex;align-items:center;justify-content:center}}
.tile svg{{width:200px;height:200px}} .dark{{background:#000;border:1px solid #222}} .light{{background:#fff}}
.col{{display:flex;flex-direction:column;gap:12px}}
.app{{width:132px;height:132px;border-radius:30px;overflow:hidden;border:1px solid #222}} .app svg{{width:100%;height:100%;display:block}}
.sizes{{display:flex;gap:14px;align-items:flex-end}} .sz{{display:flex;flex-direction:column;align-items:center;gap:4px;color:#777;font-size:12px}}
.ic{{border-radius:22%;overflow:hidden}} .ic svg{{width:100%;height:100%;display:block}}
.locks{{display:flex;gap:20px;margin-top:10px}}
.lock{{display:flex;align-items:center;gap:6px;padding:18px 28px;border-radius:18px}} .lock .mark svg{{width:120px;height:120px}} .lock .word svg{{width:260px;height:auto}}
</style></head><body>
<h1>Fida</h1><p>лат. <i>fidus</i> — «верный». Три концепции знака и надпись.</p>
{''.join(cards)}
<h2>Надпись и знак вместе</h2><p>для заставки, сайта и титульных экранов; точка над «i» — маленький шар</p>
<div class="locks">{lockup_dark}{lockup_light}</div>
</body></html>"""
    with open(os.path.join(OUT, "preview.html"), "w", encoding="utf-8") as fh:
        fh.write(html)
    print("готово:", os.path.join(OUT, "preview.html"))


def wordmark_preview() -> None:
    """Сравнение вариантов точки над i и иконок на основе надписи."""
    kinds = [("sparse", "А. Редкий шар (первая версия)"), ("dense", "Б. Плотный шар"), ("solid", "В. Сплошная точка")]
    rows = []
    for kind, title in kinds:
        small = "".join(f'<div class="small" style="width:{w}px">{wordmark_svg(WHITE, kind=kind)}</div>' for w in (160, 96))
        rows.append(f"""<section><h2>{title}</h2><div class="row">
<div class="wm dark">{wordmark_svg(WHITE, kind=kind)}</div><div class="wm light">{wordmark_svg(BLACK, kind=kind)}</div>
<div class="smalls">{small}</div></div></section>""")
    icons = []
    for name, make in (("Монограмма «fi»", lambda: fi_icon(WHITE)), ("Шар", lambda: orb_icon(WHITE))):
        icon = make()
        sizes = "".join(f'<div class="sz"><div class="ic" style="width:{n}px;height:{n}px">{icon}</div><span>{n}</span></div>' for n in (96, 48, 32))
        icons.append(f'<div class="icon"><div class="app">{icon}</div><div class="sizes">{sizes}</div><p>{name}</p></div>')
    for kind in ("dense", "solid"):
        for variant, color in (("white", WHITE), ("black", BLACK)):
            with open(os.path.join(OUT, f"fida-wordmark-{kind}-{variant}.svg"), "w", encoding="utf-8") as fh:
                fh.write(wordmark_svg(color, kind=kind))
    with open(os.path.join(OUT, "fida-icon-fi.svg"), "w", encoding="utf-8") as fh:
        fh.write(fi_icon(WHITE))
    with open(os.path.join(OUT, "fida-icon-orb.svg"), "w", encoding="utf-8") as fh:
        fh.write(orb_icon(WHITE))
    html = f"""<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Fida — надпись</title><style>
body{{margin:0;background:#0a0a0a;color:#f4f4f4;font:15px/1.4 system-ui,sans-serif;padding:28px 40px}}
h1{{margin:0 0 4px;font-weight:600}} h2{{margin:22px 0 10px;font-weight:600}} p{{color:#a1a1a1;margin:6px 0 0}}
.row{{display:flex;gap:18px;align-items:center}}
.wm{{width:300px;height:160px;border-radius:16px;display:flex;align-items:center;justify-content:center}} .wm svg{{width:250px;height:auto}}
.dark{{background:#000;border:1px solid #222}} .light{{background:#fff}}
.smalls{{display:flex;gap:18px;align-items:center;background:#000;border:1px solid #222;border-radius:16px;padding:20px 24px;height:118px;box-sizing:border-box}} .small svg{{width:100%;height:auto;display:block}}
.icons{{display:flex;gap:48px;margin-top:8px}} .app{{width:150px;height:150px;border-radius:34px;overflow:hidden;border:1px solid #222}} .app svg{{width:100%;height:100%;display:block}}
.sizes{{display:flex;gap:12px;align-items:flex-end;margin-top:10px}} .sz{{display:flex;flex-direction:column;align-items:center;gap:4px;color:#777;font-size:12px}}
.ic{{border-radius:22%;overflow:hidden}} .ic svg{{width:100%;height:100%;display:block}}
</style></head><body><h1>Надпись «fida»</h1><p>три варианта точки над «i»; справа — как надпись выглядит мелко</p>
{''.join(rows)}<h2>Иконка приложения на основе надписи</h2><div class="icons">{''.join(icons)}</div></body></html>"""
    with open(os.path.join(OUT, "preview-wordmark.html"), "w", encoding="utf-8") as fh:
        fh.write(html)


if __name__ == "__main__":
    main()
    wordmark_preview()
