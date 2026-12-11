import asyncio
import os
from pathlib import Path

from aiogram import Bot
from dotenv import load_dotenv


async def identify():
    config = Path(__file__).resolve().parents[1] / ".env"
    load_dotenv(config, encoding="utf-8-sig")
    token = os.getenv("BOT_TOKEN", "").strip()
    if not token:
        raise SystemExit(f"Заполните BOT_TOKEN в файле {config} и сохраните его.")
    async with Bot(token) as bot:
        print("Отправьте /start вашему боту в личном чате.")
        updates=await bot.get_updates(timeout=45,allowed_updates=["message"])
        ids={u.message.from_user.id for u in updates if u.message and u.message.from_user
             and u.message.chat.type=="private" and u.message.text=="/start"}
        for owner in sorted(ids):
            print(owner)
        if not ids:
            print("Сообщение не поступило. Запустите команду ещё раз.")


if __name__=="__main__":
    asyncio.run(identify())

