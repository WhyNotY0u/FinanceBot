import asyncio
import logging

from aiogram.exceptions import TelegramBadRequest
from aiogram.types import BufferedInputFile, CallbackQuery, InputMediaPhoto

from app.cards import Card, render

LOG = logging.getLogger(__name__)


async def png(card: Card):
    try:
        return await asyncio.to_thread(render, card)
    except Exception as error:
        LOG.warning("Ошибка генерации карточки (%s)", type(error).__name__)
        return None


def image_file(payload):
    return BufferedInputFile(payload, filename="myfinance.png")


async def show_card(event, card, text, markup, respond):
    payload = await png(card)
    if not payload:
        return await respond(event, text, markup)
    callback = isinstance(event, CallbackQuery)
    message = event.message if callback else event
    try:
        if callback and (
            getattr(message, "photo", None) or getattr(message, "text", None)
        ):
            try:
                return await message.edit_media(
                    InputMediaPhoto(media=image_file(payload)), reply_markup=markup
                )
            except TelegramBadRequest as error:
                if "message is not modified" in str(error):
                    try:
                        return await message.edit_reply_markup(reply_markup=markup)
                    except TelegramBadRequest as edit_error:
                        if "message is not modified" in str(edit_error):
                            return None
                        raise
        result = await message.answer_photo(image_file(payload), reply_markup=markup)
        if callback:
            try:
                await message.edit_reply_markup(reply_markup=None)
            except TelegramBadRequest:
                pass
        return result
    except TelegramBadRequest:
        return await respond(event, text, markup)


async def send_card(bot, owner, card, text, markup):
    payload = await png(card)
    if payload:
        try:
            return await bot.send_photo(owner, image_file(payload), reply_markup=markup)
        except TelegramBadRequest:
            pass
    return await bot.send_message(owner, text, reply_markup=markup)
