from __future__ import annotations

import math
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

W, H = 1080, 1920
ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = ROOT.parent
FONT_DIR = Path(r"C:\Windows\Fonts")

PALETTE = {
    "bg": (8, 12, 18),
    "panel": (15, 21, 30),
    "panel_alt": (20, 28, 39),
    "text": (237, 242, 248),
    "muted": (143, 157, 176),
    "dim": (91, 104, 123),
    "line": (42, 54, 70),
    "green": (61, 220, 132),
    "green_dark": (31, 155, 94),
    "blue": (91, 157, 255),
    "teal": (76, 208, 197),
    "violet": (155, 135, 255),
    "amber": (255, 184, 77),
    "orange": (255, 159, 69),
    "danger": (255, 92, 92),
}

FONT_PATHS = {
    "zh_display": FONT_DIR / "msyhbd.ttc",
    "zh_body": FONT_DIR / "msyh.ttc",
    "en_display": FONT_DIR / "segoeuib.ttf",
    "en_semibold": FONT_DIR / "seguisb.ttf",
    "en_body": FONT_DIR / "segoeui.ttf",
    "mono": FONT_DIR / "CascadiaMono.ttf",
}


def check_fonts() -> None:
    missing = [str(path) for path in FONT_PATHS.values() if not path.exists()]
    if missing:
        raise SystemExit("Missing font(s):\n" + "\n".join(missing))


@lru_cache(maxsize=256)
def font(kind: str, size: int) -> ImageFont.FreeTypeFont:
    path = FONT_PATHS[kind]
    if not path.exists():
        raise FileNotFoundError(path)
    return ImageFont.truetype(str(path), size=size)


def display_font(lang: str, size: int) -> ImageFont.FreeTypeFont:
    return font("zh_display" if lang == "zh" else "en_display", size)


def body_font(lang: str, size: int) -> ImageFont.FreeTypeFont:
    return font("zh_body" if lang == "zh" else "en_body", size)


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def ease_out_cubic(value: float) -> float:
    value = clamp(value)
    return 1.0 - (1.0 - value) ** 3


def ease_in_out(value: float) -> float:
    value = clamp(value)
    return value * value * (3.0 - 2.0 * value)


def rgba(color: tuple[int, int, int], alpha: int) -> tuple[int, int, int, int]:
    return color[0], color[1], color[2], int(alpha)


def blend_color(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    t = clamp(t)
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def text_width(value: str, fnt: ImageFont.FreeTypeFont) -> float:
    return max(fnt.getlength(line) for line in value.split("\n"))


def fit_font(
    value: str,
    kind: str,
    max_width: float,
    start_size: int,
    min_size: int = 34,
) -> ImageFont.FreeTypeFont:
    for size in range(start_size, min_size - 1, -1):
        candidate = font(kind, size)
        if text_width(value, candidate) <= max_width:
            return candidate
    return font(kind, min_size)


def draw_text(
    draw: ImageDraw.ImageDraw,
    xy: tuple[float, float],
    value: str,
    fnt: ImageFont.FreeTypeFont,
    fill: tuple[int, int, int] | tuple[int, int, int, int],
    spacing: int = 12,
    align: str = "left",
) -> None:
    draw.multiline_text(xy, value, font=fnt, fill=fill, spacing=spacing, align=align)


def draw_centered(
    draw: ImageDraw.ImageDraw,
    center_x: float,
    y: float,
    value: str,
    fnt: ImageFont.FreeTypeFont,
    fill: tuple[int, int, int] | tuple[int, int, int, int],
    spacing: int = 10,
) -> None:
    draw.multiline_text(
        (center_x, y),
        value,
        font=fnt,
        fill=fill,
        spacing=spacing,
        align="center",
        anchor="ma",
    )


def tracked_text(
    draw: ImageDraw.ImageDraw,
    xy: tuple[float, float],
    value: str,
    fnt: ImageFont.FreeTypeFont,
    fill: tuple[int, int, int] | tuple[int, int, int, int],
    tracking: int = 2,
) -> None:
    x, y = xy
    for char in value:
        draw.text((x, y), char, font=fnt, fill=fill)
        x += fnt.getlength(char) + tracking


def make_background(accent: tuple[int, int, int]) -> Image.Image:
    half_w, half_h = W // 2, H // 2
    y = np.linspace(0.0, 1.0, half_h, dtype=np.float32)[:, None, None]
    top = np.array([10, 14, 21], dtype=np.float32)[None, None, :]
    bottom = np.array([6, 9, 14], dtype=np.float32)[None, None, :]
    arr = top * (1.0 - y) + bottom * y
    arr = np.repeat(arr, half_w, axis=1)

    yy, xx = np.mgrid[0:half_h, 0:half_w].astype(np.float32)
    accent_arr = np.array(accent, dtype=np.float32)
    blue_arr = np.array(PALETTE["blue"], dtype=np.float32)

    def add_glow(cx: float, cy: float, radius: float, color: np.ndarray, strength: float) -> None:
        nonlocal arr
        dist = (xx - cx * half_w) ** 2 + (yy - cy * half_h) ** 2
        mask = np.exp(-dist / (2.0 * (radius * half_w) ** 2))[:, :, None]
        arr = arr + mask * color[None, None, :] * strength

    add_glow(0.88, 0.12, 0.46, accent_arr, 0.13)
    add_glow(0.05, 0.68, 0.38, blue_arr, 0.075)
    add_glow(0.72, 0.95, 0.52, accent_arr, 0.045)

    vignette = 1.0 - 0.52 * (
        ((xx - half_w * 0.5) / (half_w * 0.72)) ** 2
        + ((yy - half_h * 0.46) / (half_h * 0.70)) ** 2
    )
    vignette = np.clip(vignette, 0.4, 1.0)[:, :, None]
    arr *= vignette

    image = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB")
    image = image.resize((W, H), Image.Resampling.LANCZOS)

    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    grid_draw = ImageDraw.Draw(grid)
    for gy in range(27, H, 54):
        for gx in range(27, W, 54):
            grid_draw.ellipse((gx - 1, gy - 1, gx + 1, gy + 1), fill=(180, 200, 225, 13))
    image = Image.alpha_composite(image.convert("RGBA"), grid).convert("RGB")

    rng = np.random.default_rng(1920 + accent[0] + accent[1] * 3 + accent[2] * 7)
    noise = rng.normal(0.0, 1.8, (H, W, 1)).astype(np.float32)
    pixels = np.asarray(image, dtype=np.float32) + noise
    return Image.fromarray(np.clip(pixels, 0, 255).astype(np.uint8), mode="RGB")


def make_card(
    width: int,
    height: int,
    radius: int = 28,
    fill: tuple[int, int, int, int] = (16, 23, 33, 246),
    border: tuple[int, int, int, int] = (255, 255, 255, 26),
    shadow_alpha: int = 145,
) -> tuple[Image.Image, int]:
    pad = 34
    canvas = Image.new("RGBA", (width + pad * 2, height + pad * 2), (0, 0, 0, 0))

    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    shadow_draw.rounded_rectangle(
        (pad + 2, pad + 14, pad + width - 2, pad + height + 10),
        radius=radius + 4,
        fill=(0, 0, 0, shadow_alpha),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(22))
    canvas.alpha_composite(shadow)

    card = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(card)
    draw.rounded_rectangle(
        (0, 0, width - 1, height - 1),
        radius=radius,
        fill=fill,
        outline=border,
        width=1,
    )
    draw.rounded_rectangle(
        (1, 1, width - 2, min(height - 2, 54)),
        radius=radius - 1,
        fill=(255, 255, 255, 7),
    )
    canvas.alpha_composite(card, (pad, pad))
    return canvas, pad


def rounded_image(
    source: Image.Image,
    size: tuple[int, int],
    radius: int = 22,
    centering: tuple[float, float] = (0.5, 0.5),
) -> Image.Image:
    fitted = ImageOps.fit(source.convert("RGB"), size, method=Image.Resampling.LANCZOS, centering=centering)
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    result = Image.new("RGBA", size, (0, 0, 0, 0))
    result.paste(fitted, (0, 0), mask)
    return result


def draw_logo(size: int) -> Image.Image:
    scale = 4
    big_size = size * scale
    y = np.linspace(0.0, 1.0, big_size, dtype=np.float32)[:, None]
    x = np.linspace(0.0, 1.0, big_size, dtype=np.float32)[None, :]
    light = np.clip(0.17 * (x + y), 0.0, 1.0)
    start = np.array([75, 232, 149], dtype=np.float32)
    end = np.array([39, 151, 94], dtype=np.float32)
    arr = start * (1.0 - light[:, :, None]) + end * light[:, :, None]
    gradient = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), mode="RGB").convert("RGBA")
    mask = Image.new("L", (big_size, big_size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, big_size - 1, big_size - 1),
        radius=int(big_size * 0.25),
        fill=255,
    )
    mark = Image.new("RGBA", (big_size, big_size), (0, 0, 0, 0))
    mark.paste(gradient, (0, 0), mask)
    draw = ImageDraw.Draw(mark)
    gloss = Image.new("RGBA", (big_size, big_size), (0, 0, 0, 0))
    gloss_draw = ImageDraw.Draw(gloss)
    gloss_draw.rounded_rectangle(
        (int(big_size * 0.08), int(big_size * 0.05), int(big_size * 0.92), int(big_size * 0.52)),
        radius=int(big_size * 0.20),
        fill=(255, 255, 255, 18),
    )
    mark.alpha_composite(gloss)
    fnt = font("en_display", int(big_size * 0.34))
    draw = ImageDraw.Draw(mark)
    draw.text(
        (big_size / 2, big_size / 2 + big_size * 0.012),
        "DS",
        font=fnt,
        fill=(9, 38, 24, 255),
        anchor="mm",
    )
    return mark.resize((size, size), Image.Resampling.LANCZOS)


def draw_mark(draw: ImageDraw.ImageDraw, xy: tuple[int, int], size: int, accent: tuple[int, int, int]) -> None:
    x, y = xy
    draw.rounded_rectangle((x, y, x + size, y + size), radius=int(size * 0.27), fill=accent)
    draw.rounded_rectangle(
        (x + int(size * 0.20), y + int(size * 0.17), x + int(size * 0.80), y + int(size * 0.57)),
        radius=int(size * 0.17),
        fill=(255, 255, 255, 23),
    )
    fnt = font("en_display", int(size * 0.38))
    draw.text((x + size / 2, y + size / 2 + 1), "DS", font=fnt, fill=(8, 30, 19), anchor="mm")


def draw_icon_log(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], color: tuple[int, int, int], width: int = 4) -> None:
    x0, y0, x1, y1 = box
    mid = (y0 + y1) / 2
    points = [
        (x0, mid),
        (x0 + (x1 - x0) * 0.16, mid),
        (x0 + (x1 - x0) * 0.24, y0 + (y1 - y0) * 0.26),
        (x0 + (x1 - x0) * 0.36, y1 - (y1 - y0) * 0.12),
        (x0 + (x1 - x0) * 0.49, y0 + (y1 - y0) * 0.38),
        (x0 + (x1 - x0) * 0.60, mid),
        (x0 + (x1 - x0) * 0.76, mid),
        (x0 + (x1 - x0) * 0.84, y0 + (y1 - y0) * 0.35),
        (x1, y0 + (y1 - y0) * 0.35),
    ]
    draw.line(points, fill=color, width=width, joint="curve")


def draw_icon_folder(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], color: tuple[int, int, int], width: int = 4) -> None:
    x0, y0, x1, y1 = box
    top = y0 + (y1 - y0) * 0.20
    fold = x0 + (x1 - x0) * 0.40
    draw.rounded_rectangle((x0, top, x1, y1), radius=6, outline=color, width=width)
    draw.line([(x0 + 3, top), (fold, top), (fold + 8, y0 + 4), (x1 - 3, y0 + 4)], fill=color, width=width, joint="curve")


def draw_icon_code(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], color: tuple[int, int, int], width: int = 4) -> None:
    x0, y0, x1, y1 = box
    midy = (y0 + y1) / 2
    draw.line([(x0 + 18, y0 + 2), (x0 + 4, midy), (x0 + 18, y1 - 2)], fill=color, width=width, joint="curve")
    draw.line([(x0 + 30, y1 - 4), (x0 + 40, y0 + 4)], fill=color, width=width)
    draw.line([(x1 - 18, y0 + 2), (x1 - 4, midy), (x1 - 18, y1 - 2)], fill=color, width=width, joint="curve")


def draw_icon_phone(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], color: tuple[int, int, int], width: int = 3) -> None:
    x0, y0, x1, y1 = box
    draw.rounded_rectangle((x0, y0, x1, y1), radius=max(8, int((x1 - x0) * 0.18)), outline=color, width=width)
    draw.line([(x0 + (x1 - x0) * 0.40, y0 + (y1 - y0) * 0.08), (x0 + (x1 - x0) * 0.60, y0 + (y1 - y0) * 0.08)], fill=color, width=width)
    draw.ellipse(
        (
            x0 + (x1 - x0) / 2 - width,
            y1 - (y1 - y0) * 0.10 - width,
            x0 + (x1 - x0) / 2 + width,
            y1 - (y1 - y0) * 0.10 + width,
        ),
        outline=color,
        width=max(2, width - 1),
    )


def visible_crop(layer: Image.Image) -> tuple[Image.Image, tuple[int, int]]:
    bbox = layer.getbbox()
    if bbox is None:
        return Image.new("RGBA", (1, 1), (0, 0, 0, 0)), (0, 0)
    return layer.crop(bbox), (bbox[0], bbox[1])


def paste_visible(
    frame: Image.Image,
    layer: Image.Image,
    origin: tuple[int, int],
    alpha: float = 1.0,
    dy: int = 0,
) -> None:
    if alpha <= 0.001:
        return
    crop, (x, y) = visible_crop(layer)
    if alpha < 0.999:
        mask = crop.getchannel("A").point(lambda value: int(value * alpha))
    else:
        mask = crop.getchannel("A")
    frame.paste(crop, (origin[0] + x, origin[1] + y + dy), mask)


def make_subtitle(value: str, lang: str) -> Image.Image:
    fnt = body_font(lang, 41 if lang == "zh" else 37)
    max_width = 850
    if text_width(value, fnt) > max_width:
        for size in range(38, 27, -1):
            fnt = body_font(lang, size)
            if text_width(value, fnt) <= max_width:
                break
    sample = Image.new("RGBA", (W, 260), (0, 0, 0, 0))
    draw = ImageDraw.Draw(sample)
    bbox = draw.multiline_textbbox((0, 0), value, font=fnt, spacing=10, align="center")
    text_w = bbox[2] - bbox[0]
    text_h = bbox[3] - bbox[1]
    pad_x, pad_y = 30, 20
    box_w = min(970, int(text_w + pad_x * 2))
    box_h = int(text_h + pad_y * 2)
    layer = Image.new("RGBA", (W, box_h + 20), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    x0 = (W - box_w) // 2
    draw.rounded_rectangle(
        (x0, 6, x0 + box_w, 6 + box_h),
        radius=22,
        fill=(4, 7, 12, 212),
        outline=(255, 255, 255, 24),
        width=1,
    )
    draw.multiline_text(
        (W / 2, 6 + pad_y - bbox[1]),
        value,
        font=fnt,
        fill=(228, 234, 242, 255),
        spacing=10,
        align="center",
        anchor="ma",
    )
    return layer


def draw_progress(frame: Image.Image, progress: float, accent: tuple[int, int, int]) -> None:
    draw = ImageDraw.Draw(frame, "RGBA")
    x0, x1, y = 80, 1000, 1842
    draw.rounded_rectangle((x0, y, x1, y + 4), radius=2, fill=(255, 255, 255, 26))
    filled = max(0, int((x1 - x0) * clamp(progress)))
    if filled:
        draw.rounded_rectangle((x0, y, x0 + filled, y + 4), radius=2, fill=rgba(accent, 210))


def draw_top_badge(
    draw: ImageDraw.ImageDraw,
    label: str,
    accent: tuple[int, int, int],
    right: int = 1000,
    y: int = 190,
) -> None:
    fnt = font("mono", 22)
    width = int(fnt.getlength(label) + 34)
    x0 = right - width
    draw.rounded_rectangle(
        (x0, y, right, y + 40),
        radius=20,
        fill=rgba(accent, 18),
        outline=rgba(accent, 84),
        width=1,
    )
    draw.ellipse((x0 + 14, y + 16, x0 + 22, y + 24), fill=accent)
    draw.text((x0 + 30, y + 10), label, font=fnt, fill=rgba(accent, 235))


def draw_kicker(
    draw: ImageDraw.ImageDraw,
    label: str,
    accent: tuple[int, int, int],
    y: int = 186,
) -> None:
    draw.rounded_rectangle((80, y + 12, 88, y + 20), radius=4, fill=accent)
    tracked_text(draw, (104, y), label, font("mono", 27), (177, 190, 207, 235), tracking=2)


def draw_headline(
    draw: ImageDraw.ImageDraw,
    value: str,
    lang: str,
    y: int = 278,
    max_width: int = 920,
    start_size: int | None = None,
) -> None:
    if start_size is None:
        start_size = 94 if lang == "zh" else 84
    fnt = fit_font(value, "zh_display" if lang == "zh" else "en_display", max_width, start_size, 56)
    draw.multiline_text(
        (80, y),
        value,
        font=fnt,
        fill=PALETTE["text"],
        spacing=15 if lang == "zh" else 6,
    )
