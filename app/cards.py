"""Render compact financial cards for the Telegram chat."""

from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
from pathlib import Path

from matplotlib import get_data_path
from PIL import Image, ImageDraw, ImageFont

from app.presentation import dmy, money, signed

BG = "#10141C"
PANEL = "#1D2430"
WHITE = "#F1F5FB"
MUTED = "#A7B3C5"
GREEN = "#64E4A6"
PURPLE = "#C1A6FF"
BLUE = "#78CDFF"
RED = "#FFA5AC"
ACCENTS = {"apartment": GREEN, "car": PURPLE, "travel": BLUE}
WIDTH = 960
PAD = 42


@dataclass(frozen=True)
class Tile:
    label: str
    value: str
    detail: str = ""
    accent: str = WHITE
    icon: str = ""
    progress: int | None = None


@dataclass(frozen=True)
class Card:
    title: str
    tiles: list[Tile]
    subtitle: str = ""


@lru_cache(maxsize=1)
def font_dir() -> Path:
    return Path(get_data_path()) / "fonts" / "ttf"


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    name = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
    return ImageFont.truetype(str(font_dir() / name), size)


def fit(draw, text, width, size, *, bold=False, minimum=26):
    for current in range(size, minimum - 1, -2):
        face = font(current, bold)
        if draw.textlength(text, font=face) <= width:
            return text, face
    face = font(minimum, bold)
    while text and draw.textlength(text + "…", font=face) > width:
        text = text[:-1]
    return text + "…", face


def icon(draw, x, y, name, color):
    draw.rounded_rectangle((x, y, x + 61, y + 61), radius=17, fill=BG)
    x += 14
    y += 14
    if name == "apartment":
        draw.line(
            [(x, y + 15), (x + 16, y + 2), (x + 32, y + 15)],
            fill=color,
            width=4,
            joint="curve",
        )
        draw.line(
            [(x + 5, y + 13), (x + 5, y + 30), (x + 27, y + 30), (x + 27, y + 13)],
            fill=color,
            width=4,
            joint="curve",
        )
    elif name == "car":
        draw.rounded_rectangle(
            (x, y + 12, x + 32, y + 27), radius=4, outline=color, width=3
        )
        draw.line(
            [(x + 4, y + 13), (x + 9, y + 5), (x + 23, y + 5), (x + 28, y + 13)],
            fill=color,
            width=3,
        )
        for offset in (5, 23):
            draw.ellipse((x + offset, y + 24, x + offset + 5, y + 30), fill=color)
    elif name == "travel":
        draw.line(
            [
                (x + 2, y + 29),
                (x + 30, y + 2),
                (x + 24, y + 28),
                (x + 16, y + 18),
                (x + 2, y + 12),
                (x + 30, y + 2),
            ],
            fill=color,
            width=3,
            joint="curve",
        )
    else:
        draw.ellipse((x + 3, y + 3, x + 29, y + 29), outline=color, width=3)
        draw.line(
            [(x + 9, y + 16), (x + 14, y + 21), (x + 24, y + 11)],
            fill=color,
            width=3,
            joint="curve",
        )


def render(card: Card) -> bytes:
    heights = [
        125 + 40 * bool(t.detail) + 32 * (t.progress is not None) for t in card.tiles
    ]
    header = 198 if card.subtitle else 160
    height = header + sum(heights) + max(0, len(heights) - 1) * 16 + PAD
    image = Image.new("RGB", (WIDTH, height), BG)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((PAD, 42, PAD + 33, 75), radius=10, fill=GREEN)
    draw.text(
        (PAD + 48, 58), "MyFinanceBot", font=font(27, True), fill=MUTED, anchor="lm"
    )
    title, face = fit(draw, card.title, WIDTH - 2 * PAD, 54, bold=True)
    draw.text((PAD, 94), title, font=face, fill=WHITE, anchor="lt")
    if card.subtitle:
        subtitle, face = fit(draw, card.subtitle, WIDTH - 2 * PAD, 29)
        draw.text((PAD, 153), subtitle, font=face, fill=MUTED, anchor="lt")
    y = header
    for tile, tile_height in zip(card.tiles, heights):
        draw.rounded_rectangle(
            (PAD, y, WIDTH - PAD, y + tile_height), radius=28, fill=PANEL
        )
        x = PAD + 25
        available = WIDTH - 2 * PAD - 50
        if tile.icon:
            icon(draw, x, y + 26, tile.icon, tile.accent)
            x += 82
            available -= 82
        label, face = fit(draw, tile.label, available, 30)
        draw.text((x, y + 21), label, font=face, fill=MUTED, anchor="lt")
        value, face = fit(draw, tile.value, available, 50, bold=True)
        draw.text((x, y + 60), value, font=face, fill=tile.accent, anchor="lt")
        if tile.detail:
            detail, face = fit(draw, tile.detail, available, 28)
            draw.text((x, y + 120), detail, font=face, fill=MUTED, anchor="lt")
        if tile.progress is not None:
            left, right = PAD + 25, WIDTH - PAD - 25
            top = y + tile_height - 25
            draw.rounded_rectangle((left, top, right, top + 10), radius=5, fill=BG)
            fill = round((right - left) * max(0, min(100, tile.progress)) / 100)
            if fill:
                draw.rounded_rectangle(
                    (left, top, left + max(5, fill), top + 10),
                    radius=5,
                    fill=tile.accent,
                )
        y += tile_height + 16
    output = BytesIO()
    image.save(output, format="PNG", compress_level=4)
    return output.getvalue()


def plain_name(name: str) -> str:
    return name.lstrip("🏠🚗✈️👕🍽❤️🛒💵📦 ")


def account_tile(key, account, detail="", value=None):
    return Tile(
        plain_name(account["name"]),
        money(account["balance"] if value is None else value),
        detail,
        ACCENTS.get(key, WHITE),
        key if key in ACCENTS else "",
    )


def goal_tile(goal, balance, key, forecast=""):
    progress = min(100, balance * 100 // goal["target"])
    return Tile(
        goal["name"],
        f"{progress}%",
        forecast or f"{money(balance)} из {money(goal['target'])}",
        ACCENTS.get(key, GREEN),
        key,
        progress,
    )


def payment_card(item, split, accounts, status=""):
    label = "Зарплата" if item["kind"] == "salary" else "Аванс"
    return Card(
        label,
        [
            Tile("Сумма выплаты", money(item["amount"]), status, GREEN),
            *(
                account_tile(k, accounts[k], value=split[k])
                for k in ACCENTS
                if k in split
            ),
        ],
        dmy(item["due"]),
    )


def report_card(data, title="Финансовый отчёт"):
    accounts = data["accounts"]
    change = data["change"]
    return Card(
        title,
        [
            Tile(
                "Общий капитал",
                money(data["capital"]["capital"]),
                f"За период {signed(change)}",
                GREEN if change >= 0 else RED,
            ),
            *(
                account_tile(
                    k,
                    accounts[k],
                    f"Пополнения {signed(data['lines'].get(k, [0, 0])[1])}",
                )
                for k in ACCENTS
            ),
            Tile(
                "Получено",
                money(data["received"]),
                f"Расходы {money(data['expenses'])}",
            ),
        ],
        f"{dmy(max(data['first'], data['start']))}  —  {dmy(data['end'])}",
    )


def contribution_card(day, label, after, keys, value, change, capital):
    return Card(
        "Выплата распределена",
        [
            Tile(label, money(value), f"В основные накопления {signed(change)}", GREEN),
            *(
                account_tile(
                    k,
                    after[k],
                    detail=f"Было {money(after[k]['balance'] - delta)} · {signed(delta)}",
                )
                for k, delta in keys
            ),
            Tile("Общий капитал", money(capital), accent=GREEN),
        ],
        dmy(day),
    )
