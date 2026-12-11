import asyncio
import json
from dataclasses import asdict
import logging
from datetime import date, timedelta, timezone
from html import escape

from aiogram.exceptions import TelegramAPIError
from aiogram.types import InlineKeyboardMarkup

from app import analytics
from app.backup import backup
from app.card_delivery import send_card
from app.cards import Card, Tile, contribution_card, payment_card, report_card
from app.database import execute, rows
from app.finance import CORE, PAY, allocations, balances, confirm, month_add, schedule, setting, totals
from app.presentation import contribution, kb, money, payment_keyboard, payment_text, report_text

NOTICES = {
    "eve":(True,"15:00"), "payday":(True,"15:00"), "contribution":(True,"00:00"),
    "daily":(False,"21:00"), "weekly":(False,"20:00"), "monthly":(True,"09:00"),
    "annual":(True,"10:00"), "goals":(True,"00:00"), "leftovers":(True,"09:00"),
    "overdue":(False,"15:00"), "unfinished":(False,"15:00"), "limits":(False,"20:00"),
}
LOG = logging.getLogger(__name__)


async def tick(db, bot, owner, current):
    today=current.date()
    day=today.isoformat()
    clock=current.strftime("%H:%M")
    messages=[]
    cards={}
    async with db.write() as conn:
        start=await setting(conn,"start")
        if not start or start>day:
            return
        settings=NOTICES | await setting(conn,"notices",{})
        mode=await setting(conn,"mode","semi")
        auto_since=await setting(conn,"automatic_since","9999")
        def due(key, when=today):
            enabled, at=settings[key]
            return enabled and (when<today or when==today and clock>=at)
        await schedule(conn,month_add(today,2),today)
        month=date.fromisoformat(start).replace(day=1)
        this_month=today.replace(day=1)
        while month<this_month:
            next_month=month_add(month,1)
            if next_month<today or clock>=settings["monthly"][1]:
                data=await analytics.close_month(conn,month)
                key=month.isoformat()[:7]
                if due("monthly",next_month):
                    notice="month:"+key
                    cards[notice]=report_card(data,"Месячный отчёт")
                    messages.append((notice,report_text(data),kb(
                        ("Полный отчёт",f"reporttext:{data['start']}:{data['end']}"))))
                leftovers=data["leftovers"]
                if leftovers and due("leftovers",next_month):
                    messages.append(("left:"+key,f"<b>ОСТАТКИ · {key}</b>\n"
                        f"В резерве за месяц {money(sum(leftovers.values()))}",
                        kb(("Распределить","f:leftover"),("Решить позже","home"))))
            month=next_month
        for year in range(int(start[:4]),today.year):
            boundary=date(year+1,1,1)
            if boundary<today or clock>=settings["annual"][1]:
                data=await analytics.report(conn,f"{year}-01-01",f"{year}-12-31")
                await analytics.snapshot(conn,str(year),data)
                if due("annual",boundary):
                    text=report_text(data)
                    other=sum(data["lines"].get(k,[0,0])[1] for k,a in data["accounts"].items()
                              if a["kind"]=="saving")
                    text+=f"\nПополнения прочих накоплений {money(other)}"
                    notice=f"year:{year}"
                    cards[notice]=report_card(data,"Годовой отчёт")
                    messages.append((notice,text,kb(("Полный отчёт",f"reporttext:{year}-01-01:{year}-12-31"),
                        ("Динамика","chart:capital"),
                        ("Прогноз на 12 месяцев","forecast:12"),("План и факт",f"planfact:{year}-01-01:{year}-12-31"))))
        payments=await rows(conn,"SELECT * FROM payments WHERE status='pending' AND due<=:d",
                            d=(today+timedelta(days=1)).isoformat())
        accounts=await balances(conn)
        for p in payments:
            expected=date.fromisoformat(p["due"])
            notification_key=None
            key=f"{p['id']}:{p['attempt']}:{p['due']}"
            split=await allocations(conn,p)
            if (mode=="automatic" and expected<=today and
                f"{p['due']}T{settings['payday'][1]}" >= auto_since[:16] and
                (expected<today or clock>=settings["payday"][1])):
                before=accounts
                if await confirm(conn,p["id"],day):
                    accounts=await balances(conn)
                    if settings["contribution"][0]:
                        notice="auto:"+key
                        delta=[(k,accounts[k]["balance"]-before[k]["balance"]) for k in CORE]
                        cards[notice]=contribution_card(day,PAY[p["kind"]],accounts,delta,p["amount"],
                            sum(v for _,v in delta),totals(accounts)["capital"])
                        messages.append((notice,contribution(day,PAY[p["kind"]],before,accounts,CORE,p["amount"]),kb()))
                continue
            if p["reminder"] and p["reminder"]<=f"{day}T{clock}":
                notification_key=f"again:{key}:{p['reminder']}"
            elif expected==today+timedelta(days=1) and due("eve"):
                notification_key="eve:"+key
            elif expected==today and due("payday"):
                notification_key="payday:"+key
            elif expected<today and due("overdue"):
                notification_key="overdue:"+key
            elif expected<today and due("unfinished"):
                notification_key="unfinished:"+key
            if notification_key:
                label=notice_label(notification_key)
                cards[notification_key]=payment_card(p,split,accounts,label)
                markup=payment_keyboard(p,mode)
                markup.inline_keyboard.insert(0,kb(("Все категории","text:p:"+p["id"]),home=False).inline_keyboard[0])
                messages.append((notification_key,payment_text(p,split,accounts),markup))
        if due("goals"):
            for g in await rows(conn,"SELECT * FROM goals"):
                if accounts[g["account"]]["balance"]>=g["target"]:
                    messages.append((f"goal:{g['account']}:{g['version']}",
                                     f"🎉 Цель достигнута · <b>{escape(g['name'])}</b>",kb()))
        if due("limits"):
            recap=await analytics.report(conn,this_month.isoformat(),day)
            for key,limit in recap["plan"].items():
                if accounts[key]["kind"]!="expense" or not limit:
                    continue
                spent=await rows(conn,"""SELECT COALESCE(-SUM(e.amount),0) n FROM entries e
                    JOIN transactions t ON t.id=e.tx LEFT JOIN transactions o ON o.id=t.reverses
                    WHERE COALESCE(o.kind,t.kind)='expense' AND e.account=:k AND t.day>=:s AND t.day<=:d""",
                    k=key,s=this_month.isoformat(),d=day)
                used=spent[0]["n"]
                threshold="over" if used>limit else "100" if used==limit else "80" if used*100>=limit*80 else None
                if threshold:
                    messages.append((f"limit:{day[:7]}:{key}:{threshold}",
                        f"{escape(accounts[key]['name'])} · бюджет {money(used)} / {money(limit)}",kb()))
        for kind,offset in (("daily",0),("weekly",6)):
            if due(kind) and (kind=="daily" or today.weekday()==6):
                data=await analytics.report(conn,(today-timedelta(days=offset)).isoformat(),day)
                messages.append((f"{kind}:{day}",report_text(data),kb()))
        for key,text,markup in messages:
            await execute(conn,"""INSERT OR IGNORE INTO notification_queue
                SELECT :id,:body,:markup WHERE NOT EXISTS
                (SELECT 1 FROM notifications WHERE id=:id AND delivered IS NOT NULL)""",
                id=key,body=text,markup=json.dumps({"keyboard":markup.model_dump(mode="json"),
                    "card":asdict(cards[key]) if key in cards else None},ensure_ascii=False))
        pending=await rows(conn,"SELECT * FROM notification_queue ORDER BY rowid LIMIT 60")
    for item in pending:
        await deliver(db,current,item["id"],lambda: send_queued(bot,owner,item))
    if clock>="03:00":
        await deliver(db,current,"backup:"+day,lambda: asyncio.to_thread(backup,db.engine.url.database))


def notice_label(key):
    return {
        "eve":"Напоминание за день", "payday":"Сегодня день выплаты",
        "again":"Напоминание", "overdue":"Выплата просрочена",
        "unfinished":"Ожидает подтверждения",
    }[key.split(":",1)[0]]


async def send_queued(bot,owner,item):
    data=json.loads(item["markup"])
    markup=InlineKeyboardMarkup.model_validate(data.get("keyboard",data))
    card=data.get("card")
    if card:
        tiles=[Tile(**tile) for tile in card["tiles"]]
        return await send_card(bot,owner,Card(card["title"],tiles,card["subtitle"]),item["body"],markup)
    return await bot.send_message(owner,item["body"],reply_markup=markup)


async def deliver(db,current,key,send):
    stamp=current.astimezone(timezone.utc).isoformat()
    stale=(current.astimezone(timezone.utc)-timedelta(minutes=10)).isoformat()
    async with db.write() as conn:
        result=await execute(conn, """INSERT INTO notifications(id,claimed) VALUES (:id,:t)
            ON CONFLICT(id) DO UPDATE SET claimed=excluded.claimed WHERE delivered IS NULL
            AND (claimed IS NULL OR claimed<=:stale)""",id=key,t=stamp,stale=stale)
        if not result.rowcount:
            return False
    try:
        await send()
    except (TelegramAPIError,OSError,RuntimeError):
        LOG.warning("Запланированная задача завершилась ошибкой, повтор будет доступен позже.")
        return False
    async with db.write() as conn:
        await execute(conn,"UPDATE notifications SET delivered=:t WHERE id=:id",id=key,t=stamp)
        await execute(conn,"DELETE FROM notification_queue WHERE id=:id",id=key)
    return True



