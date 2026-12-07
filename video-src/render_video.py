from __future__ import annotations

import argparse
import json
import math
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageEnhance

from style import (
    H,
    PALETTE,
    PROJECT_ROOT,
    W,
    body_font,
    check_fonts,
    clamp,
    display_font,
    draw_centered,
    draw_headline,
    draw_icon_code,
    draw_icon_folder,
    draw_icon_log,
    draw_icon_phone,
    draw_kicker,
    draw_logo,
    draw_progress,
    draw_top_badge,
    ease_out_cubic,
    fit_font,
    font,
    make_background,
    make_card,
    make_subtitle,
    paste_visible,
    rgba,
    rounded_image,
    text_width,
    tracked_text,
    visible_crop,
)

ROOT = Path(__file__).resolve().parent
SHOT_DIR = PROJECT_ROOT / "docs" / "screenshots"
VIDEO_ROOT = PROJECT_ROOT / "video"
XFADE = 0.38
SUB_Y = 1402


def load_timeline(lang: str) -> dict:
    path = ROOT / lang / "timeline.json"
    timeline = json.loads(path.read_text(encoding="utf-8"))
    if not timeline.get("total"):
        raise SystemExit(f"timeline has no total; run build_assets.py --lang {lang} first")
    return timeline


def load_screenshots() -> dict[str, Image.Image]:
    return {
        "overview": Image.open(SHOT_DIR / "overview.png").convert("RGB"),
        "logcat": Image.open(SHOT_DIR / "logcat-filter.png").convert("RGB"),
        "editor": Image.open(SHOT_DIR / "editor-xml.png").convert("RGB"),
    }


def enhance_shot(image: Image.Image) -> Image.Image:
    image = ImageEnhance.Brightness(image).enhance(1.18)
    return ImageEnhance.Contrast(image).enhance(1.05)


def pill_font_for(text: str, lang: str, size: int):
    if any(ord(char) > 127 for char in text):
        return body_font("zh", size)
    return font("mono", size)


def draw_pill(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int],
    label: str,
    fnt,
    fg,
    bg,
    outline=None,
    pad_x: int = 14,
    height: int = 34,
) -> int:
    x, y = xy
    width = int(fnt.getlength(label) + pad_x * 2)
    draw.rounded_rectangle(
        (x, y, x + width, y + height),
        radius=height // 2,
        fill=bg,
        outline=outline or bg,
        width=1,
    )
    draw.text((x + pad_x, y + (height - int(fnt.size * 1.28)) / 2 - 1), label, font=fnt, fill=fg)
    return width


def draw_pill_right(
    draw: ImageDraw.ImageDraw,
    right: int,
    y: int,
    label: str,
    fnt,
    fg,
    bg,
    outline=None,
    pad_x: int = 14,
    height: int = 34,
) -> int:
    width = int(fnt.getlength(label) + pad_x * 2)
    draw_pill(draw, (right - width, y), label, fnt, fg, bg, outline, pad_x, height)
    return width


def prepare_card(
    width: int,
    height: int,
    accent: tuple[int, int, int],
    fill=(16, 23, 33, 247),
    border=None,
) -> tuple[Image.Image, int]:
    if border is None:
        border = rgba(accent, 42)
    canvas, pad = make_card(width, height, radius=28, fill=fill, border=border)
    draw = ImageDraw.Draw(canvas)
    draw.rounded_rectangle((pad + 18, pad + 1, pad + 196, pad + 5), radius=2, fill=rgba(accent, 230))
    return canvas, pad


def draw_card_header(
    canvas: Image.Image,
    pad: int,
    width: int,
    title: str,
    accent: tuple[int, int, int],
    badge: str | None = None,
    dots: bool = True,
) -> None:
    draw = ImageDraw.Draw(canvas)
    title_x = pad + 24
    if dots:
        for index, color in enumerate(((255, 96, 87), (255, 190, 65), (66, 205, 113))):
            cx = pad + 24 + index * 18
            draw.ellipse((cx, pad + 28, cx + 8, pad + 36), fill=rgba(color, 180))
        title_x = pad + 88
    draw.text((title_x, pad + 19), title, font=font("mono", 21), fill=(183, 195, 211, 255))
    if badge:
        badge_lang = "zh" if any(ord(char) > 127 for char in badge) else "en"
        draw_pill_right(
            draw,
            pad + width - 22,
            pad + 14,
            badge,
            pill_font_for(badge, badge_lang, 18 if badge_lang == "zh" else 16),
            rgba(accent, 240),
            rgba(accent, 20),
            rgba(accent, 70),
            pad_x=11,
            height=30,
        )
    draw.line((pad + 20, pad + 58, pad + width - 20, pad + 58), fill=(255, 255, 255, 22), width=1)


def draw_benefits(
    canvas: Image.Image,
    pad: int,
    width: int,
    y: int,
    labels: list[str],
    accent: tuple[int, int, int],
    lang: str,
) -> None:
    draw = ImageDraw.Draw(canvas)
    inner = width - 48
    column = inner / len(labels)
    fnt = body_font(lang, 24 if lang == "zh" else 21)
    for index, label in enumerate(labels):
        x = pad + 24 + column * index
        if index:
            draw.line((x - 5, y + 4, x - 5, y + 34), fill=(255, 255, 255, 20), width=1)
        draw.ellipse((x + 8, y + 14, x + 14, y + 20), fill=rgba(accent, 220))
        draw.text((x + 24, y + 4), label, font=fnt, fill=(183, 195, 211, 255))


def paste_card(layer: Image.Image, canvas: Image.Image, pad: int, x: int, y: int) -> None:
    layer.alpha_composite(canvas, (x - pad, y - pad))


def make_log_panel_en() -> Image.Image:
    width, height = 920, 364
    panel = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(panel)
    draw.rounded_rectangle(
        (0, 0, width - 1, height - 1),
        radius=16,
        fill=(9, 14, 21, 255),
        outline=(255, 255, 255, 22),
        width=1,
    )

    chip_font = font("mono", 16)
    levels = [("V", (137, 149, 166)), ("D", (95, 173, 255)), ("I", (74, 211, 132)), ("W", (255, 184, 77)), ("E", (255, 104, 104)), ("F", (255, 84, 142))]
    x = 16
    for label, color in levels:
        draw.rounded_rectangle((x, 12, x + 29, 42), radius=8, fill=rgba(color, 18), outline=rgba(color, 75), width=1)
        draw.text((x + 10, 17), label, font=chip_font, fill=color)
        x += 33

    fields = [("tag", 120), ("keyword", 180), ("pid", 70)]
    for label, field_width in fields:
        draw.rounded_rectangle((x, 12, x + field_width, 42), radius=8, fill=(255, 255, 255, 8), outline=(255, 255, 255, 20), width=1)
        draw.text((x + 12, 17), label, font=chip_font, fill=(122, 135, 152, 255))
        x += field_width + 10

    draw.ellipse((824, 22, 832, 30), fill=(61, 220, 132, 255))
    draw.text((842, 16), "LIVE", font=font("mono", 17), fill=(92, 229, 154, 255))

    rows = [
        ("14:25:51.724", "D", "ActivityThread", "onActivityStopped"),
        ("14:25:51.724", "I", "AutofillManager", "onInvisibleForAutofill"),
        ("14:25:52.253", "D", "AidlBufferPool", "evictor: 2, evicted: 0"),
        ("14:25:54.823", "W", "System", "A resource failed to call release."),
        ("14:25:55.778", "E", "MediaCodec", "Media Quality Service not found."),
        ("14:25:56.290", "D", "AudioFlinger", "buffer ready: 40960 bytes"),
        ("14:25:56.892", "I", "DemoApp", "screen ready in 42 ms"),
    ]
    level_colors = {"V": (155, 166, 180), "D": (95, 173, 255), "I": (74, 211, 132), "W": (255, 184, 77), "E": (255, 104, 104), "F": (255, 84, 142)}
    row_font = font("mono", 17)
    for index, (timestamp, level, tag, message) in enumerate(rows):
        y = 60 + index * 34
        if index == 2:
            draw.rounded_rectangle((8, y - 3, width - 8, y + 27), radius=7, fill=(91, 157, 255, 20))
        draw.text((16, y), timestamp, font=row_font, fill=(103, 117, 135, 255))
        draw.text((146, y), level, font=row_font, fill=level_colors[level])
        draw.text((174, y), tag, font=row_font, fill=(115, 172, 238, 255))
        draw.text((338, y), message, font=row_font, fill=(178, 190, 206, 255))

    draw.text((18, 326), "FILTERED 18,512 / 30,000", font=font("mono", 15), fill=(91, 104, 123, 255))
    draw.text((width - 132, 326), "FOLLOWING", font=font("mono", 15), fill=(92, 229, 154, 230))
    return panel


def make_explorer_panel_en() -> Image.Image:
    width, height = 522, 530
    panel = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(panel)
    draw.rounded_rectangle(
        (0, 0, width - 1, height - 1),
        radius=16,
        fill=(9, 14, 21, 255),
        outline=(255, 255, 255, 22),
        width=1,
    )
    draw.rounded_rectangle((14, 14, width - 14, 48), radius=8, fill=(255, 255, 255, 8), outline=(255, 255, 255, 18), width=1)
    draw.text((26, 21), "/sdcard/DemoProject", font=font("mono", 17), fill=(190, 201, 215, 255))

    toolbar_y = 62
    for x, glyph in ((20, "^"), (52, "R"), (84, "+"), (116, "v"), (148, "^")):
        draw.rounded_rectangle((x, toolbar_y, x + 24, toolbar_y + 24), radius=6, fill=(255, 255, 255, 6), outline=(255, 255, 255, 14), width=1)
        draw.text((x + 7, toolbar_y + 2), glyph, font=font("mono", 15), fill=(150, 162, 178, 255))

    rows = [
        ("..", "-", True),
        ("activity_main.xml", "703 B", False),
        ("build.gradle", "265 B", False),
        ("MainActivity.java", "677 B", False),
        ("strings.xml", "72 B", False),
        ("app", "folder", True),
        ("shared_prefs", "folder", True),
    ]
    row_font = body_font("en", 18)
    mono_font = font("mono", 15)
    for index, (name, size, is_folder) in enumerate(rows):
        y = 102 + index * 48
        if index == 3:
            draw.rounded_rectangle((12, y - 4, width - 12, y + 36), radius=8, fill=(76, 208, 197, 18))
        if is_folder:
            draw_icon_folder(draw, (22, y + 5, 42, y + 27), (76, 208, 197, 230), 2)
        else:
            draw.rounded_rectangle((23, y + 3, 39, y + 29), radius=3, outline=(119, 135, 154, 220), width=1)
            draw.line((27, y + 10, 35, y + 10), fill=(119, 135, 154, 180), width=1)
            draw.line((27, y + 15, 35, y + 15), fill=(119, 135, 154, 180), width=1)
        draw.text((54, y + 3), name, font=row_font, fill=(205, 214, 226, 255))
        draw.text((width - 82, y + 5), size, font=mono_font, fill=(104, 118, 136, 255))

    draw.line((14, height - 50, width - 14, height - 50), fill=(255, 255, 255, 18), width=1)
    draw.text((20, height - 36), "Android + HarmonyOS", font=font("mono", 15), fill=(100, 114, 132, 255))
    return panel


def make_editor_panel_en() -> Image.Image:
    width, height = 920, 380
    panel = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(panel)
    draw.rounded_rectangle(
        (0, 0, width - 1, height - 1),
        radius=16,
        fill=(8, 13, 20, 255),
        outline=(255, 255, 255, 22),
        width=1,
    )
    draw.rounded_rectangle((0, 0, width - 1, 42), radius=16, fill=(13, 19, 28, 255))
    draw.rectangle((0, 28, width - 1, 42), fill=(13, 19, 28, 255))
    draw.rounded_rectangle((18, 7, 176, 41), radius=7, fill=(25, 34, 47, 255))
    draw.text((31, 14), "MainActivity.kt", font=font("mono", 15), fill=(201, 211, 224, 255))
    draw.text((198, 14), "activity_main.xml", font=font("mono", 15), fill=(109, 123, 141, 255))
    draw.line((0, 42, width - 1, 42), fill=(255, 255, 255, 18), width=1)

    text_color = (198, 209, 223)
    lines = [
        [("package", (196, 154, 255)), (" com.example.demo", text_color)],
        [],
        [("import", (196, 154, 255)), (" android.os.Bundle", text_color)],
        [("import", (196, 154, 255)), (" android.util.Log", text_color)],
        [],
        [("class", (196, 154, 255)), (" MainActivity : ", text_color), ("AppCompatActivity", (255, 198, 109)), ("() {", text_color)],
        [("  override", (196, 154, 255)), (" fun ", (196, 154, 255)), ("onCreate", (104, 178, 255)), ("(state: ", text_color), ("Bundle", (255, 198, 109)), ("?) {", text_color)],
        [("    super.onCreate(state)", text_color)],
        [("    setContentView(R.layout.activity_main)", text_color)],
        [("    Log.i(", text_color), ('"Demo"', (118, 220, 152)), (", ", text_color), ('"screen ready"', (118, 220, 152)), (")", text_color)],
        [("  }", text_color)],
        [("}", text_color)],
    ]
    code_font = font("mono", 20)
    for index, segments in enumerate(lines):
        y = 55 + index * 24
        draw.text((33, y - 1), str(index + 1), font=font("mono", 15), fill=(78, 91, 108, 255))
        if segments:
            x = 66
            for text, color in segments:
                draw.text((x, y), text, font=code_font, fill=color)
                x += code_font.getlength(text)

    draw.line((0, 353, width - 1, 353), fill=(255, 255, 255, 16), width=1)
    draw.text((18, 360), "KOTLIN", font=font("mono", 13), fill=(155, 135, 255, 230))
    draw.text((width - 142, 360), "Ln 9, Col 24", font=font("mono", 13), fill=(94, 108, 125, 255))
    return panel


def make_hook_card(lang: str) -> tuple[Image.Image, int]:
    width, height = 960, 560
    accent = PALETTE["orange"]
    canvas, pad = prepare_card(width, height, accent, fill=(17, 23, 32, 248))
    draw_card_header(canvas, pad, width, "PROJECT SYNC", accent, "WAITING", dots=True)
    draw = ImageDraw.Draw(canvas)

    panel_x, panel_y = pad + 22, pad + 76
    panel_w, panel_h = width - 44, 268
    draw.rounded_rectangle(
        (panel_x, panel_y, panel_x + panel_w, panel_y + panel_h),
        radius=14,
        fill=(10, 15, 22, 255),
        outline=(255, 255, 255, 16),
        width=1,
    )
    for index, line_width in enumerate((116, 86, 142, 100)):
        draw.rounded_rectangle(
            (panel_x + 24, panel_y + 28 + index * 24, panel_x + 24 + line_width, panel_y + 34 + index * 24),
            radius=3,
            fill=(255, 255, 255, 13),
        )
    draw.rounded_rectangle((panel_x + 208, panel_y + 22, panel_x + 246, panel_y + 246), radius=8, fill=(255, 255, 255, 6))
    draw.rounded_rectangle((panel_x + 420, panel_y + 22, panel_x + 458, panel_y + 246), radius=8, fill=(255, 255, 255, 6))
    for index in range(7):
        draw.rounded_rectangle(
            (panel_x + 224, panel_y + 38 + index * 27, panel_x + 224 + (70 if index % 3 else 44), panel_y + 43 + index * 27),
            radius=2,
            fill=(255, 255, 255, 10),
        )
        draw.rounded_rectangle(
            (panel_x + 436, panel_y + 38 + index * 27, panel_x + 436 + (64 if index % 2 else 92), panel_y + 43 + index * 27),
            radius=2,
            fill=(255, 255, 255, 9),
        )

    cx, cy = panel_x + 168, panel_y + 104
    for radius, alpha, start, end in ((40, 42, 18, 300), (28, 100, 150, 420), (16, 190, 260, 530)):
        draw.arc((cx - radius, cy - radius, cx + radius, cy + radius), start=start, end=end, fill=rgba(accent, alpha), width=5)
    draw.ellipse((cx - 4, cy - 4, cx + 4, cy + 4), fill=rgba(accent, 230))

    title = "正在同步 Gradle 项目..." if lang == "zh" else "Syncing Gradle project..."
    detail = "索引、依赖、插件，一个都不能少" if lang == "zh" else "Indexing, dependencies, plugins."
    draw.text((panel_x + 232, panel_y + 84), title, font=body_font(lang, 27), fill=(226, 232, 240, 255))
    draw.text((panel_x + 232, panel_y + 126), detail, font=body_font(lang, 19), fill=(117, 130, 147, 255))
    draw.text((panel_x + 232, panel_y + 176), "00:42", font=font("mono", 44), fill=rgba(accent, 255))
    counting_font = font("mono", 15) if lang == "en" else body_font(lang, 16)
    draw.text((panel_x + 232, panel_y + 230), "and counting" if lang == "en" else "还在转圈", font=counting_font, fill=(120, 132, 149, 255))

    bar_x, bar_y, bar_w = pad + 24, pad + 382, width - 48
    draw.text((bar_x, bar_y - 27), "PROJECT READY", font=font("mono", 15), fill=(113, 126, 143, 255))
    draw.text((bar_x + bar_w - 44, bar_y - 27), "4%", font=font("mono", 15), fill=rgba(accent, 230))
    draw.rounded_rectangle((bar_x, bar_y, bar_x + bar_w, bar_y + 8), radius=4, fill=(255, 255, 255, 15))
    draw.rounded_rectangle((bar_x, bar_y, bar_x + int(bar_w * 0.04), bar_y + 8), radius=4, fill=rgba(accent, 230))

    footer = "只差一行日志" if lang == "zh" else "All this for one log line"
    draw.text((pad + 24, pad + 422), footer, font=body_font(lang, 24), fill=(159, 171, 187, 255))
    draw_pill_right(
        draw,
        pad + width - 24,
        pad + 414,
        "ONE LINE" if lang == "en" else "一行",
        pill_font_for("ONE LINE" if lang == "en" else "一行", lang, 18 if lang == "zh" else 15),
        rgba(accent, 235),
        rgba(accent, 18),
        rgba(accent, 60),
        pad_x=11,
        height=30,
    )
    return canvas, pad


def make_brand_cards(lang: str) -> tuple[Image.Image, int]:
    width, height = 1028, 368
    canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    cards = [
        ("01", "日志" if lang == "zh" else "Logs", "Logcat · HiLog", draw_icon_log),
        ("02", "设备文件" if lang == "zh" else "Files", "Device Explorer", draw_icon_folder),
        ("03", "编辑器" if lang == "zh" else "Editor", "CodeMirror 6", draw_icon_code),
    ]
    card_w, card_h, gap = 290, 300, 30
    for index, (number, label, sublabel, icon_fn) in enumerate(cards):
        card, pad = prepare_card(
            card_w,
            card_h,
            PALETTE["green"],
            fill=(15, 22, 31, 246),
            border=(255, 255, 255, 24),
        )
        draw = ImageDraw.Draw(card)
        icon_fn(draw, (pad + 24, pad + 28, pad + 88, pad + 92), (61, 220, 132, 245), 4)
        draw.text((pad + card_w - 48, pad + 24), number, font=font("mono", 16), fill=(99, 112, 129, 255))
        label_font = fit_font(label, "zh_display" if lang == "zh" else "en_display", card_w - 48, 33, 24)
        draw.text((pad + 24, pad + 128), label, font=label_font, fill=(232, 238, 246, 255))
        draw.text((pad + 24, pad + 180), sublabel, font=body_font(lang, 20), fill=(125, 139, 157, 255))
        draw.rounded_rectangle((pad + 24, pad + 238, pad + card_w - 24, pad + 241), radius=1, fill=rgba((61, 220, 132), 170))
        canvas.alpha_composite(card, (index * (card_w + gap), 0))
    return canvas, 34


def make_logs_card(lang: str, screenshots: dict[str, Image.Image]) -> tuple[Image.Image, int]:
    width, height = 960, 600
    accent = PALETTE["blue"]
    canvas, pad = prepare_card(width, height, accent, fill=(16, 23, 33, 248))
    draw_card_header(
        canvas,
        pad,
        width,
        "logcat — droid-studio-lite",
        accent,
        "FILTERED" if lang == "en" else "筛选中",
        dots=True,
    )
    if lang == "zh":
        crop = enhance_shot(screenshots["logcat"]).crop((300, 400, 1080, 870))
        body = rounded_image(crop, (920, 364), radius=16, centering=(0.5, 0.0))
    else:
        body = make_log_panel_en()
    canvas.alpha_composite(body, (pad + 20, pad + 72))
    labels = ["实时筛选", "记录成标签", "一键导出"] if lang == "zh" else ["Live filters", "Record to tab", "Export TXT"]
    draw_benefits(canvas, pad, width, pad + 462, labels, accent, lang)
    return canvas, pad


def make_files_cards(lang: str, screenshots: dict[str, Image.Image]) -> tuple[Image.Image, int]:
    accent = PALETTE["teal"]
    left_w, left_h = 590, 650
    right_w, right_h = 320, 650
    canvas = Image.new("RGBA", (1028, 718), (0, 0, 0, 0))

    left, left_pad = prepare_card(left_w, left_h, accent, fill=(16, 23, 33, 248))
    draw_card_header(left, left_pad, left_w, "DEVICE EXPLORER", accent, "ADB" if lang == "zh" else "FILES", dots=True)
    if lang == "zh":
        crop = enhance_shot(screenshots["overview"]).crop((0, 0, 330, 350))
        body = rounded_image(crop, (522, 530), radius=14, centering=(0.5, 0.0))
    else:
        body = make_explorer_panel_en()
    left.alpha_composite(body, (left_pad + 20, left_pad + 72))
    canvas.alpha_composite(left, (0, 0))

    right, right_pad = prepare_card(
        right_w,
        right_h,
        accent,
        fill=(16, 23, 33, 248),
        border=(76, 208, 197, 48),
    )
    draw_card_header(right, right_pad, right_w, "HARMONYOS", accent, "HDC", dots=False)
    draw = ImageDraw.Draw(right)
    draw_icon_phone(
        draw,
        (right_pad + 198, right_pad + 78, right_pad + 246, right_pad + 164),
        (76, 208, 197, 72),
        2,
    )
    draw_pill(
        draw,
        (right_pad + 20, right_pad + 76),
        "Android + HarmonyOS",
        font("mono", 14),
        rgba(accent, 235),
        rgba(accent, 18),
        rgba(accent, 60),
        pad_x=10,
        height=30,
    )
    tracked_text(
        draw,
        (right_pad + 20, right_pad + 132),
        "APP SANDBOX",
        font("mono", 18),
        (131, 147, 166, 255),
        tracking=1.5,
    )
    tree_font = font("mono", 20)
    tree = [("cache", "folder"), ("files", "folder"), ("preferences", "folder"), ("  shared_prefs", "folder")]
    for index, (name, _) in enumerate(tree):
        y = right_pad + 174 + index * 42
        draw.rounded_rectangle(
            (right_pad + 20, y, right_pad + right_w - 40, y + 34),
            radius=7,
            fill=(255, 255, 255, 7 if index != 1 else 12),
        )
        draw_icon_folder(draw, (right_pad + 29, y + 8, right_pad + 47, y + 28), (76, 208, 197, 225), 2)
        draw.text((right_pad + 56, y + 6), name, font=tree_font, fill=(203, 213, 225, 255))
        draw.text((right_pad + right_w - 54, y + 8), "›", font=font("mono", 18), fill=(114, 128, 145, 255))
    note = "仅 debug 签名应用" if lang == "zh" else "Debug-signed apps only"
    draw.line((right_pad + 20, right_pad + 500, right_pad + right_w - 20, right_pad + 500), fill=(255, 255, 255, 18), width=1)
    draw.text((right_pad + 20, right_pad + 518), note, font=body_font(lang, 18), fill=(121, 135, 152, 255))
    draw.text((right_pad + 20, right_pad + 560), "file recv · file send", font=font("mono", 15), fill=(91, 104, 123, 255))
    canvas.alpha_composite(right, (620, 0))
    return canvas, 34


def make_editor_card(lang: str, screenshots: dict[str, Image.Image]) -> tuple[Image.Image, int]:
    width, height = 960, 600
    accent = PALETTE["violet"]
    canvas, pad = prepare_card(width, height, accent, fill=(16, 23, 33, 248))
    draw_card_header(canvas, pad, width, "editor — device file", accent, "SAVED" if lang == "en" else "已保存", dots=True)
    if lang == "zh":
        crop = enhance_shot(screenshots["editor"]).crop((320, 0, 1060, 460))
        body = rounded_image(crop, (920, 380), radius=16, centering=(0.5, 0.1))
    else:
        body = make_editor_panel_en()
    canvas.alpha_composite(body, (pad + 20, pad + 72))

    draw = ImageDraw.Draw(canvas)
    toast_w, toast_h = 238, 52
    toast_x = pad + width - toast_w - 40
    toast_y = pad + 92
    draw.rounded_rectangle(
        (toast_x, toast_y, toast_x + toast_w, toast_y + toast_h),
        radius=14,
        fill=(14, 42, 31, 242),
        outline=(61, 220, 132, 95),
        width=1,
    )
    draw.ellipse((toast_x + 16, toast_y + 18, toast_x + 32, toast_y + 34), fill=(61, 220, 132, 255))
    draw.text((toast_x + 18, toast_y + 20), "✓", font=font("en_display", 13), fill=(8, 34, 22, 255))
    label = "已保存 · 回写设备" if lang == "zh" else "Saved to device"
    draw.text((toast_x + 48, toast_y + 13), label, font=body_font(lang, 19), fill=(209, 244, 223, 255))

    chips = ["Java", "Kotlin", "XML", "ArkTS"]
    chip_x = pad + 24
    for label in chips:
        chip_w = draw_pill(
            draw,
            (chip_x, pad + 480),
            label,
            font("mono", 15),
            (174, 185, 201, 255),
            (255, 255, 255, 8),
            (255, 255, 255, 20),
            pad_x=11,
            height=30,
        )
        chip_x += chip_w + 8
    draw.text((pad + 500, pad + 485), "pull → edit → push", font=font("mono", 15), fill=(103, 117, 134, 255))
    draw.text((pad + width - 250, pad + 485), "UTF-8", font=font("mono", 15), fill=(103, 117, 134, 255))
    return canvas, pad


def make_why_card(lang: str) -> tuple[Image.Image, int]:
    width, height = 960, 460
    accent = PALETTE["amber"]
    canvas, pad = prepare_card(width, height, accent, fill=(17, 23, 32, 248))
    draw = ImageDraw.Draw(canvas)
    draw.text((pad + 24, pad + 22), "STARTUP PATH", font=font("mono", 18), fill=(126, 140, 157, 255))
    wait_label = "NO WAIT" if lang == "en" else "零等待"
    draw_pill_right(
        draw,
        pad + width - 24,
        pad + 16,
        wait_label,
        pill_font_for(wait_label, lang, 17),
        rgba(accent, 235),
        rgba(accent, 18),
        rgba(accent, 62),
        pad_x=10,
        height=28,
    )
    draw.line((pad + 22, pad + 66, pad + width - 22, pad + 66), fill=(255, 255, 255, 18), width=1)

    values = ["0", "0", "3"]
    labels = (
        ["Gradle 启动", "项目索引", "核心工具"]
        if lang == "zh"
        else ["Gradle startups", "Project indexes", "Core tools"]
    )
    for index, value in enumerate(values):
        x = pad + 34 + index * 296
        if index:
            draw.line((x - 12, pad + 96, x - 12, pad + 318), fill=(255, 255, 255, 18), width=1)
        draw.text((x + 18, pad + 76), value, font=font("en_display", 142), fill=rgba(accent, 245))
        draw.text((x + 24, pad + 234), labels[index], font=body_font(lang, 27 if lang == "zh" else 23), fill=(199, 208, 220, 255))
        draw.text(
            (x + 24, pad + 278),
            ["STARTUP", "INDEX", "TOOLS"][index],
            font=font("mono", 16),
            fill=(102, 116, 133, 255),
        )
    draw.line((pad + 34, pad + 326, pad + width - 34, pad + 326), fill=(255, 255, 255, 18), width=1)
    steps = ["OPEN", "CONNECT", "DEBUG"]
    nodes = [pad + 110, pad + 450, pad + 790]
    draw.line((nodes[0], pad + 348, nodes[-1], pad + 348), fill=(255, 255, 255, 20), width=1)
    for index, (label, node_x) in enumerate(zip(steps, nodes)):
        draw.ellipse((node_x - 4, pad + 344, node_x + 4, pad + 352), fill=rgba(accent, 220))
        draw.text((node_x, pad + 364), label, font=font("mono", 15), fill=(111, 125, 143, 255), anchor="ma")
    return canvas, pad


def make_cta_body(lang: str) -> tuple[Image.Image, int]:
    accent = PALETTE["green"]
    width, height = 920, 158
    card, pad = prepare_card(width, height, accent, fill=(15, 22, 31, 248))
    draw = ImageDraw.Draw(card)
    draw.rounded_rectangle(
        (pad + 22, pad + 38, pad + 98, pad + 114),
        radius=20,
        fill=(61, 220, 132, 20),
        outline=(61, 220, 132, 72),
        width=1,
    )
    draw.text((pad + 60, pad + 75), "GH", font=font("en_display", 27), fill=(90, 231, 157, 255), anchor="mm")
    draw.text((pad + 120, pad + 28), "GITHUB REPOSITORY", font=font("mono", 16), fill=(116, 130, 147, 255))
    draw.text(
        (pad + 120, pad + 56),
        "github.com/suboy1219/droid-studio-lite",
        font=font("mono", 27),
        fill=(227, 234, 243, 255),
    )
    draw.text(
        (pad + 120, pad + 102),
        "免费开源 · MIT" if lang == "zh" else "Free & open source · MIT",
        font=body_font(lang, 19),
        fill=(122, 137, 154, 255),
    )
    return card, pad


def make_meta_row(scene: dict, lang: str) -> tuple[str, int]:
    layout = scene["layout"]
    one_line = "\n" not in scene["headline"]
    y = 424 if one_line else 548
    if layout == "hook":
        text = ""
    elif layout == "logs":
        text = "V D I W E F   ·   TAG   ·   KEYWORD   ·   PID"
    elif layout == "files":
        text = "ANDROID + HARMONYOS   ·   APP SANDBOX"
    elif layout == "editor":
        text = "JAVA · KOTLIN · XML · ARKTS"
    elif layout == "why":
        text = "ADB + HDC   ·   WINDOWS X64   ·   PORTABLE"
    elif layout == "cta":
        text = ""
    else:
        text = ""
    return text, y


def make_title_layer(scene: dict, lang: str) -> Image.Image:
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    accent = tuple(scene["accent"])
    draw_kicker(draw, scene["kicker"], accent)
    draw_top_badge(draw, scene["badge"], accent)
    layout = scene["layout"]

    if layout == "brand":
        logo = draw_logo(150)
        layer.alpha_composite(logo, (80, 306))
        draw = ImageDraw.Draw(layer)
        draw.text((260, 324), "Droid Studio Lite", font=font("en_display", 63), fill=PALETTE["text"])
        tracked_text(
            draw,
            (264, 414),
            "ANDROID + HARMONYOS",
            font("mono", 21),
            (135, 150, 168, 255),
            tracking=2,
        )
        draw_headline(draw, scene["headline"], lang, y=520, start_size=92 if lang == "zh" else 84)
    elif layout == "cta":
        logo = draw_logo(150)
        layer.alpha_composite(logo, (465, 286))
        draw = ImageDraw.Draw(layer)
        draw_centered(draw, W / 2, 462, "Droid Studio Lite", font("en_display", 64), PALETTE["text"])
        headline_font = fit_font(scene["headline"], "zh_display" if lang == "zh" else "en_display", 900, 92 if lang == "zh" else 82, 56)
        draw_centered(draw, W / 2, 568, scene["headline"], headline_font, PALETTE["text"])
    else:
        draw_headline(draw, scene["headline"], lang, y=278, start_size=94 if lang == "zh" else 84)
        meta, meta_y = make_meta_row(scene, lang)
        if meta:
            draw.line((80, meta_y - 14, 154, meta_y - 14), fill=rgba(accent, 210), width=3)
            tracked_text(
                draw,
                (80, meta_y),
                meta,
                font("mono", 20 if lang == "zh" else 18),
                (125, 140, 158, 255),
                tracking=1.4,
            )
    return layer


def make_body_layer(scene: dict, lang: str, screenshots: dict[str, Image.Image]) -> Image.Image:
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    layout = scene["layout"]
    if layout == "hook":
        canvas, pad = make_hook_card(lang)
        paste_card(layer, canvas, pad, 60, 640)
    elif layout == "brand":
        canvas, pad = make_brand_cards(lang)
        paste_card(layer, canvas, pad, 60, 760)
        draw = ImageDraw.Draw(layer)
        line = "日志 · 设备文件 · 编辑回写，一个窗口搞定" if lang == "zh" else "Logs. Files. Editor. One window."
        draw.line((80, 1138, 286, 1138), fill=(61, 220, 132, 90), width=1)
        draw.line((794, 1138, 1000, 1138), fill=(61, 220, 132, 90), width=1)
        draw.text((W / 2, 1126), line, font=body_font(lang, 24 if lang == "zh" else 21), fill=(128, 143, 161, 255), anchor="ma")
    elif layout == "logs":
        canvas, pad = make_logs_card(lang, screenshots)
        paste_card(layer, canvas, pad, 60, 580)
    elif layout == "files":
        canvas, pad = make_files_cards(lang, screenshots)
        paste_card(layer, canvas, pad, 60, 610)
    elif layout == "editor":
        canvas, pad = make_editor_card(lang, screenshots)
        paste_card(layer, canvas, pad, 60, 610)
    elif layout == "why":
        canvas, pad = make_why_card(lang)
        paste_card(layer, canvas, pad, 60, 650)
        draw = ImageDraw.Draw(layer)
        chips = ["adb + hdc", "Windows x64", "MIT"] if lang == "en" else ["adb + hdc", "Windows x64", "MIT 开源"]
        total_width = 0
        chip_data = []
        for label in chips:
            chip_font = pill_font_for(label, lang, 17)
            width = int(chip_font.getlength(label) + 28)
            chip_data.append((label, width, chip_font))
            total_width += width
        total_width += 14 * (len(chips) - 1)
        x = (W - total_width) // 2
        for label, width, chip_font in chip_data:
            draw_pill(
                draw,
                (x, 1140),
                label,
                chip_font,
                (173, 185, 201, 255),
                (255, 255, 255, 7),
                (255, 255, 255, 20),
                pad_x=14,
                height=38,
            )
            x += width + 14
    elif layout == "cta":
        card, pad = make_cta_body(lang)
        paste_card(layer, card, pad, 80, 846)
        draw = ImageDraw.Draw(layer)
        chips = (
            ["免费开源", "WINDOWS X64", "v0.1.4"]
            if lang == "zh"
            else ["FREE & OPEN SOURCE", "WINDOWS X64", "v0.1.4"]
        )
        chip_data = []
        for label in chips:
            chip_font = pill_font_for(label, lang, 17)
            chip_data.append((label, int(chip_font.getlength(label) + 30), chip_font))
        widths = [item[1] for item in chip_data]
        total_width = sum(widths) + 14 * (len(chips) - 1)
        x = (W - total_width) // 2
        for label, width, chip_font in chip_data:
            draw_pill(
                draw,
                (x, 1050),
                label,
                chip_font,
                (184, 196, 211, 255),
                (255, 255, 255, 7),
                (255, 255, 255, 22),
                pad_x=15,
                height=40,
            )
            x += width + 14
        draw.text(
            (W / 2, 1132),
            "Windows x64 免安装版" if lang == "zh" else "Get the portable Windows build",
            font=body_font(lang, 20),
            fill=(112, 126, 144, 255),
            anchor="ma",
        )
    return layer


def prepare_layer(layer: Image.Image) -> tuple[Image.Image, tuple[int, int]]:
    return visible_crop(layer)


def paste_prepared(
    frame: Image.Image,
    prepared: tuple[Image.Image, tuple[int, int]],
    alpha: float = 1.0,
    dx: int = 0,
    dy: int = 0,
) -> None:
    if alpha <= 0.002:
        return
    crop, (x, y) = prepared
    if alpha < 0.999:
        mask = crop.getchannel("A").point(lambda value: int(value * alpha))
    else:
        mask = crop.getchannel("A")
    frame.paste(crop, (x + dx, y + dy), mask)


def build_parts(timeline: dict, lang: str, screenshots: dict[str, Image.Image]) -> list[dict]:
    parts = []
    background_cache: dict[tuple[int, int, int], Image.Image] = {}
    for scene in timeline["scenes"]:
        accent = tuple(scene["accent"])
        if accent not in background_cache:
            background_cache[accent] = make_background(accent)
        title = prepare_layer(make_title_layer(scene, lang))
        body = prepare_layer(make_body_layer(scene, lang, screenshots))
        subtitle = prepare_layer(make_subtitle(scene["sub"], lang))
        parts.append(
            {
                "bg": background_cache[accent],
                "title": title,
                "body": body,
                "subtitle": subtitle,
            }
        )
        print(f"  built {scene['id']} ({scene['layout']})")
    return parts


def scene_index_at(timeline: dict, t: float) -> int:
    scenes = timeline["scenes"]
    for index in range(len(scenes) - 1, -1, -1):
        if t >= float(scenes[index]["start"]) - 1e-9:
            return index
    return 0


def render_frame(t: float, timeline: dict, parts: list[dict]) -> Image.Image:
    total = float(timeline["total"])
    t = clamp(t, 0.0, max(0.0, total - 0.0001))
    index = scene_index_at(timeline, t)
    scene = timeline["scenes"][index]
    current = parts[index]
    local = t - float(scene["start"])
    duration = float(scene["dur"])

    prev = parts[index - 1] if index > 0 else None
    if prev is not None and local < XFADE:
        blend = ease_out_cubic(local / XFADE)
        frame = Image.blend(prev["bg"], current["bg"], blend)
    else:
        blend = 1.0
        frame = current["bg"].copy()

    if index == 0:
        title_in = ease_out_cubic((local + 0.38) / 0.55)
        body_in = ease_out_cubic((local + 0.25) / 0.65)
    else:
        title_in = ease_out_cubic((local + 0.12) / 0.55)
        body_in = ease_out_cubic((local + 0.02) / 0.65)
    title_alpha = title_in * (blend if prev is not None and local < XFADE else 1.0)
    body_alpha = body_in * (blend if prev is not None and local < XFADE else 1.0)
    title_dy = int((1.0 - title_in) * 24)
    body_dy = int((1.0 - body_in) * 38)

    if prev is not None and local < XFADE:
        fade = 1.0 - blend
        paste_prepared(frame, prev["title"], fade, dy=-int(blend * 16))
        paste_prepared(frame, prev["body"], fade, dy=-int(blend * 22))

    paste_prepared(frame, current["title"], title_alpha, dy=title_dy)
    paste_prepared(frame, current["body"], body_alpha, dy=body_dy)

    vo_at = float(scene["vo_at"])
    sub_alpha = min(
        clamp((local - vo_at) / 0.22),
        clamp((duration - local - 0.18) / 0.22),
    )
    paste_prepared(frame, current["subtitle"], sub_alpha, dy=SUB_Y)

    draw = ImageDraw.Draw(frame, "RGBA")
    accent = tuple(scene["accent"])
    for marker in timeline["scenes"][1:]:
        marker_x = 80 + int(920 * float(marker["start"]) / total)
        draw.line((marker_x, 1839, marker_x, 1849), fill=(255, 255, 255, 38), width=1)
    draw_progress(frame, t / total, accent)
    draw.text((80, 1787), "DROID STUDIO LITE", font=font("mono", 15), fill=(111, 125, 143, 85))
    elapsed = f"{int(t // 60):02d}:{int(t % 60):02d}"
    draw.text((1000, 1787), elapsed, font=font("mono", 15), fill=(111, 125, 143, 85), anchor="ra")
    return frame


def measure_loudness(ffmpeg: str, audio_path: Path) -> dict | None:
    command = [
        ffmpeg,
        "-hide_banner",
        "-nostats",
        "-i",
        str(audio_path),
        "-af",
        "loudnorm=I=-14:TP=-1.0:LRA=11:print_format=json",
        "-f",
        "null",
        "-",
    ]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8", errors="replace")
    match = re.search(r"\{\s*\"input_i\".*?\}", result.stderr, re.DOTALL)
    if not match:
        return None
    try:
        return json.loads(match.group(0))
    except json.JSONDecodeError:
        return None


def loudnorm_filter(measurement: dict | None, total: float) -> str:
    if measurement:
        base = (
            "loudnorm=I=-14:TP=-1.5:LRA=11"
            f":measured_I={measurement['input_i']}"
            f":measured_TP={measurement['input_tp']}"
            f":measured_LRA={measurement['input_lra']}"
            f":measured_thresh={measurement['input_thresh']}"
            f":offset={measurement['target_offset']}"
            ":linear=true"
        )
    else:
        base = "loudnorm=I=-14:TP=-1.5:LRA=11"
    return f"{base},afade=t=out:st={max(0.0, total - 1.25):.3f}:d=1.25"


def output_paths(lang: str) -> tuple[Path, Path]:
    platform = "douyin" if lang == "zh" else "x"
    video_dir = VIDEO_ROOT / lang
    video_dir.mkdir(parents=True, exist_ok=True)
    mp4 = video_dir / f"droid-studio-lite-{platform}-{lang}-1080x1920.mp4"
    cover = video_dir / f"droid-studio-lite-{platform}-{lang}-cover-1080x1920.png"
    return mp4, cover


def render_previews(
    lang: str,
    timeline: dict,
    parts: list[dict],
    times: list[float],
) -> list[Path]:
    output_dir = Path(tempfile.gettempdir()) / "droid-studio-lite-video-previews"
    output_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for value in times:
        frame = render_frame(value, timeline, parts)
        path = output_dir / f"{lang}-{value:.2f}.png"
        frame.save(path, format="PNG")
        paths.append(path)
        print(f"preview: {path}")
    return paths


def encode_video(lang: str, timeline: dict, parts: list[dict], mix_path: Path) -> tuple[Path, Path]:
    total = float(timeline["total"])
    fps = int(timeline["fps"])
    frames = int(round(total * fps))
    mp4_path, cover_path = output_paths(lang)
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    measurement = measure_loudness(ffmpeg, mix_path)
    if measurement:
        print(
            f"loudness before: {measurement['input_i']} LUFS, "
            f"TP {measurement['input_tp']} dBTP, LRA {measurement['input_lra']}"
        )
    audio_filter = loudnorm_filter(measurement, total)
    command = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "warning",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{W}x{H}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-i",
        str(mix_path),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-af",
        audio_filter,
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "18",
        "-profile:v",
        "high",
        "-level",
        "4.1",
        "-pix_fmt",
        "yuv420p",
        "-g",
        "60",
        "-keyint_min",
        "60",
        "-sc_threshold",
        "0",
        "-maxrate",
        "9M",
        "-bufsize",
        "18M",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        "-shortest",
        str(mp4_path),
    ]
    print(f"encoding {frames} frames -> {mp4_path}")
    process = subprocess.Popen(command, stdin=subprocess.PIPE)
    started = time.time()
    try:
        assert process.stdin is not None
        for frame_index in range(frames):
            timestamp = frame_index / fps
            process.stdin.write(render_frame(timestamp, timeline, parts).tobytes())
            if frame_index % 150 == 0:
                elapsed = time.time() - started
                print(f"  frame {frame_index}/{frames}  {elapsed:.1f}s", flush=True)
        process.stdin.close()
        return_code = process.wait()
    except KeyboardInterrupt:
        process.kill()
        process.wait()
        raise
    except BrokenPipeError:
        return_code = process.wait()
        raise SystemExit(f"ffmpeg pipe closed unexpectedly (exit {return_code})")
    if return_code != 0:
        raise SystemExit(f"ffmpeg failed with exit code {return_code}")

    cover = render_frame(float(timeline["cover_time"]), timeline, parts)
    cover.save(cover_path, format="PNG")
    print(f"cover: {cover_path}")
    print(f"video: {mp4_path}")
    return mp4_path, cover_path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--lang", choices=["zh", "en", "all"], default="all")
    parser.add_argument("--preview", default="", help="comma-separated timestamps")
    parser.add_argument("--preview-only", action="store_true")
    args = parser.parse_args()
    check_fonts()
    screenshots = load_screenshots()
    languages = ["zh", "en"] if args.lang == "all" else [args.lang]
    preview_times = [float(value) for value in args.preview.split(",") if value.strip()]
    for lang in languages:
        timeline = load_timeline(lang)
        mix_path = ROOT / "assets" / f"mix_{lang}.wav"
        if not mix_path.exists():
            raise SystemExit(f"missing mix: {mix_path}; run build_assets.py --lang {lang}")
        print(f"\n[{lang}] total={timeline['total']:.2f}s, building scene layers")
        parts = build_parts(timeline, lang, screenshots)
        if preview_times:
            render_previews(lang, timeline, parts, preview_times)
        if not args.preview_only:
            encode_video(lang, timeline, parts, mix_path)


if __name__ == "__main__":
    main()
