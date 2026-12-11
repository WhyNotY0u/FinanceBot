from io import BytesIO
from unittest.mock import AsyncMock

from aiogram.types import CallbackQuery, Chat, Message, PhotoSize, User
from PIL import Image

from app.card_delivery import send_card, show_card
from app.cards import BG, GREEN, PANEL, Card, Tile, render
from app.presentation import kb


def sample():
    return Card(
        "Финансовые цели",
        [
            Tile(
                "Квартира — первоначальный взнос",
                "45 000 сум",
                "До цели 55 000 сум",
                GREEN,
                "apartment",
                45,
            )
        ],
        "Данные на 01.02.2025",
    )


def test_png_layout():
    with Image.open(BytesIO(render(sample()))) as image:
        assert image.format == "PNG"
        assert image.width == 960 and 400 < image.height < 600
        assert image.getpixel((0, 0)) == tuple(bytes.fromhex(BG[1:]))
        assert image.getpixel((900, 240)) == tuple(bytes.fromhex(PANEL[1:]))
        assert tuple(bytes.fromhex(GREEN[1:])) in set(image.getdata())


async def test_render_error_falls_back(monkeypatch):
    def fail(_):
        raise RuntimeError("font unavailable")

    monkeypatch.setattr("app.card_delivery.render", fail)
    bot = AsyncMock()
    markup = kb()
    await send_card(bot, 7, sample(), "Карточка текстом", markup)
    bot.send_photo.assert_not_awaited()
    bot.send_message.assert_awaited_once_with(
        7, "Карточка текстом", reply_markup=markup
    )


async def test_callback_edits_media(monkeypatch):
    from datetime import datetime, timezone

    edit = AsyncMock()
    monkeypatch.setattr(Message, "edit_media", edit)
    user = User(id=7, is_bot=False, first_name="Владелец")
    msg = Message(
        message_id=1,
        date=datetime.now(timezone.utc),
        chat=Chat(id=7, type="private"),
        photo=[
            PhotoSize(file_id="photo", file_unique_id="unique", width=50, height=50)
        ],
    )
    callback = CallbackQuery(
        id="1", from_user=user, chat_instance="chat", message=msg, data="home"
    )
    fallback = AsyncMock()
    await show_card(callback, sample(), "Текст", kb(), fallback)
    edit.assert_awaited_once()
    fallback.assert_not_awaited()
