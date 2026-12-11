import calendar
import json
from datetime import date, timedelta

from app.database import execute, rows

MAX = 10**14
CORE = ("apartment", "car", "travel")
ACCOUNTS = {
    "apartment": ("🏠 Квартира", "Kapital", "primary"),
    "car": ("🚗 Машина", "Uzum Бибика", "primary"),
    "travel": ("✈️ Путешествия", "Uzum вклад", "primary"),
    "saving": ("👕 Накопления / одежда / техника", "Uzum карта", "saving"),
    "food": ("🍽 Еда / дорога", "", "expense"),
    "dates": ("❤️ Отношения / свидания", "", "expense"),
    "life": ("🛒 На жизнь", "", "expense"),
    "free": ("💵 Прочие свободные деньги", "", "free"),
    "reserve": ("📦 Нераспределённые средства", "", "reserve"),
}
PAY = {"salary": "Зарплата", "advance": "Аванс"}
INCOME = ("salary", "advance", "income", "bonus", "gift", "interest")
LABELS = PAY | dict(
    opening="Начальный баланс", income="Дополнительный доход", bonus="Премия",
    gift="Подарок", interest="Проценты", expense="Расход", transfer="Перевод",
    topup="Пополнение", withdraw="Снятие", correction="Корректировка",
    leftover="Распределение остатков", closure="Закрытие месяца", reversal="Сторнирование",
)


def amount(value, *, zero=False):
    if type(value) is not int or not (int(not zero) <= value <= MAX):
        raise ValueError("Введите допустимую целую сумму в сумах.")
    return value


def iso(value):
    return date.fromisoformat(value).isoformat()


def month_add(day, count):
    year, month = divmod(day.year * 12 + day.month - 1 + count, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


async def setting(conn, key, default=None):
    result = await rows(conn, "SELECT value FROM settings WHERE key=:key", key=key)
    return json.loads(result[0]["value"]) if result else default


async def set_setting(conn, key, value):
    await execute(conn, "INSERT OR REPLACE INTO settings VALUES (:key,:value)",
                  key=key, value=json.dumps(value, ensure_ascii=False))


async def balances(conn, end="9999-12-31"):
    result = await rows(conn, """SELECT a.*, COALESCE(SUM(CASE WHEN t.day<=:end
        THEN e.amount ELSE 0 END),0) balance FROM accounts a
        LEFT JOIN entries e ON e.account=a.id LEFT JOIN transactions t ON t.id=e.tx
        GROUP BY a.id ORDER BY a.rowid""", end=end)
    return {r["id"]: dict(r) for r in result}


def totals(accounts):
    return {key: sum(a["balance"] for a in accounts.values() if a["kind"] in kinds)
            for key, kinds in {
                "core": {"primary"}, "savings": {"primary", "saving"},
                "budget": {"expense", "free"}, "reserve": {"reserve"},
                "capital": {"primary", "saving", "expense", "free", "reserve"},
            }.items()}


async def post(conn, tx, kind, day, entries, note="", reverses=None):
    if await rows(conn, "SELECT id FROM transactions WHERE id=:id", id=tx):
        return False
    start = await setting(conn, "start")
    if not start or iso(day) < start or kind not in LABELS:
        raise ValueError("Дата операции предшествует началу учёта.")
    entries = {key: value for key, value in entries.items() if value != 0}
    net = sum(entries.values())
    if (kind in ("transfer", "topup", "withdraw", "leftover", "closure") and net != 0
        or kind in (*INCOME, "opening") and (net <= 0 or any(v < 0 for v in entries.values()))
        or kind == "expense" and (net >= 0 or any(v > 0 for v in entries.values()))):
        raise ValueError("Проводки не соответствуют типу операции.")
    if not entries:
        raise ValueError("Нет изменений баланса.")
    accounts = await balances(conn)
    for key, value in entries.items():
        amount(abs(value))
        if key not in accounts or (accounts[key]["archived"] and kind != "reversal"):
            raise ValueError("Счёт недоступен.")
        if value < 0:
            series = await rows(conn, """SELECT t.day, SUM(e.amount) delta FROM entries e
                JOIN transactions t ON t.id=e.tx WHERE e.account=:key GROUP BY t.day
                ORDER BY t.day""", key=key)
            running = 0
            applied = False
            for row in series:
                if row["day"] >= day and not applied:
                    if row["day"] > day and running + value < 0:
                        raise ValueError("Недостаточно средств на дату операции.")
                    running += value
                    applied = True
                running += row["delta"]
                if applied and running < 0:
                    raise ValueError("Недостаточно средств с учётом последующих операций.")
            if not applied and running + value < 0:
                raise ValueError("Недостаточно средств.")
    await execute(conn, """INSERT INTO transactions(id,kind,day,note,reverses)
        VALUES (:id,:kind,:day,:note,:reverses)""", id=tx, kind=kind, day=day,
        note=note[:500], reverses=reverses)
    for key, value in entries.items():
        await execute(conn, "INSERT INTO entries VALUES (:tx,:key,:value)",
                      tx=tx, key=key, value=value)
    return True


async def save_plan(conn, effective, plan):
    effective = iso(effective)
    if set(plan) != set(PAY):
        raise ValueError("Укажите зарплату и аванс.")
    accounts = await balances(conn)
    for payment in plan.values():
        amount(payment["amount"])
        items = payment["items"]
        if (type(payment["day"]) is not int or not 1 <= payment["day"] <= 31
            or any(k not in accounts or accounts[k]["archived"] for k in items)
            or sum(amount(v) for v in items.values()) != payment["amount"]):
            raise ValueError("Проверьте дату и сумму распределения.")
    if await rows(conn, "SELECT 1 FROM plans WHERE effective=:d", d=effective):
        raise ValueError("План с этой датой уже существует.")
    await execute(conn, "INSERT INTO plans VALUES (:d)", d=effective)
    for kind, item in plan.items():
        await execute(conn, "INSERT INTO schedule VALUES (:d,:k,:day,:a)",
                      d=effective, k=kind, day=item["day"], a=item["amount"])
        for key, value in item["items"].items():
            await execute(conn, "INSERT INTO plan_items VALUES (:d,:k,:key,:v)",
                          d=effective, k=kind, key=key, v=value)


async def initialize(conn, data):
    if await setting(conn, "start"):
        return False
    start = iso(data["start"])
    opening = data["balances"]
    if set(opening) != set(ACCOUNTS):
        raise ValueError("Укажите все начальные счета.")
    for key, (name, location, kind) in ACCOUNTS.items():
        amount(opening[key], zero=True)
        await execute(conn, "INSERT INTO accounts(id,name,location,kind) VALUES (:id,:n,:l,:k)",
                      id=key, n=name, l=location, k=kind)
    await set_setting(conn, "start", start)
    await set_setting(conn, "mode", "semi")
    await save_plan(conn, start[:7] + "-01", data["plan"])
    if any(opening.values()):
        await post(conn, "opening", "opening", start, opening)
    for item in data.get("already_received", []):
        nominal, paid = iso(item["nominal"]), iso(item["paid"])
        kind = item["kind"]
        if kind not in PAY or paid > start:
            raise ValueError("Проверьте ранее полученные выплаты.")
        await execute(conn, """INSERT INTO payments(id,kind,nominal,due,amount,effective,status,
            actual,manual) VALUES (:id,:k,:n,:p,:a,:e,'opening',:a,1)""",
            id=f"{nominal[:7]}:{kind}", k=kind, n=nominal, p=paid,
            e=start[:7] + "-01", a=amount(item["amount"]))
    return True


async def allocations(conn, payment):
    result = await rows(conn, """SELECT account, amount FROM plan_items
        WHERE effective=:e AND kind=:k""", e=payment["effective"], k=payment["kind"])
    return {r["account"]: r["amount"] for r in result}


async def plan_totals(conn, day):
    result = await rows(conn, """SELECT account, SUM(amount) amount FROM plan_items
        WHERE effective=(SELECT MAX(effective) FROM plans WHERE effective<=:d)
        GROUP BY account""", d=day)
    return {r["account"]: r["amount"] for r in result}


def working_date(nominal, overrides):
    due = nominal
    while not overrides.get(due.isoformat(), due.weekday() < 5):
        due -= timedelta(days=1)
    return due


async def schedule(conn, through, today=None):
    start = await setting(conn, "start")
    if not start:
        return
    overrides = {r["day"]: r["working"] for r in await rows(conn, "SELECT * FROM calendar")}
    plans = await rows(conn, "SELECT * FROM schedule ORDER BY effective DESC")
    cursor = date.fromisoformat(start).replace(day=1)
    while cursor <= through:
        for kind in PAY:
            for plan in plans:
                if plan["kind"] != kind:
                    continue
                nominal = cursor.replace(day=min(plan["day"], calendar.monthrange(
                    cursor.year, cursor.month)[1]))
                if plan["effective"] <= nominal.isoformat():
                    break
            else:
                continue
            due = working_date(nominal, overrides).isoformat()
            if due < start:
                continue
            await execute(conn, """INSERT INTO payments(id,kind,nominal,due,amount,effective,status)
                VALUES (:id,:k,:n,:d,:a,:e,'pending') ON CONFLICT(id) DO UPDATE SET
                nominal=excluded.nominal,due=excluded.due,amount=excluded.amount,
                effective=excluded.effective WHERE payments.status='pending' AND payments.manual=0
                AND payments.due>=:today""", id=f"{cursor:%Y-%m}:{kind}", k=kind,
                n=nominal.isoformat(), d=due, a=plan["amount"], e=plan["effective"],
                today=(today or date.today()).isoformat())
        cursor = month_add(cursor, 1)


async def payment(conn, key):
    result = await rows(conn, "SELECT * FROM payments WHERE id=:id", id=key)
    if not result:
        raise ValueError("Выплата не найдена.")
    return result[0]


async def confirm(conn, key, day, custom=None, expected=None):
    item = await payment(conn, key)
    if item["status"] != "pending" or expected is not None and item["attempt"] != expected:
        return False
    split = await allocations(conn, item) if custom is None else custom
    actual = sum(amount(v) for v in split.values())
    amount(actual)
    if custom is None and actual != item["amount"]:
        raise ValueError("Распределение не совпадает с планом.")
    tx = f"pay:{key}:{item['attempt']}"
    await post(conn, tx, item["kind"], day, split, PAY[item["kind"]])
    await execute(conn, "UPDATE payments SET status='distributed',actual=:a WHERE id=:id",
                  a=actual, id=key)
    return True


async def reverse(conn, tx, token):
    found = await rows(conn, "SELECT * FROM transactions WHERE id=:id", id=tx)
    if not found or found[0]["kind"] in ("opening", "closure", "reversal"):
        raise ValueError("Эту операцию нельзя сторнировать.")
    if await rows(conn, "SELECT 1 FROM transactions WHERE reverses=:id OR id=:token",
                  id=tx, token=token):
        return False
    entries = await rows(conn, "SELECT account,amount FROM entries WHERE tx=:id", id=tx)
    changes={r["account"]:-r["amount"] for r in entries}
    day=found[0]["day"]
    await closed_budget_adjustments(conn,token,day,changes,before=True)
    await post(conn,token,"reversal",day,changes,reverses=tx)
    await closed_budget_adjustments(conn,token,day,changes,before=False)
    if tx.startswith("pay:"):
        key, _ = tx[4:].rsplit(":", 1)
        await execute(conn, """UPDATE payments SET status='pending',actual=NULL,
            attempt=attempt+1 WHERE id=:id""", id=key)
    return True

async def closed_budget_adjustments(conn,tx,day,changes,*,before):
    """Revise the sweep with append-only internal entries for a backdated correction."""
    closed=await rows(conn,"SELECT month FROM closures WHERE month>=:m ORDER BY month LIMIT 1",
                      m=day[:7])
    if not closed:
        return
    month=closed[0]["month"]
    close=(month_add(date.fromisoformat(month+"-01"),1)-timedelta(days=1)).isoformat()
    accounts=await balances(conn)
    correction={key:-value for key,value in changes.items()
                if accounts[key]["kind"]=="expense" and (value<0 if before else value>0)}
    if not correction:
        return
    correction["reserve"]=-sum(correction.values())
    await post(conn,tx+(":release" if before else ":sweep"),"closure",close,
               correction,month)

