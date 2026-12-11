from html import escape

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton, ReplyKeyboardMarkup

from app.finance import CORE, PAY

MENU = [
    ("🏠 Квартира","🚗 Машина"), ("✈️ Путешествия","💰 Общий капитал"),
    ("➕ Пополнить","➖ Снять"), ("📊 Отчёты","📈 Прогноз"),
    ("💸 Выплаты","📜 История"), ("📂 Остальные финансы","⚙️ Настройки"),
]
REPLY = ReplyKeyboardMarkup(keyboard=[[KeyboardButton(text=t) for t in row] for row in MENU],
                            resize_keyboard=True)


def kb(*pairs, home=True):
    options = list(pairs)
    if home:
        options.extend([("⬅️ Назад","back"),("🏠 Главное меню","home")])
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=label,callback_data=key)] for label,key in options])


def money(n):
    return f"{n:,}".replace(",", " ")+" сум"


def signed(n):
    return ("+" if n > 0 else "")+money(n)


def dmy(day):
    return ".".join(str(day).split("-")[::-1])


def payment_text(item, split, accounts):
    text = f"<b>{PAY[item['kind']].upper()}</b> · {dmy(item['due'])}\n{money(item['amount'])}"
    return text+"\n\n"+"\n".join(f"{escape(accounts[k]['name'])} · +{money(v)}"
                                    for k,v in split.items())


def payment_keyboard(item, mode):
    ref = f"{item['id']}:{item['attempt']}"
    return kb(("✅ Получил и распределил","manual:"+ref if mode=="manual" else "pay:"+ref),
              ("✏️ Изменить сумму","custom:"+ref),("⏳ Ещё не получил","later:"+ref),
              ("📅 Перенести дату","move:"+ref),("Отменить выплату","void:"+ref))


def contribution(day, label, before, after, keys, value):
    lines = [f"<b>{escape(label)}</b> · {dmy(day)}", money(value)]
    for key in keys:
        old, new = before[key]["balance"], after[key]["balance"]
        lines.append(f"{escape(after[key]['name'])}\n{money(old)} → {money(new)} · {signed(new-old)}")
    old_core = sum(before[k]["balance"] for k in CORE)
    core = sum(after[k]["balance"] for k in CORE)
    capital = sum(a["balance"] for a in after.values())
    savings = sum(a["balance"] for a in after.values() if a["kind"] in ("primary","saving"))
    return "\n\n".join(lines+[f"Основные накопления <b>{money(core)}</b> · {signed(core-old_core)}",
                             f"Все накопления {money(savings)}\nОбщий капитал <b>{money(capital)}</b>"])


def report_text(data):
    lines = [f"<b>ФИНАНСОВЫЙ ОТЧЁТ</b> · {dmy(max(data['start'],data['first']))} — {dmy(data['end'])}",
             f"Плановый доход {money(sum(data['plan'].values()))}\n"
             f"Получено {money(data['received'])}\nНовые доходы {money(data['income'])}\n"
             f"Расходы {money(data['expenses'])} · проценты {money(data['interest'])}"]
    for k in CORE:
        opening, added, removed, _ = data["lines"].get(k,[0]*4)
        account = data["accounts"][k]
        end = account["balance"]
        lines.append(f"<b>{escape(account['name'])}</b>\n"
                     f"{money(end-added-removed)} → {money(end)}\n"
                     f"Пополнения {signed(added)} · снятия {money(-removed)}"
                     + (f" · начальный баланс {money(opening)}" if opening else ""))
    lines.append(f"Основные накопления <b>{money(data['capital']['core'])}</b>\n"
                 f"Капитал {money(data['beginning'])} → {money(data['capital']['capital'])}"
                 f" · {signed(data['change'])}")
    if data["start"] <= data["first"] <= data["end"]:
        lines.append(f"Учёт начат {dmy(data['first'])}. История предыдущих операций неполная."
                     + (f" Выплаты до начала учёта ({money(data['known'])}) включены "
                        "в начальные балансы." if data["known"] else ""))
    if data.get("goals"):
        lines.append("Финансовые цели\n"+"\n".join(
            f"{escape(g['name'])} · {min(100,data['accounts'][g['account']]['balance']*100//g['target'])}%"
            for g in data["goals"])[:700])
    if data.get("leftovers"):
        lines.append("Остатки в резерве\n"+"\n".join(
            f"{escape(data['accounts'][k]['name'])} · {money(v)}"
            for k,v in data["leftovers"].items()))
    return "\n\n".join(lines)

