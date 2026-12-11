"""Run SQL and finance invariants with only the Python standard library."""
import asyncio
import importlib.util
import sqlite3
import sys
import types
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


async def execute(conn, sql, **params):
    return conn.execute(sql, params)


async def rows(conn, sql, **params):
    return conn.execute(sql, params).fetchall()


async def main():
    import json

    sys.modules["app.database"] = types.SimpleNamespace(execute=execute, rows=rows)
    from app.finance import (
        ACCOUNTS, CORE, balances, confirm, initialize, payment, post, reverse,
        schedule, totals, working_date,
    )

    with sqlite3.connect(":memory:") as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        sys.modules["alembic"] = types.SimpleNamespace(op=conn)
        spec = importlib.util.spec_from_file_location("migration", "migrations/versions/0001_initial.py")
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        migration.upgrade()
        queue_spec = importlib.util.spec_from_file_location("queue", "migrations/versions/0002_notification_queue.py")
        queue = importlib.util.module_from_spec(queue_spec)
        queue_spec.loader.exec_module(queue)
        queue.upgrade()
        if len(sys.argv)>1:
            configuration=json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
        else:
            configuration = {
                "start": "2024-02-01", "balances": dict.fromkeys(ACCOUNTS,0)|{"free":50},
                "plan": {"salary":{"day":5,"amount":20,"items":{"car":20}},
                         "advance":{"day":19,"amount":35,"items":{"apartment":35}}},
            }
        start = date.fromisoformat(configuration["start"])
        assert await initialize(conn,configuration)
        assert not await initialize(conn,configuration)
        before = totals(await balances(conn))
        assert before["capital"]==sum(configuration["balances"].values())
        await schedule(conn,start.replace(day=28),start)
        key = f"{start:%Y-%m}:advance"
        expected = await payment(conn,key)
        assert expected["status"]=="pending"
        assert expected["due"]==working_date(date.fromisoformat(expected["nominal"]),{}).isoformat()
        for known in configuration.get("already_received",[]):
            initial_payment=await payment(conn,f"{known['nominal'][:7]}:{known['kind']}")
            assert initial_payment["status"]=="opening"
        assert await confirm(conn,key,start.replace(day=28).isoformat())
        assert not await confirm(conn,key,start.replace(day=28).isoformat())
        after = totals(await balances(conn))
        advance = configuration["plan"]["advance"]
        assert after["capital"]-before["capital"]==advance["amount"]
        assert after["core"]-before["core"]==sum(advance["items"].get(k,0) for k in CORE)
        assert await post(conn,"test-transfer","transfer",start.replace(day=28).isoformat(),
                          {next(iter(advance["items"])):-1,"reserve":1})
        assert totals(await balances(conn))["capital"]==after["capital"]
        assert await reverse(conn,"test-transfer","test-reversal")
        assert not await reverse(conn,"test-transfer","test-reversal-duplicate")
        assert totals(await balances(conn))==after
        assert conn.execute("PRAGMA integrity_check").fetchone()[0]=="ok"
        assert conn.execute("PRAGMA foreign_key_check").fetchall()==[]
        queue.downgrade()
        migration.downgrade()
        migration.upgrade()
    print("SQLite smoke checks passed")


if __name__ == "__main__":
    asyncio.run(main())


