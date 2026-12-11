from contextlib import asynccontextmanager

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import create_async_engine


class Database:
    def __init__(self, url: str):
        self.engine = create_async_engine(url, hide_parameters=True)

        @event.listens_for(self.engine.sync_engine, "connect")
        def configure(connection, _):
            cursor = connection.cursor()
            for pragma in ("busy_timeout=10000", "foreign_keys=ON", "journal_mode=WAL"):
                cursor.execute(f"PRAGMA {pragma}")
            cursor.close()

    @asynccontextmanager
    async def write(self):
        async with self.engine.connect() as conn:
            await conn.exec_driver_sql("BEGIN IMMEDIATE")
            async with conn.begin_nested():
                yield conn
            await conn.commit()


async def rows(conn, sql, **params):
    return (await conn.execute(text(sql), params)).mappings().all()


async def execute(conn, sql, **params):
    return await conn.execute(text(sql), params)
