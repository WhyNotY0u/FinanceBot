import asyncio
import logging
import os
from pathlib import Path

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.fsm.storage.memory import MemoryStorage, SimpleEventIsolation
from aiogram.types import BotCommand, BotCommandScopeChat
from apscheduler.schedulers.asyncio import AsyncIOScheduler

from app.config import DATA, URL, ZONE, now
from app.database import Database
from app.tasks import tick
from app.telegram import COMMANDS, OwnerOnly, router


async def main():
    os.umask(0o077)
    logging.basicConfig(level=os.getenv("LOG_LEVEL","INFO"))
    owner=int(os.environ["ALLOWED_USER_ID"])
    if owner<=0:
        raise ValueError("ALLOWED_USER_ID must be positive")
    DATA.mkdir(mode=0o700,parents=True,exist_ok=True)
    heartbeat=Path(DATA,"heartbeat")
    database=Database(URL)
    bot=Bot(os.environ["BOT_TOKEN"],default=DefaultBotProperties(parse_mode="HTML"))
    dp=Dispatcher(storage=MemoryStorage(),events_isolation=SimpleEventIsolation(),db=database)
    guard=OwnerOnly(owner)
    router.message.outer_middleware(guard)
    router.callback_query.outer_middleware(guard)
    dp.include_router(router)
    scheduler=AsyncIOScheduler(timezone=ZONE)

    async def work():
        try:
            await tick(database,bot,owner,now())
            heartbeat.touch()
        except Exception as err:
            logging.getLogger(__name__).error("Scheduler error (%s)",type(err).__name__)

    @dp.errors()
    async def unexpected(event):
        logging.getLogger(__name__).error("Handler error (%s)",type(event.exception).__name__)
        message=event.update.message or getattr(event.update.callback_query,"message",None)
        if message and message.chat.id==owner and message.chat.type=="private":
            await message.answer("Не удалось завершить действие. Проверьте историю перед повтором.")

    async def startup():
        await bot.set_my_commands(
            [BotCommand(command=name,description=entry[1]) for name,entry in COMMANDS.items()],
            scope=BotCommandScopeChat(chat_id=owner),
        )
        scheduler.add_job(work,"interval",seconds=30,id="finance",next_run_time=now(),
                          coalesce=True,max_instances=1,misfire_grace_time=120)
        scheduler.start()

    dp.startup.register(startup)
    try:
        await dp.start_polling(bot,allowed_updates=dp.resolve_used_update_types(),
                               close_bot_session=False)
    finally:
        if scheduler.running:
            scheduler.shutdown(wait=False)
            await asyncio.sleep(0)
        heartbeat.unlink(missing_ok=True)
        await bot.session.close()
        await database.engine.dispose()


if __name__=="__main__":
    asyncio.run(main())
