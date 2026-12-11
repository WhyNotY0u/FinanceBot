import asyncio
import os
import subprocess
import sys
from datetime import date, datetime, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from openpyxl import load_workbook

from app import analytics
from app.backup import copy_verified, restore
from app.database import Database
from app.finance import (
    ACCOUNTS, balances, confirm, initialize, payment, post, reverse, save_plan, schedule,
    totals, working_date,
)
from app.input import quick_expense
from app.tasks import deliver
from app.telegram import OwnerOnly


def configuration():
    return dict(start="2025-02-07",balances=dict.fromkeys(ACCOUNTS,0)|{"apartment":400,"food":80},
                plan={
                    "salary":dict(day=8,amount=220,items={"apartment":120,"car":30,"travel":30,"food":40}),
                    "advance":dict(day=20,amount=350,items={"apartment":200,"car":50,"travel":50,
                                                            "food":30,"saving":20}),
                },already_received=[dict(nominal="2025-02-08",paid="2025-02-07",kind="salary",amount=220)])


@pytest.fixture
async def db(tmp_path):
    file=tmp_path/"test.db"
    url=f"sqlite+aiosqlite:///{file.as_posix()}"
    subprocess.run([sys.executable,"-m","alembic","upgrade","head"], check=True,
                   env=os.environ|{"DATABASE_URL":url,"DATA_DIR":str(tmp_path)})
    database=Database(url)
    async with database.write() as conn:
        assert await initialize(conn,configuration())
        assert not await initialize(conn,configuration())
        await schedule(conn,date(2025,4,1),date(2025,2,7))
    yield database
    await database.engine.dispose()


async def test_opening_and_transfers(db):
    async with db.write() as conn:
        assert totals(await balances(conn))==dict(core=400,savings=400,budget=80,reserve=0,capital=480)
        assert not await confirm(conn,"2025-02:salary","2025-02-07")
        await post(conn,"x","topup","2025-02-10",{"food":-20,"car":20})
        assert totals(await balances(conn))["capital"]==480
        await post(conn,"i","interest","2025-02-11",{"apartment":4})
        await post(conn,"w","withdraw","2025-02-12",{"car":-10,"free":10})
        await post(conn,"e","expense","2025-02-13",{"free":-5})
        await post(conn,"c","correction","2025-02-14",{"free":2})
        assert await reverse(conn,"c","rc")
        assert not await reverse(conn,"c","rc2")
        r=await analytics.report(conn,"2025-02-01","2025-02-28")
        assert r["income"]==4 and r["received"]==224 and r["expenses"]==5
        assert r["capital"]["capital"]==479


async def test_concurrent_payment(db):
    async def apply():
        async with db.write() as conn:
            return await confirm(conn,"2025-02:advance","2025-02-20")
    assert sorted(await asyncio.gather(apply(),apply()))==[False,True]
    async with db.write() as conn:
        assert totals(await balances(conn))==dict(core=700,savings=720,budget=110,reserve=0,capital=830)
        assert await reverse(conn,"pay:2025-02:advance:0","reversal")
        assert (await payment(conn,"2025-02:advance"))["status"]=="pending"
        assert not await confirm(conn,"2025-02:advance","2025-02-20",expected=0)
        assert await confirm(conn,"2025-02:advance","2025-02-20",expected=1)


@pytest.mark.parametrize("actual",[210,430])
async def test_custom_payment(db,actual):
    with pytest.raises(RuntimeError):
        async with db.write() as conn:
            await confirm(conn,"2025-02:advance","2025-02-20",{"car":actual})
            raise RuntimeError("interrupted")
    async with db.write() as conn:
        assert (await payment(conn,"2025-02:advance"))["status"]=="pending"
        assert await confirm(conn,"2025-02:advance","2025-02-20",{"car":actual})
        assert totals(await balances(conn))["capital"]==480+actual


async def test_close_forecast_export(db):
    async with db.write() as conn:
        await confirm(conn,"2025-02:advance","2025-02-20")
        points=await analytics.forecast(conn,date(2025,2,20),cycles=1)
        assert points[-1][1]["apartment"]==920
        closing=await analytics.close_month(conn,date(2025,2,1))
        assert closing["leftovers"]=={"food":110}
        await post(conn,"redistribute","leftover","2025-03-01",{"reserve":-25,"travel":25})
        assert totals(await balances(conn))["capital"]==830
        assert totals(await balances(conn))["reserve"]==85
        assert (await analytics.close_month(conn,date(2025,2,1)))["leftovers"]=={"food":110}
        data=await analytics.export(conn,"2025-02-07","2025-03-01")
        book=load_workbook(BytesIO(data))
        assert len(book.sheetnames)==11
        assert book["Доходы"].freeze_panes=="A2"


async def test_plan_versions(db):
    plan=configuration()["plan"]
    plan["advance"]["items"]["travel"]+=10
    async with db.write() as conn:
        with pytest.raises(ValueError):
            await save_plan(conn,"2025-03-01",plan)
        plan["advance"]["amount"]+=10
        await save_plan(conn,"2025-03-01",plan)
        await schedule(conn,date(2025,4,1),date(2025,2,21))
        assert (await payment(conn,"2025-02:advance"))["amount"]==350
        assert (await payment(conn,"2025-03:advance"))["amount"]==360


async def test_calendar(db):
    assert working_date(date(2025,2,8),{})==date(2025,2,7)
    assert working_date(date(2025,2,9),{})==date(2025,2,7)
    assert working_date(date(2025,2,9),{"2025-02-07":False})==date(2025,2,6)
    assert working_date(date(2025,2,9),{"2025-02-08":True})==date(2025,2,8)


async def test_invalid_ledger(db):
    async with db.write() as conn:
        for kind,entries in (("income",{"car":-5}),("transfer",{"car":10}),
                             ("expense",{"food":-81}),("gift",{"car":10**15})):
            with pytest.raises(ValueError):
                await post(conn,"invalid",kind,"2025-02-09",entries)
        assert totals(await balances(conn))["capital"]==480


async def test_notification_dedup(db):
    send=AsyncMock()
    time=datetime(2025,2,20,10,tzinfo=timezone.utc)
    assert await deliver(db,time,"persistent",send)
    assert not await deliver(db,time,"persistent",send)
    send.assert_awaited_once()


async def test_backup(db,tmp_path):
    copy=tmp_path/"copy.sqlite"
    destination=tmp_path/"restore.sqlite"
    copy_verified(db.engine.url.database,copy)
    restore(copy,destination)
    restored=Database(f"sqlite+aiosqlite:///{destination.as_posix()}")
    async with restored.write() as conn:
        assert totals(await balances(conn))["capital"]==480
    await restored.engine.dispose()


@pytest.mark.parametrize("user,chat,typ,allowed",[(7,7,"private",True),(9,9,"private",False),
                                                    (7,-9,"group",False)])
async def test_owner(user,chat,typ,allowed):
    handler=AsyncMock()
    event=SimpleNamespace(from_user=SimpleNamespace(id=user),chat=SimpleNamespace(id=chat,type=typ))
    await OwnerOnly(7)(handler,event,{})
    assert bool(handler.await_count)==allowed


def test_formats():
    assert quick_expense("50к еда")[:2]==(50000,"food")
    assert quick_expense("1.5м техника")[:2]==(1500000,"saving")
    assert quick_expense("150 000 ресторан")[:2]==(150000,None)
    assert analytics.chart([],"Нет данных",{}).startswith(b"\x89PNG")

async def test_closed_period_revision(db):
    from app.finance import closed_budget_adjustments
    async with db.write() as conn:
        old=await analytics.close_month(conn,date(2025,2,1))
        assert old["leftovers"]=={"food":80}
        changes={"food":-25}
        await closed_budget_adjustments(conn,"late","2025-02-09",changes,before=True)
        await post(conn,"late","expense","2025-02-09",changes)
        corrected=await analytics.close_month(conn,date(2025,2,1))
        assert corrected["leftovers"]=={"food":55}
        assert corrected["expenses"]==25
        assert corrected["capital"]["capital"]==455
        assert await reverse(conn,"late","undo-late")
        assert (await analytics.close_month(conn,date(2025,2,1)))["leftovers"]=={"food":80}

async def test_scheduler_times_and_restart(db,monkeypatch,tmp_path):
    from zoneinfo import ZoneInfo

    from app.tasks import tick
    monkeypatch.setattr("app.tasks.backup",lambda _: tmp_path/"copy.sqlite")
    bot=AsyncMock()
    zone=ZoneInfo("Asia/Tashkent")
    await tick(db,bot,7,datetime(2025,2,19,14,59,tzinfo=zone))
    bot.send_message.assert_not_awaited()
    bot.send_photo.assert_not_awaited()
    await tick(db,bot,7,datetime(2025,2,19,15,0,tzinfo=zone))
    await tick(db,bot,7,datetime(2025,2,19,15,30,tzinfo=zone))
    assert bot.send_photo.await_count==1
    await tick(db,bot,7,datetime(2025,2,20,15,0,tzinfo=zone))
    assert bot.send_photo.await_count==2
    async with db.write() as conn:
        assert (await payment(conn,"2025-02:advance"))["status"]=="pending"
        assert totals(await balances(conn))["capital"]==480


async def test_manual_moved_payment(db):
    from app.database import execute
    async with db.write() as conn:
        await execute(conn,"UPDATE payments SET due=:due,manual=1 WHERE id=:id",
                      due="2025-02-21",id="2025-02:advance")
        await schedule(conn,date(2025,3,1),date(2025,2,10))
        assert (await payment(conn,"2025-02:advance"))["due"]=="2025-02-21"


def test_leap_month_boundary():
    from app.finance import month_add
    assert month_add(date(2024,1,31),1)==date(2024,2,29)
    assert month_add(date(2024,12,31),1)==date(2025,1,31)


@pytest.mark.parametrize("action",[
    "home","a:apartment","a:car","a:travel","capital","payments","goals","forecast:3",
    "report:month","p:2025-02:advance",
])
async def test_primary_screens_use_cards(db,monkeypatch,action):
    from aiogram.fsm.context import FSMContext
    from aiogram.fsm.storage.base import StorageKey
    from aiogram.fsm.storage.memory import MemoryStorage

    from app import telegram
    from app.cards import render

    monkeypatch.setattr(telegram,"now",lambda: datetime(2025,2,19,12))
    event=AsyncMock()
    state=FSMContext(MemoryStorage(),StorageKey(bot_id=1,chat_id=1,user_id=1))
    display=AsyncMock()
    monkeypatch.setattr(telegram,"display",display)
    await telegram.screen(event,state,db,action)
    display.assert_awaited_once()
    _,fallback,markup,card=display.await_args.args
    assert fallback and markup.inline_keyboard
    assert render(card).startswith(b"\x89PNG")
