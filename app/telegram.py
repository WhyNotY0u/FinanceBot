import asyncio
import re
import secrets
from datetime import date, timedelta
from html import escape

from aiogram import BaseMiddleware, F, Router
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command, StateFilter
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import BufferedInputFile, CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup

from app import analytics
from app.card_delivery import show_card
from app.cards import (
    ACCENTS, BLUE, GREEN, RED, Card, Tile, account_tile, contribution_card, goal_tile, payment_card,
    plain_name, report_card,
)
from app.config import now
from app.database import execute, rows
from app.finance import (
    CORE, LABELS, PAY, allocations, amount, balances, closed_budget_adjustments, confirm, initialize, month_add, payment,
    plan_totals, post, reverse, save_plan, schedule, set_setting, setting, totals,
)
from app.input import parse_day, parse_json, parse_money, quick_expense, split_amounts
from app.presentation import MENU, REPLY, contribution, dmy, kb, money, payment_keyboard, payment_text, report_text, signed

router = Router()


class OwnerOnly(BaseMiddleware):
    def __init__(self, owner: int):
        self.owner = owner

    async def __call__(self, handler, event, data):
        message = event.message if isinstance(event,CallbackQuery) else event
        if (event.from_user and event.from_user.id == self.owner and message
            and message.chat.type == "private" and message.chat.id == self.owner):
            return await handler(event,data)
        if isinstance(event,CallbackQuery):
            await event.answer()


class Form(StatesGroup):
    input = State()
    approval = State()


COMMANDS = dict(start=("home","Главный экран"), help=("help","Справка"),
    balance=("home","Основные накопления"), capital=("capital","Общий капитал"),
    apartment=("a:apartment","Квартира"), car=("a:car","Машина"), travel=("a:travel","Путешествия"),
    income=("f:income","Дополнительный доход"), expense=("f:expense","Расход"),
    report=("reports","Отчёты"), forecast=("forecast","Прогноз"), calendar=("payments","Календарь"),
    goals=("goals","Финансовые цели"), history=("history:0","История"),
    settings=("settings","Настройки"), cancel=("cancel","Отмена действия"))
REPLY_ACTIONS = dict(zip((t for row in MENU for t in row), (
    "a:apartment","a:car","a:travel","capital","f:topup","f:withdraw",
    "reports","forecast","payments","history:0","other","settings",
)))
PERIODS = {"today":"Сегодня","yesterday":"Вчера","week":"Неделя","month":"Текущий месяц",
           "previous":"Предыдущий месяц","year":"Год","all":"Всё время"}


def period(key, today, first):
    month = today.replace(day=1)
    yesterday = today-timedelta(days=1)
    return {
        "today":(today,today), "yesterday":(yesterday,yesterday),
        "week":(today-timedelta(days=6),today), "month":(month,today),
        "previous":(month_add(month,-1),month-timedelta(days=1)),
        "year":(today.replace(month=1,day=1),today), "all":(first,today),
    }[key]


async def respond(event, text, markup=None):
    if isinstance(event,CallbackQuery):
        if getattr(event.message,"photo",None):
            result=await event.message.answer(text,reply_markup=markup)
            try:
                await event.message.edit_reply_markup(reply_markup=None)
            except TelegramBadRequest:
                pass
            return result
        try:
            return await event.message.edit_text(text,reply_markup=markup)
        except TelegramBadRequest as error:
            if "message is not modified" in str(error):
                return None
            return await event.message.answer(text,reply_markup=markup)
    return await event.answer(text,reply_markup=markup)


async def display(event,text,markup,card=None):
    if card is None:
        return await respond(event,text,markup)
    return await show_card(event,card,text,markup,respond)


def home_keyboard():
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=label,callback_data=REPLY_ACTIONS[label]) for label in row]
        for row in MENU
    ])


def paid_view(day,label,before,after,value):
    delta=[(k,after[k]["balance"]-before[k]["balance"]) for k in CORE]
    card=contribution_card(day,label,after,delta,value,sum(v for _,v in delta),totals(after)["capital"])
    return contribution(day,label,before,after,CORE,value),card


async def document(event, payload, name, photo=False):
    message = event.message if isinstance(event,CallbackQuery) else event
    file = BufferedInputFile(payload, filename=name)
    if photo:
        await message.answer_photo(file)
    else:
        await message.answer_document(file)


async def upcoming(conn,today):
    await schedule(conn,month_add(today,2),today)
    pending = await rows(conn, """SELECT * FROM payments WHERE status='pending'
        ORDER BY due,id""")
    future = next((p for p in pending if p["due"]>=today.isoformat()),None)
    return future, [p for p in pending if p["due"]<today.isoformat()]


async def goal_text(conn, account, today, balance):
    goals = await rows(conn,"SELECT * FROM goals WHERE account=:a",a=account)
    if not goals:
        return "Цель не задана"
    goal = goals[0]
    done = min(100,balance*100//goal["target"])
    end = today if done == 100 else None
    if end is None:
        for day, values in await analytics.forecast(conn,today,cycles=120):
            if values[account] >= goal["target"]:
                end = day
                break
    return (f"<b>{escape(goal['name'])}</b> · {money(goal['target'])}\n"
            f"{'█'*(done//5)}{'░'*(20-done//5)} {done}%\n"
            f"Осталось {money(max(0,goal['target']-balance))}\n"
            f"Желаемая дата {dmy(goal['desired']) if goal['desired'] else '—'}\n"
            f"Прогноз {dmy(end) if end else 'за пределами 10 лет'}")


FORMS = {
    "init": "Пришлите приватную конфигурацию JSON по схеме в README. "
            "После проверки подтвердите финансовый план и начальные балансы.",
    "income": "Введите «тип | счета и суммы | дата | комментарий». "
              "Типы income, bonus, gift, interest. Пример формата «gift | free=100 | сегодня | подарок».",
    "expense": "Введите сумму и комментарий, например «50к еда». "
               "Для явного выбора используйте «счёт | сумма | дата | комментарий».",
    "topup": "Введите «источник | счёт накоплений | сумма | дата | комментарий». "
             "Источники — свой счёт либо income, bonus, gift, interest.",
    "withdraw": "Введите «счёт накоплений | назначение | сумма | дата | комментарий». "
                "Укажите свой счёт для перевода или expense для расхода.",
    "transfer": "Введите «откуда | куда | сумма | дата | комментарий».",
    "leftover": "Введите «счета и суммы | дата | комментарий». Пример формата «food=100, car=200 | сегодня | остатки».",
    "interest": "Введите «счёт | сумма | дата | комментарий».",
    "reconcile": "Введите «счёт | банковский баланс | причина | тип». "
                 "Типы correction, interest, income, expense, transfer:счёт.",
    "goal": "Введите «счёт | название | целевая сумма | желаемая дата или -».",
    "move": "Введите новую дату выплаты.",
    "custom": "Введите «фактическая сумма | счета и суммы». "
              "Распределение должно совпасть с фактической суммой.",
    "plan": "Введите JSON с полями effective и plan. Формат плана описан в README.",
    "calendar": "Введите JSON с полем days. Каждый элемент содержит day, working и reason. "
                "Поле verified_year при наличии отмечает год как проверенный.",
    "account": "Введите «код | название | место хранения | тип». Виды saving, expense, free.",
    "rename": "Введите «код | новое название».",
    "archive": "Введите код счёта. Для архивации требуется нулевой баланс.",
    "notify": "Введите «ключ | on/off | ЧЧ:ММ». Ключи eve, payday, contribution, daily, "
              "weekly, monthly, annual, goals, leftovers, overdue, unfinished, limits.",
    "range": "Введите «начальная дата | конечная дата».",
    "chartperiod": "Введите «начальная дата | конечная дата».",
    "export": "Введите «начальная дата | конечная дата».",
    "dateforecast": "Введите дату окончания прогноза.",
    "filter": "Введите «счёт | тип | с | по | минимум | максимум», пропуск обозначьте «-».",
}


async def begin_form(event,state,conn,kind,ref=""):
    await state.set_state(Form.input)
    await state.update_data(kind=kind,ref=ref,token=secrets.token_hex(8),payload=None)
    accounts = await balances(conn)
    codes = ""
    if accounts and kind in {"income","expense","topup","withdraw","transfer","leftover",
                              "interest","reconcile","goal","custom","archive","rename","filter"}:
        codes = "\n\n"+"\n".join(f"<code>{k}</code> · {escape(v['name'])}"
                                   for k,v in accounts.items() if not v["archived"])[:2300]
    await respond(event,FORMS[kind]+(f"\nВыбран <code>{escape(ref)}</code>" if ref else "")
                  +codes,kb(("Отмена","cancel")))


async def screen(event,state,db,action,*,record=True):
    if record:
        data=await state.get_data()
        trail=data.get("trail",[])
        current=data.get("screen")
        if action=="home":
            trail=[]
        elif current and current!=action:
            trail=[*trail[-9:],current]
        await state.update_data(screen=action,trail=trail)
    visual=not action.startswith("text:")
    if not visual:
        action=action[5:]
    today = now().date()
    end = today.isoformat()
    async with db.write() as conn:
        start = await setting(conn,"start")
        if action=="help":
            text = "<b>MyFinanceBot</b>\n"+"\n".join(f"/{k} · {v[1]}" for k,v in COMMANDS.items())
            return await respond(event,text,kb())
        if not start:
            if action=="f:init":
                return await begin_form(event,state,conn,"init")
            return await respond(event,"<b>MyFinanceBot</b>\nНастройте учёт и подтвердите финансовый план.",
                                 kb(("Начать настройку","f:init"),home=False))
        if action.startswith("f:"):
            _,kind,*ref = action.split(":",2)
            if kind not in FORMS or kind=="init":
                raise ValueError("Действие недоступно.")
            return await begin_form(event,state,conn,kind,ref[0] if ref else "")
        accounts = await balances(conn)
        capital = totals(accounts)
        if action=="home":
            next_pay, overdue = await upcoming(conn,today)
            plan = await plan_totals(conn,end)
            lines = ["<b>МОИ НАКОПЛЕНИЯ</b>","━━━━━━━━━━━━━━━━━━━━"]
            for key in CORE:
                a = accounts[key]
                lines.append(f"<b>{escape(a['name'])} · {escape(a['location'])}</b>\n"
                             f"<b>{money(a['balance'])}</b>\nПлан {signed(plan.get(key,0))} / мес.")
            lines.append(f"Основные накопления <b>{money(capital['core'])}</b>\n"
                         f"Общий капитал <b>{money(capital['capital'])}</b>")
            if next_pay:
                split = await allocations(conn,next_pay)
                lines.append(f"Следующая выплата {dmy(next_pay['due'])} · {PAY[next_pay['kind']]}\n"
                             f"{money(next_pay['amount'])} · в основные {signed(sum(split.get(k,0) for k in CORE))}")
            if overdue:
                lines.append(f"Ожидают подтверждения {len(overdue)} выплат · /calendar")
            tiles=[account_tile(k,accounts[k],f"План {signed(plan.get(k,0))} / мес.") for k in CORE]
            tiles.append(Tile("Основные накопления",money(capital["core"]),
                              f"Общий капитал {money(capital['capital'])}",GREEN))
            if next_pay:
                tiles.append(Tile(f"{PAY[next_pay['kind']]} · {dmy(next_pay['due'])}",money(next_pay["amount"]),
                    f"В основные накопления {signed(sum(split.get(k,0) for k in CORE))}",BLUE))
            if overdue:
                tiles.append(Tile("Выплаты ожидают подтверждения",str(len(overdue))))
            return await display(event,"\n\n".join(lines),home_keyboard(),Card("Мои накопления",tiles))
        if action.startswith("a:"):
            key = action[2:]
            a = accounts[key]
            plan = await plan_totals(conn,end)
            next_pay,_ = await upcoming(conn,today)
            split = await allocations(conn,next_pay) if next_pay else {}
            data = await analytics.report(conn,today.replace(day=1).isoformat(),end)
            stats = data["lines"].get(key,[0]*4)
            initial = await rows(conn,"SELECT amount FROM entries WHERE tx='opening' AND account=:a",a=key)
            goal = await goal_text(conn,key,today,a["balance"]) if a["kind"] in ("primary","saving") else ""
            goals=await rows(conn,"SELECT * FROM goals WHERE account=:k",k=key)
            tiles=[account_tile(key,a,f"Следующее пополнение {signed(split.get(key,0))}"),
                   Tile("Пополнения за месяц",money(stats[1]),f"План {money(plan.get(key,0))} / мес.",GREEN)]
            if goals:
                tiles.append(goal_tile(goals[0],a["balance"],key))
            card=Card(plain_name(a["name"]),tiles,a["location"]) if visual else None
            return await display(event,
                f"<b>{escape(a['name'])}</b>\n{escape(a['location'])}\n\n"
                f"Баланс <b>{money(a['balance'])}</b>\nПлан {money(plan.get(key,0))} / мес.\n"
                f"Следующее пополнение {signed(split.get(key,0))}\n"
                f"За месяц пополнено {money(stats[1])}, снято {money(-stats[2])}\n"
                f"Проценты {money(stats[3])}\n"
                f"Прирост {signed(a['balance']-(initial[0]['amount'] if initial else 0))}\n\n{goal}",
                kb(("➕ Пополнить","f:topup:"+key),("➖ Снять","f:withdraw:"+key),
                   ("Проценты","f:interest:"+key),("Прогноз","forecast"),
                   ("История","history:0:"+key),("Финансовая цель","f:goal:"+key),
                   ("Сверить баланс","f:reconcile:"+key),("График","f:chartperiod:"+key),
                   ("Подробности" if visual else "Карточка",("text:" if visual else "")+"a:"+key)),card)
        if action=="capital":
            month = await analytics.report(conn,today.replace(day=1).isoformat(),end)
            year = await analytics.report(conn,today.replace(month=1,day=1).isoformat(),end)
            opening = await rows(conn,"SELECT COALESCE(SUM(amount),0) n FROM entries WHERE tx='opening'")
            initial=opening[0]["n"]
            change=capital["capital"]-initial
            card=Card("Общий капитал",[
                Tile("Учтённые средства",money(capital["capital"]),f"С начала учёта {signed(change)}",GREEN if change>=0 else RED),
                Tile("Основные накопления",money(capital["core"]),f"Все накопления {money(capital['savings'])}"),
                Tile("Доступно для расходов",money(capital["budget"]),f"В резерве {money(capital['reserve'])}"),
            ]) if visual else None
            return await display(event,f"<b>ОБЩИЙ КАПИТАЛ · {money(capital['capital'])}</b>\n\n"
                f"Основные накопления {money(capital['core'])}\nВсе накопления {money(capital['savings'])}\n"
                f"Доступно для расходов {money(capital['budget'])}\nРезерв {money(capital['reserve'])}\n"
                f"Начальный капитал {money(initial)}\nПрирост {signed(capital['capital']-initial)}\n"
                f"За месяц {signed(month['change'])} · за год {signed(year['change'])}",kb(("График капитала","f:chartperiod:capital"),("Три накопления","chart:core"),("Распределение накоплений","summary:savings"),
                ("Подробности" if visual else "Карточка",("text:" if visual else "")+"capital")),card)
        if action=="other":
            return await respond(event,"<b>ОСТАЛЬНЫЕ ФИНАНСЫ</b>\n"+"\n".join(
                f"{escape(a['name'])} · {money(a['balance'])}" for a in accounts.values()
                if a["kind"]!="primary"),kb(
                    ("Расход","f:expense"),("Дополнительный доход","f:income"),("Перевод","f:transfer"),
                    ("Распределить остатки / перенести в бюджет","f:leftover"),
                    ("Финансовые цели","goals"),("Экспорт Excel","f:export"),
                    *((a["name"],"a:"+k) for k,a in accounts.items() if a["kind"]!="primary" and not a["archived"])))
        if action in ("settings","goals","forecast","reports"):
            options = {
                "settings":[("Финансовый план","plans"),("Новая версия плана","f:plan"),
                            ("Полуавтоматический режим","mode:semi"),("Ручной режим","mode:manual"),
                            ("Полностью автоматический","auto"),("Производственный календарь","f:calendar"),
                            ("Настройки уведомлений","notifications"),("Добавить счёт","f:account"),
                            ("Переименовать счёт","f:rename"),("Архивировать счёт","f:archive"),
                            ("Финансовые цели","goals"),("Резервная копия","backup")],
                "goals":[(a["name"],"a:"+k) for k,a in accounts.items() if a["kind"] in ("saving","primary") and not a["archived"]],
                "forecast":[(f"{n} мес.","forecast:"+str(n)) for n in (1,3,6,12,24,36)]+[("До даты","f:dateforecast")],
                "reports":[(label,"report:"+key) for key,label in PERIODS.items()]+[("Произвольный период","f:range")],
            }
            label = {"settings":"НАСТРОЙКИ","goals":"ФИНАНСОВЫЕ ЦЕЛИ","forecast":"ПРОГНОЗ","reports":"ОТЧЁТЫ"}[action]
            if action=="goals":
                goals=await rows(conn,"SELECT * FROM goals")
                tiles=[goal_tile(g,accounts[g["account"]]["balance"],g["account"]) for g in goals
                       if not accounts[g["account"]]["archived"]]
                if not tiles:
                    tiles=[Tile("Выберите счёт ниже","Нет активных целей")]
                return await display(event,"<b>Финансовые цели</b>\nВыберите счёт.",
                                     kb(*options[action]),Card("Финансовые цели",tiles[:8]))
            if action=="forecast":
                return await display(event,"<b>Прогноз накоплений</b>\nВыберите период.",kb(*options[action]),
                    Card("Прогноз накоплений",[Tile("Текущая точка",money(capital["core"]),"Выберите период ниже",GREEN)]))
            return await respond(event,f"<b>{label}</b>",kb(*options[action]))
        if action=="plans":
            plan = await plan_totals(conn,end)
            return await respond(event,"<b>ФИНАНСОВЫЙ ПЛАН</b>\nМесяц / год при текущем плане\n\n"
                +"\n".join(f"{escape(accounts[k]['name'])} · {money(v)} / {money(v*12)}" for k,v in plan.items())
                +f"\n\nВсего {money(sum(plan.values()))} / {money(sum(plan.values())*12)}",kb(("Новая версия","f:plan")))
        if action=="notifications":
            from app.tasks import NOTICES
            return await respond(event,"<b>УВЕДОМЛЕНИЯ</b>\n"+"\n".join(
                f"<code>{key}</code> · {'вкл.' if cfg[0] else 'выкл.'} · {cfg[1]}"
                for key,cfg in (NOTICES | await setting(conn,"notices",{})).items()),kb(("Изменить","f:notify")))
        if action=="payments":
            next_pay,overdue = await upcoming(conn,today)
            daily = await rows(conn,"""SELECT COALESCE(-SUM(e.amount),0) n FROM entries e
                JOIN transactions t ON t.id=e.tx LEFT JOIN transactions o ON o.id=t.reverses
                WHERE COALESCE(o.kind,t.kind)='expense' AND t.day BETWEEN :s AND :e""",
                s=(today-timedelta(days=29)).isoformat(),e=end)
            last = await rows(conn,"SELECT * FROM payments WHERE due<:d ORDER BY due DESC LIMIT 1",d=end)
            days = (date.fromisoformat(next_pay["due"])-today).days if next_pay else 0
            average = daily[0]["n"]//max(1,min(30,(today-date.fromisoformat(start)).days+1))
            details = f"<b>ВЫПЛАТЫ</b>\nДоступно {money(capital['budget'])}\n"
            if next_pay:
                split = await allocations(conn,next_pay)
                details += (f"{PAY[next_pay['kind']]} {dmy(next_pay['due'])} · {money(next_pay['amount'])} · дней {days}\n"
                            f"В основные {signed(sum(split.get(k,0) for k in CORE))}\n"
                            f"Дневной лимит {money(capital['budget']//max(days,1))}\n"
                            f"Прогноз остатка {money(capital['budget']-days*average)}\n")
            details += f"Средние расходы {money(average)} / день\n"
            if last:
                details += "Предыдущая выплата · "+status(last[0],end)+"\n"
            details += f"Просроченных выплат {len(overdue)}"
            if today.year not in await setting(conn,"calendar_years",[]):
                details += "\nПраздничные переносы могут отличаться. Календарь года не подтверждён."
            to_show = ([next_pay] if next_pay else []) + overdue[-12:]
            tiles=[Tile("Доступно для расходов",money(capital["budget"]),
                        f"Лимит в день {money(capital['budget']//max(days,1))}" if next_pay else "")]
            if next_pay:
                tiles.insert(0,Tile(f"{PAY[next_pay['kind']]} · {dmy(next_pay['due'])}",money(next_pay["amount"]),
                                    "Сегодня" if not days else f"Дней до выплаты: {days}",BLUE))
            if overdue:
                tiles.append(Tile("Ожидают подтверждения",str(len(overdue))))
            markup=kb(*((f"{dmy(p['due'])} · {PAY[p['kind']]}","p:"+p["id"]) for p in to_show),
                     ("Все ожидающие","missed:0"),("Текущий год","year:0"),("Следующий год","year:1"),
                     ("Подробности" if visual else "Карточка",("text:" if visual else "")+"payments"))
            return await display(event,details,markup,Card("Выплаты",tiles) if visual else None)
        if action.startswith(("year:","missed:")):
            key = int(action.split(":")[1])
            if action.startswith("year:"):
                year = today.year+key
                await schedule(conn,date(year,12,31),today)
                data = await rows(conn,"SELECT * FROM payments WHERE nominal LIKE :y ORDER BY due",y=f"{year}-%")
            else:
                data = await rows(conn,"SELECT * FROM payments WHERE status='pending' AND due<=:d ORDER BY due LIMIT 12 OFFSET :o",d=end,o=key*12)
            options = [(f"{dmy(p['due'])} · {PAY[p['kind']]} · {status(p,end)}","p:"+p["id"]) for p in data]
            if action.startswith("missed:"):
                if key:
                    options.append(("←","missed:"+str(key-1)))
                if len(data)==12:
                    options.append(("→","missed:"+str(key+1)))
            return await respond(event,"<b>КАЛЕНДАРЬ ВЫПЛАТ</b>",kb(*options))
        if action.startswith("p:"):
            item = await payment(conn,action[2:])
            reason = ""
            if item["manual"] and item["status"]!="opening":
                reason = " · дата изменена вручную"
            elif item["nominal"]!=item["due"]:
                rules = await rows(conn,"SELECT reason FROM calendar WHERE day>:d AND day<=:n AND working=0",d=item["due"],n=item["nominal"])
                reason = " · "+(", ".join(escape(r["reason"]) for r in rules) if rules else "перенос на рабочий день")
            text = payment_text(item,await allocations(conn,item),accounts)+"\n\n"+status(item,end)+reason
            markup = payment_keyboard(item,await setting(conn,"mode")) if item["status"]=="pending" else kb()
            markup.inline_keyboard.insert(-2,[
                InlineKeyboardButton(text="Все категории" if visual else "Карточка",
                                     callback_data=("text:" if visual else "")+action)])
            return await display(event,text,markup,
                payment_card(item,await allocations(conn,item),accounts,status(item,end)) if visual else None)
        if action.startswith("history:"):
            _,page,*account = action.split(":")
            page = int(page)
            filters = (await state.get_data()).get("filters",{})
            data = await analytics.history(conn,filters.get("start",start),filters.get("end",end))
            for field in ("account","kind"):
                value = account[0] if field=="account" and account else filters.get(field)
                if value:
                    data = [r for r in data if r[field]==value]
            data = [r for r in data if filters.get("min",0)<=abs(r["amount"])<=filters.get("max",10**14)]
            selected = list(reversed(data))[page*8:page*8+8]
            options = [("Фильтры","f:filter"),("Сбросить фильтры","resetfilters")]
            lines = ["<b>ИСТОРИЯ</b>"]
            for r in selected:
                lines.append(f"{dmy(r['day'])} · {LABELS[r['kind']]}\n{escape(r['name'])} · {signed(r['amount'])}"
                             +f"\n{money(r['after']-r['amount'])} → {money(r['after'])}"
                             +(f" · {escape(r['note'][:120])}" if r["note"] else ""))
                if r["kind"] not in ("opening","closure","reversal"):
                    option=("Сторнировать "+dmy(r["day"]),"reverse:"+r["id"])
                    if option not in options:
                        options.append(option)
            suffix = ":"+account[0] if account else ""
            if page:
                options.append(("←","history:"+str(page-1)+suffix))
            if (page+1)*8<len(data):
                options.append(("→","history:"+str(page+1)+suffix))
            return await respond(event,"\n\n".join(lines if selected else lines+["Нет операций"]),kb(*options))
        if action.startswith("report:"):
            s,e = period(action[7:],today,date.fromisoformat(start))
            return await show_report(event,conn,s.isoformat(),e.isoformat())
        if action.startswith("reporttext:"):
            _,s,e=action.split(":")
            return await show_report(event,conn,s,e,visual=False)
        if action.startswith("reportcard:"):
            _,s,e=action.split(":")
            return await show_report(event,conn,s,e)
        if action.startswith("forecast:"):
            return await show_forecast(event,conn,today,cycles=int(action[9:]))
        if action.startswith("forecastchart:"):
            value=action.split(":",1)[1]
            options={"end":date.fromisoformat(value)} if "-" in value else {"cycles":int(value)}
            return await show_forecast(event,conn,today,graph_only=True,**options)
        if action.startswith("chart:"):
            return await show_chart(event,conn,action[6:],start,end)
        if action=="summary:savings":
            sav=[a for a in accounts.values() if a["kind"] in ("primary","saving")]
            image=await asyncio.to_thread(analytics.summary_chart,"Распределение накоплений",
                ["Накопления"],{a["name"]:[a["balance"]] for a in sav},stack=True)
            return await document(event,image,"savings.png",photo=True)
        if action.startswith("flows:"):
            _,s,e=action.split(":")
            data=await analytics.monthly_flows(conn,s,e)
            image=await asyncio.to_thread(analytics.summary_chart,"Доходы и расходы",
                [r["month"] for r in data],{"Доходы":[r["income"] for r in data],"Расходы":[r["expenses"] for r in data]})
            return await document(event,image,"flows.png",photo=True)
        if action.startswith("planfact:"):
            _,s,e=action.split(":")
            data=await analytics.report(conn,s,e)
            image=await asyncio.to_thread(analytics.summary_chart,"План и факт накоплений",
                [accounts[k]["name"] for k in CORE],{"План":[data["plan"].get(k,0) for k in CORE],
                 "Пополнения":[data["lines"].get(k,[0,0])[1] for k in CORE]})
            return await document(event,image,"plan.png",photo=True)
        raise ValueError("Действие недоступно.")


def status(p,today):
    if p["status"]!="pending":
        return {"opening":"Получена и распределена до начала учёта",
                "distributed":"Распределена","cancelled":"Отменена"}[p["status"]]
    if p["due"]<today:
        return "Просрочена · ожидает подтверждения"
    if p["due"]==today:
        return "Ожидает подтверждения"
    return "Перенесена" if p["due"]!=p["nominal"] else "Запланирована"


async def show_report(event,conn,start,end,visual=True):
    if end<start:
        raise ValueError("Проверьте границы периода.")
    data = await analytics.report(conn,start,end)
    if end<data["first"]:
        return await respond(event,"За этот период учёт не вёлся.",kb())
    period_ref=start+":"+end
    title="Месячный отчёт" if start[8:]=="01" and start[:7]==end[:7] else "Финансовый отчёт"
    if start.endswith("-01-01") and end.endswith("-12-31") and start[:4]==end[:4]:
        title="Годовой отчёт"
    markup=kb(("Полный отчёт" if visual else "Карточка",("reporttext:" if visual else "reportcard:")+period_ref),
              ("План и факт по счетам","detail:"+period_ref),("Экспорт Excel","xlsx:"+period_ref),
              ("График доходов и расходов","flows:"+period_ref),("График план / факт","planfact:"+period_ref))
    return await display(event,report_text(data),markup,report_card(data,title) if visual else None)


async def show_chart(event,conn,key,start,end):
    accounts=await balances(conn)
    first=await setting(conn,"start")
    start=max(start,first)
    points=await analytics.actual_points(conn,start,end) if start<=end else []
    if key=="core":
        label="Основные накопления"
        series={accounts[k]["name"]:(k,) for k in CORE}
    else:
        label="Общий капитал" if key=="capital" else accounts[key]["name"]
        series={label:tuple(accounts) if key=="capital" else (key,)}
    colors=None if key=="core" else (ACCENTS.get(key,GREEN),)
    image=await asyncio.to_thread(analytics.chart,points,label,series,colors=colors)
    await document(event,image,"history.png",photo=True)


async def show_forecast(event,conn,today,graph_only=False,**options):
    points = await analytics.forecast(conn,today,**options)
    last,values = points[-1]
    last = options.get("end",last)
    accounts = await balances(conn)
    series = {plain_name(accounts[k]["name"]):(k,) for k in CORE}
    if graph_only:
        image=await asyncio.to_thread(analytics.chart,points,"Прогноз накоплений",series,True)
        return await document(event,image,"forecast.png",photo=True)
    primary=sum(values[k] for k in CORE)
    savings=sum(values[k] for k,a in accounts.items() if a["kind"] in ("primary","saving"))
    tiles=[account_tile(k,accounts[k],value=values[k]) for k in CORE]
    tiles.append(Tile("Основные накопления",money(primary),f"Все накопления {money(savings)}",GREEN))
    lines=[f"<b>Прогноз · {dmy(last)}</b>"]+[
        f"{escape(accounts[k]['name'])} · {money(values[k])}" for k in CORE]
    lines += [f"Основные накопления {money(primary)}",f"Все накопления {money(savings)}",
              "Без процентов и снятий."]
    graph_ref=str(options.get("end") or options.get("cycles"))
    return await display(event,"\n".join(lines),kb(("График прогноза","forecastchart:"+graph_ref),
        ("Другой период","forecast")),Card("Прогноз накоплений",tiles,f"До {dmy(last)} · без процентов и снятий"))


async def prepare(conn,form,value,today):
    kind,ref = form["kind"],form["ref"]
    parts = [p.strip() for p in value.split("|")]
    day = today.isoformat()
    accounts = await balances(conn)
    def dated(raw):
        result = day if raw.lower()=="сегодня" else parse_day(raw)
        if result>day:
            raise ValueError("Дата операции не может быть в будущем.")
        return result

    if kind in ("init","plan","calendar"):
        return {"data":parse_json(value)}
    if kind in ("range","export","chartperiod"):
        start,end = map(dated,parts)
        if end<start:
            raise ValueError("Проверьте границы периода.")
        return {"start":start,"end":end}
    if kind=="dateforecast":
        end = parse_day(value)
        if not day<=end<=month_add(today,120).isoformat():
            raise ValueError("Выберите дату в пределах 10 лет.")
        return {"end":end}
    if kind=="move":
        return {"day":parse_day(value)}
    if kind=="custom":
        actual,split = parts
        items = split_amounts(split)
        if sum(items.values())!=parse_money(actual):
            raise ValueError("Сумма распределения должна совпадать с фактической суммой.")
        return {"entries":items,"day":day}
    if kind=="goal":
        key,name,target,desired = ([ref]+parts if ref and len(parts)==3 else parts)
        if accounts[key]["kind"] not in ("primary","saving") or not name:
            raise ValueError("Выберите накопительный счёт и укажите название цели.")
        return dict(account=key,name=name[:100],target=parse_money(target),
                    desired=None if desired=="-" else parse_day(desired))
    if kind=="filter":
        key,label,start,end,low,high = parts
        if key!="-" and key not in accounts or label!="-" and label not in LABELS:
            raise ValueError("Неизвестный счёт или тип.")
        return {"filters": {k:v for k,v in (
            ("account",key),("kind",label),("start",dated(start) if start!="-" else "-"),
            ("end",dated(end) if end!="-" else "-"),("min",parse_money(low) if low!="-" else "-"),
            ("max",parse_money(high) if high!="-" else "-")) if v!="-"}}
    if kind=="account":
        key,name,location,category = parts
        if (not re.fullmatch(r"[a-z][a-z0-9_]{0,19}",key) or key in accounts or not name
            or category not in ("saving","expense","free")):
            raise ValueError("Проверьте код, название и вид нового счёта.")
        return dict(key=key,name=name[:80],location=location[:80],category=category)
    if kind=="rename":
        key,name = parts
        if key not in accounts or not name:
            raise ValueError("Проверьте код и название.")
        return dict(key=key,name=name[:80])
    if kind=="archive":
        if value not in accounts or value in (*CORE,"reserve") or accounts[value]["balance"]:
            raise ValueError("Архивация недоступна для этого счёта.")
        return {"key":value}
    if kind=="notify":
        from app.tasks import NOTICES
        key,enabled,clock = parts
        if key not in NOTICES or enabled not in ("on","off") or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d",clock):
            raise ValueError("Проверьте ключ, состояние и время.")
        return {"key":key,"options":[enabled=="on",clock]}
    txkind = kind
    if kind=="expense" and len(parts)==1:
        total,key,note = quick_expense(value)
        if key is None:
            return {"choose":total,"day":day,"note":note}
        entries = {key:-total}
    elif kind in ("expense","interest"):
        key,raw,when,note = ([ref]+parts if ref and len(parts)==3 else parts)
        day = dated(when)
        entries = {key:parse_money(raw)*(1 if kind=="interest" else -1)}
    elif kind=="income":
        txkind,raw,when,note = parts
        if txkind not in ("income","bonus","gift","interest"):
            raise ValueError("Выберите тип дохода.")
        entries,day = split_amounts(raw),dated(when)
    elif kind=="leftover":
        raw,when,note = parts
        entries,day = split_amounts(raw),dated(when)
        if "reserve" in entries:
            raise ValueError("Выберите назначение вне резерва.")
        entries["reserve"] = -sum(entries.values())
    elif kind=="reconcile":
        key,raw,note,txkind = ([ref]+parts if ref and len(parts)==3 else parts)
        bank = amount(int(raw.replace(" ","")),zero=True)
        delta = bank-accounts[key]["balance"]
        entries = {key:delta}
        if txkind.startswith("transfer:"):
            target=txkind.split(":",1)[1]
            if target==key:
                raise ValueError("Выберите другой счёт.")
            entries[target]=-delta
            txkind="transfer"
        if txkind not in ("correction","interest","income","expense","transfer") or not note or not delta:
            raise ValueError("Укажите причину, подходящий тип и отличающийся баланс.")
    else:
        if ref and len(parts)==4:
            parts.insert(1 if kind=="topup" else 0,ref)
        source,target,raw,when,note = parts
        total,day = parse_money(raw),dated(when)
        if source==target:
            raise ValueError("Выберите разные счета.")
        if kind=="topup" and accounts[target]["kind"] not in ("primary","saving"):
            raise ValueError("Выберите счёт накоплений.")
        if kind=="withdraw" and accounts[source]["kind"] not in ("primary","saving"):
            raise ValueError("Выберите счёт накоплений.")
        if kind=="topup" and source in ("income","bonus","gift","interest"):
            entries,txkind = {target:total},source
        elif kind=="withdraw" and target=="expense":
            entries,txkind = {source:-total},"expense"
        else:
            entries = {source:-total,target:total}
    return dict(entries=entries,day=day,txkind=txkind,note=note[:500])


async def approval(event,state,form,payload,accounts):
    await state.set_state(Form.approval)
    await state.update_data(payload=payload)
    lines = ["<b>ПРОВЕРЬТЕ ДАННЫЕ</b>"]
    for key,value in payload.get("entries",{}).items():
        account = accounts[key]
        if account["archived"]:
            raise ValueError("Счёт архивирован.")
        balance = account["balance"]
        lines.append(f"{escape(account['name'])} · {signed(value)}\n{money(balance)} → {money(balance+value)}")
    if "day" in payload:
        lines.append(dmy(payload["day"]))
    if form["kind"]=="plan":
        lines.append("Версия плана с "+dmy(payload["data"]["effective"]))
        lines.extend(f"{PAY[k]} · {money(amount(v['amount']))}" for k,v in payload["data"]["plan"].items())
    if form["kind"] in ("void","reverse"):
        lines.append("Подтвердите отмену выплаты." if form["kind"]=="void" else "Подтвердите сторнирование операции.")
    if "note" in payload:
        lines.append(escape(payload["note"]))
    if form["kind"]=="init":
        data=payload["data"]
        lines.append("Начало учёта "+dmy(data["start"]))
        lines.extend(f"{key} · {money(amount(value,zero=True))}" for key,value in data["balances"].items())
        lines.extend(f"{PAY[key]} · {money(amount(value['amount']))}" for key,value in data["plan"].items())
    if form["kind"]=="manual":
        lines.append("Все категории подтверждены. Распределение будет записано одной операцией.")
    await respond(event,"\n\n".join(lines),kb(("Подтвердить","ok:"+form["token"]),
                                              ("Изменить","edit:"+form["token"]),("Отмена","cancel")))


async def refresh_snapshots(conn,day):
    closed=await rows(conn,"SELECT month FROM closures WHERE month>=:m ORDER BY month LIMIT 1",m=day[:7])
    if closed:
        await analytics.close_month(conn,date.fromisoformat(closed[0]["month"]+"-01"))
    if await rows(conn,"SELECT period FROM snapshots WHERE period=:y",y=day[:4]):
        await analytics.snapshot(conn,day[:4],await analytics.report(conn,day[:4]+"-01-01",day[:4]+"-12-31"))


async def apply(conn,form,today):
    kind,ref,token = (form[k] for k in ("kind","ref","token"))
    p = form["payload"]
    day = today.isoformat()
    if kind=="init":
        if parse_day(p["data"]["start"])>day:
            raise ValueError("Дата начала учёта ещё не наступила.")
        await initialize(conn,p["data"])
    elif kind=="plan":
        effective=p["data"]["effective"]
        if effective<day:
            raise ValueError("Выберите сегодняшнюю или будущую дату.")
        await save_plan(conn,effective,p["data"]["plan"])
        await schedule(conn,month_add(today,2),today)
    elif kind=="calendar":
        for item in p["data"]["days"]:
            if type(item["working"]) is not bool or not item["reason"].strip():
                raise ValueError("Проверьте рабочий статус и причину.")
            await execute(conn,"INSERT OR REPLACE INTO calendar VALUES (:d,:w,:r)",
                          d=parse_day(item["day"]),w=int(item["working"]),r=item["reason"][:100])
        year = p["data"].get("verified_year")
        if year is not None:
            if type(year) is not int or not 2000<=year<=2100:
                raise ValueError("Проверьте год календаря.")
            await set_setting(conn,"calendar_years",sorted(set(await setting(conn,"calendar_years",[]))|{year}))
        await schedule(conn,month_add(today,14),today)
    elif kind=="goal":
        await execute(conn,"INSERT OR REPLACE INTO goals VALUES (:account,:name,:target,:desired,:v)",**p,v=token)
    elif kind=="notify":
        options = await setting(conn,"notices",{})
        options[p["key"]] = p["options"]
        await set_setting(conn,"notices",options)
    elif kind=="account":
        await execute(conn,"INSERT INTO accounts(id,name,location,kind) VALUES (:key,:name,:location,:category)",**p)
    elif kind=="rename":
        await execute(conn,"UPDATE accounts SET name=:name WHERE id=:key",**p)
    elif kind=="archive":
        plans = await rows(conn,"""SELECT 1 FROM plan_items WHERE account=:key AND
            (effective>=:d OR effective=(SELECT MAX(effective) FROM plans WHERE effective<=:d))
            UNION SELECT 1 FROM plan_items pi JOIN payments p ON p.effective=pi.effective AND p.kind=pi.kind
            WHERE pi.account=:key AND p.status='pending' LIMIT 1""",key=p["key"],d=day)
        if plans or (await balances(conn))[p["key"]]["balance"]:
            raise ValueError("Счёт используется в плане или имеет ненулевой баланс.")
        await execute(conn,"UPDATE accounts SET archived=1 WHERE id=:key",**p)
    elif kind=="reverse":
        found=await rows(conn,"SELECT day FROM transactions WHERE id=:id",id=ref)
        if await reverse(conn,ref,"rev:"+token):
            await refresh_snapshots(conn,found[0]["day"])
    elif kind in ("move","void","custom","manual"):
        key,attempt = ref.rsplit(":",1)
        item = await payment(conn,key)
        if item["status"]!="pending" or item["attempt"]!=int(attempt):
            raise ValueError("Действие по этой выплате устарело.")
        if kind=="move":
            if p["day"]<await setting(conn,"start"):
                raise ValueError("Дата предшествует началу учёта.")
            await execute(conn,"UPDATE payments SET due=:d,manual=1,reminder=NULL,attempt=attempt+1 WHERE id=:id",d=p["day"],id=key)
        elif kind=="void":
            await execute(conn,"UPDATE payments SET status='cancelled' WHERE id=:id",id=key)
        else:
            before=await balances(conn)
            await confirm(conn,key,day,p["entries"],int(attempt))
            if not (await setting(conn,"notices",{})).get("contribution",[True])[0]:
                return "✅ Выплата распределена."
            return paid_view(day,PAY[item["kind"]],before,await balances(conn),sum(p["entries"].values()))
    else:
        before = await balances(conn)
        txkind = p["txkind"]
        tx="op:"+token
        if not await rows(conn,"SELECT 1 FROM transactions WHERE id=:id",id=tx):
            await closed_budget_adjustments(conn,tx,p["day"],p["entries"],before=True)
        if post_result := await post(conn,tx,txkind,p["day"],p["entries"],p["note"]):
            await closed_budget_adjustments(conn,tx,p["day"],p["entries"],before=False)
            await refresh_snapshots(conn,p["day"])
        after = await balances(conn)
        if post_result and (await setting(conn,"notices",{})).get("contribution",[True])[0]:
            summary = contribution(p["day"],LABELS[txkind],before,after,tuple(p["entries"]),
                                   max(sum(v for v in p["entries"].values() if v>0),
                                       -sum(v for v in p["entries"].values() if v<0)))
            if txkind=="expense":
                month_start=today.replace(day=1).isoformat()
                data=await analytics.report(conn,month_start,day)
                key=next(iter(p["entries"]))
                cap=data["plan"].get(key,0)
                expenses=await rows(conn,"""SELECT COALESCE(-SUM(e.amount),0) n FROM entries e
                    JOIN transactions t ON t.id=e.tx LEFT JOIN transactions o ON o.id=t.reverses
                    WHERE COALESCE(o.kind,t.kind)='expense' AND e.account=:k AND t.day>=:s AND t.day<=:d""",
                    k=key,s=month_start,d=day)
                summary+=f"\n\nБюджет использован {money(expenses[0]['n'])} / {money(cap)}\n"
                summary+=f"Доступно до выплаты {money(totals(after)['budget'])}"
            return summary
    return "✅ Изменения сохранены."


def friendly(error):
    if isinstance(error,ValueError):
        message = str(error)
        if message and any("А"<=c<="я" for c in message):
            return escape(message[:350])
    return "Проверьте формат и значения. Изменения не сохранены."


@router.message(Command(*COMMANDS))
async def command_handler(message,state:FSMContext,db):
    name = message.text.split()[0].split("@")[0][1:].lower()
    action=COMMANDS[name][0]
    await state.set_state(None)
    if action=="cancel":
        await state.clear()
        return await message.answer("Действие отменено.",reply_markup=REPLY)
    await screen(message,state,db,action)


@router.message(F.text.in_(REPLY_ACTIONS))
async def menu_handler(message,state:FSMContext,db):
    await state.set_state(None)
    await screen(message,state,db,REPLY_ACTIONS[message.text])


@router.message(StateFilter(Form.input),F.text)
async def input_handler(message,state:FSMContext,db):
    form = await state.get_data()
    try:
        async with db.write() as conn:
            today=now().date()
            p=await prepare(conn,form,message.text.strip(),today)
            kind=form["kind"]
            if kind=="range":
                await show_report(message,conn,p["start"],p["end"])
            elif kind=="chartperiod":
                await show_chart(message,conn,form["ref"],p["start"],p["end"])
            elif kind=="export":
                await document(message,await analytics.export(conn,p["start"],p["end"]),"MyFinanceBot.xlsx")
            elif kind=="dateforecast":
                await show_forecast(message,conn,today,end=date.fromisoformat(p["end"]))
            elif kind=="filter":
                await state.update_data(filters=p["filters"])
            elif "choose" in p:
                accounts=await balances(conn)
                await state.update_data(payload=p)
                return await respond(message,"Выберите категорию расхода.",kb(*(
                    (a["name"],"choose:"+form["token"]+":"+k) for k,a in accounts.items()
                    if a["kind"] in ("expense","saving","free") and not a["archived"]),("Отмена","cancel")))
            else:
                return await approval(message,state,form,p,await balances(conn))
        await state.set_state(None)
        if kind=="filter":
            return await screen(message,state,db,"history:0")
    except (ValueError,KeyError,TypeError,OverflowError) as err:
        await message.answer(friendly(err),reply_markup=kb(("Отмена","cancel")))
        await state.set_state(Form.input)


@router.message(F.text)
async def quick_handler(message,state:FSMContext,db):
    try:
        quick_expense(message.text)
    except ValueError:
        return await message.answer("Выберите действие в меню или откройте /help.")
    async with db.write() as conn:
        if not await setting(conn,"start"):
            return await message.answer("Сначала завершите настройку через /start.")
        await state.set_state(Form.input)
        await state.update_data(kind="expense",ref="",token=secrets.token_hex(8))
    return await input_handler(message,state,db)


@router.callback_query(F.data)
async def callback_handler(event:CallbackQuery,state:FSMContext,db):
    await event.answer()
    action=event.data
    today=now().date()
    day=today.isoformat()
    try:
        if action in ("cancel","home","back","resetfilters"):
            if action=="back":
                data=await state.get_data()
                trail=data.get("trail",[])
                previous=trail[-1] if trail else "home"
                await state.set_state(None)
                await state.update_data(screen=previous,trail=trail[:-1])
                return await screen(event,state,db,previous,record=False)
            if action in ("cancel","resetfilters"):
                await state.clear()
            else:
                await state.set_state(None)
            return await screen(event,state,db,"history:0" if action=="resetfilters" else "home")
        special=("ok:","edit:","choose:","auto","mode:","pay:","manual:","step:",
                 "custom:","move:","later:","laterat:","void:","reverse:","detail:","xlsx:","backup")
        if not action.startswith(special):
            return await screen(event,state,db,action)
        form=await state.get_data()
        async with db.write() as conn:
            if not await setting(conn,"start") and not (action.startswith(("ok:","edit:")) and form.get("kind")=="init"):
                raise ValueError("Сначала завершите настройку.")
            if action.startswith(("ok:","edit:","choose:","step:")):
                verb,token,*args=action.split(":")
                if token!=form.get("token"):
                    raise ValueError("Действие устарело. Откройте раздел заново.")
                if verb=="ok":
                    if await state.get_state()!=Form.approval.state:
                        raise ValueError("Нет операции для подтверждения.")
                    result=await apply(conn,form,today)
                elif verb=="edit":
                    if form["kind"] not in FORMS:
                        raise ValueError("Откройте действие заново.")
                    return await begin_form(event,state,conn,form["kind"],form["ref"])
                elif verb=="choose":
                    p=form["payload"]
                    key=args[0]
                    p=dict(entries={key:-p["choose"]},day=p["day"],note=p["note"],txkind="expense")
                    return await approval(event,state,form,p,await balances(conn))
                else:
                    index=int(args[0])
                    if index!=form["index"]:
                        raise ValueError("Подтверждение устарело.")
                    split=form["split"]
                    index+=1
                    if index==len(split):
                        return await approval(event,state,form,dict(entries=split,day=day),await balances(conn))
                    await state.update_data(index=index)
                    return await allocation_step(event,conn,form["token"],split,index)
            elif action=="auto":
                await state.update_data(auto_consent=True)
                return await respond(event,"Бот не может проверить банковские поступления. "
                    "Автоматический режим запишет выплаты по расписанию без вашего подтверждения.",
                    kb(("Согласен, включить","mode:automatic"),("Отмена","cancel")))
            elif action.startswith("mode:"):
                mode=action[5:]
                if mode not in ("semi","manual","automatic"):
                    raise ValueError("Неизвестный режим.")
                if mode=="automatic":
                    if not form.get("auto_consent"):
                        raise ValueError("Откройте предупреждение в настройках.")
                    await state.update_data(auto_consent=False)
                    await set_setting(conn,"automatic_since",now().isoformat())
                await set_setting(conn,"mode",mode)
                result="Режим выплат сохранён."
            elif action.startswith("laterat:"):
                ref,remind=action[8:].rsplit(":",1)
                key,attempt=ref.rsplit(":",1)
                item=await payment(conn,key)
                if item["status"]!="pending" or item["attempt"]!=int(attempt) or remind<=day:
                    raise ValueError("Напоминание устарело.")
                await execute(conn,"UPDATE payments SET reminder=:d WHERE id=:id",d=parse_day(remind)+"T15:00",id=key)
                result="Напоминание сохранено."
            elif action.startswith(("pay:","manual:","custom:","move:","later:","void:")):
                verb,ref=action.split(":",1)
                key,attempt=ref.rsplit(":",1)
                item=await payment(conn,key)
                if item["status"]!="pending" or item["attempt"]!=int(attempt):
                    raise ValueError("Выплата уже обработана или кнопка устарела.")
                if verb in ("custom","move"):
                    return await begin_form(event,state,conn,verb,ref)
                if verb=="later":
                    tomorrow=today+timedelta(days=1)
                    return await respond(event,"Когда напомнить о выплате?",kb(
                        ("Завтра в 15:00",f"laterat:{ref}:{tomorrow.isoformat()}"),("Отмена","cancel")))
                if verb=="void":
                    form=dict(kind=verb,ref=ref,token=secrets.token_hex(8))
                    await state.update_data(**form)
                    return await approval(event,state,form,{},await balances(conn))
                if verb=="manual" or await setting(conn,"mode")=="manual":
                    split=await allocations(conn,item)
                    form=dict(kind="manual",ref=ref,token=secrets.token_hex(8),split=split,index=0)
                    await state.set_state(Form.input)
                    await state.update_data(**form)
                    return await allocation_step(event,conn,form["token"],split,0)
                before=await balances(conn)
                await confirm(conn,key,day,expected=int(attempt))
                result = paid_view(day,PAY[item["kind"]],before,await balances(conn),item["amount"])
                if not (await setting(conn,"notices",{})).get("contribution",[True])[0]:
                    result="✅ Выплата распределена."
            elif action.startswith("reverse:"):
                form=dict(kind="reverse",ref=action[8:],token=secrets.token_hex(8))
                await state.update_data(**form)
                return await approval(event,state,form,{},await balances(conn))
            elif action.startswith(("detail:","xlsx:")):
                verb,start,end=action.split(":")
                if verb=="xlsx":
                    return await document(event,await analytics.export(conn,start,end),"MyFinanceBot.xlsx")
                data=await analytics.report(conn,start,end)
                lines=[]
                for key,a in data["accounts"].items():
                    stats=data["lines"].get(key,[0]*4)
                    lines.append(f"{escape(a['name'])} · план {money(data['plan'].get(key,0))}\n"
                                 f"Пополнения {money(stats[1])} · снятия {money(-stats[2])}"
                                 f" · расходы {money(data['expenses_by_account'].get(key,0))}")
                return await respond(event,"<b>ПЛАН И ФАКТ</b>\n\n"+"\n\n".join(lines)[:3600],kb())
            else:
                from app.backup import backup
                await asyncio.to_thread(backup,db.engine.url.database)
                result="Резервная копия создана и проверена."
        await state.set_state(None)
        if isinstance(result,tuple):
            return await display(event,result[0],kb(),result[1])
        await respond(event,result,kb())
    except (ValueError,KeyError,TypeError,OverflowError) as err:
        await respond(event,friendly(err),kb())


async def allocation_step(event,conn,token,split,index):
    key,value=list(split.items())[index]
    name=(await balances(conn))[key]["name"]
    await respond(event,f"Распределение {index+1} из {len(split)}\n{escape(name)} · +{money(value)}",
                  kb(("Подтвердить категорию",f"step:{token}:{index}"),("Отмена","cancel")))











