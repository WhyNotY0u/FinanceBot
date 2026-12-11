import asyncio

from alembic import context

from app.config import DATA, URL
from app.database import Database


def run(connection):
    context.configure(connection=connection)
    with context.begin_transaction():
        context.run_migrations()


async def main():
    DATA.mkdir(parents=True, exist_ok=True)
    db = Database(URL)
    try:
        async with db.engine.begin() as conn:
            await conn.run_sync(run)
    finally:
        await db.engine.dispose()


asyncio.run(main())
