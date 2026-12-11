import io
import json
from collections import defaultdict
from datetime import date, timedelta

from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from app.database import execute, rows
from app.finance import (
    CORE, INCOME, LABELS, allocations, balances, month_add, post, schedule, setting, totals,
)


async def history(conn, start, end):
    return await rows(conn, """WITH ledger AS (
        SELECT t.*,e.account,e.amount,a.name,original.kind original_kind,
        SUM(e.amount) OVER (PARTITION BY e.account ORDER BY t.day,t.created,t.rowid) after
        FROM transactions t JOIN entries e ON e.tx=t.id JOIN accounts a ON a.id=e.account
        LEFT JOIN transactions original ON original.id=t.reverses)
        SELECT * FROM ledger WHERE day BETWEEN :s AND :e ORDER BY day,created,id""",s=start,e=end)


async def report(conn, start, end):
    first = await setting(conn, "start")
    beginning = totals(await balances(conn, (date.fromisoformat(start)-timedelta(days=1)).isoformat()))
    closing = await balances(conn, end)
    entries = await history(conn, start, end)
    income = expense = interest = opening = 0
    lines = defaultdict(lambda: [0, 0, 0, 0])
    expenses_by_account = defaultdict(int)
    for row in entries:
        kind = row["original_kind"] or row["kind"]
        sign = -1 if row["original_kind"] else 1
        value = row["amount"]
        stats = lines[row["account"]]
        if kind in INCOME:
            income += value
        if kind == "expense":
            expense -= value
            expenses_by_account[row["account"]] -= value
        if kind == "interest":
            interest += value
        if kind == "opening":
            opening += value
            stats[0] += value
        elif kind != "closure":
            stats[1 if sign*value > 0 else 2] += value
        if kind == "interest":
            stats[3] += value
    known = await rows(conn, """SELECT COALESCE(SUM(actual),0) n FROM payments
        WHERE status='opening' AND due BETWEEN :s AND :e""", s=start, e=end)
    await schedule(conn, date.fromisoformat(end))
    planned = await rows(conn, """SELECT pi.account,SUM(pi.amount) n FROM payments p
        JOIN plan_items pi ON pi.effective=p.effective AND pi.kind=p.kind
        WHERE p.due BETWEEN :s AND :e AND p.status!='cancelled' GROUP BY pi.account""", s=start, e=end)
    goals = [dict(r) for r in await rows(conn,"SELECT * FROM goals")]
    return dict(first=first, start=start, end=end, income=income, received=income+known[0]["n"],
                goals=goals, expenses_by_account=dict(expenses_by_account),
                known=known[0]["n"], expenses=expense, interest=interest, opening=opening,
                capital=totals(closing), beginning=beginning["capital"]+opening,
                change=totals(closing)["capital"]-beginning["capital"]-opening,
                accounts=closing, lines=dict(lines), plan={r["account"]: r["n"] for r in planned})


async def snapshot(conn, key, payload):
    serialized = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    previous = await rows(conn, """SELECT * FROM snapshots WHERE period=:key
        ORDER BY revision DESC LIMIT 1""", key=key)
    if not previous or previous[0]["payload"] != serialized:
        await execute(conn, "INSERT INTO snapshots VALUES (:p,:r,:v)", p=key,
                      r=previous[0]["revision"]+1 if previous else 1, v=serialized)


async def close_month(conn, month):
    end = (month_add(month, 1)-timedelta(days=1)).isoformat()
    key = month.isoformat()[:7]
    existing = await rows(conn, "SELECT * FROM closures WHERE month=:m", m=key)
    data = await report(conn, month.isoformat(), end)
    if not existing:
        changes = {k: -v["balance"] for k,v in data["accounts"].items()
                   if v["kind"] == "expense" and v["balance"]}
        tx = f"close:{key}" if changes else None
        if changes:
            changes["reserve"] = -sum(changes.values())
            await post(conn, tx, "closure", end, changes, key)
        await execute(conn, "INSERT INTO closures VALUES (:m,:tx)", m=key, tx=tx)
    data["leftovers"] = {r["account"]:r["amount"] for r in await rows(conn,
        """SELECT e.account,-SUM(e.amount) amount FROM entries e JOIN transactions t ON t.id=e.tx
        JOIN accounts a ON a.id=e.account
        WHERE t.kind='closure' AND t.note=:m AND a.kind='expense' GROUP BY e.account
        HAVING SUM(e.amount)<0""",m=key)}
    data = {**await report(conn, month.isoformat(), end), "leftovers": data["leftovers"]}
    await snapshot(conn, key, data)
    return data


async def forecast(conn, today, end=None, cycles=None):
    horizon = end or month_add(today, cycles+2)
    await schedule(conn, horizon, today)
    accounts = await balances(conn, today.isoformat())
    values = {k: v["balance"] for k,v in accounts.items()}
    points = [(today, values.copy())]
    payments = await rows(conn, """SELECT * FROM payments WHERE status='pending'
        AND due>=:s AND due<=:e ORDER BY due,id""", s=today.isoformat(), e=horizon.isoformat())
    for p in payments if cycles is None else payments[:cycles*2]:
        for key, value in (await allocations(conn, p)).items():
            values[key] += value
        points.append((date.fromisoformat(p["due"]), values.copy()))
    return points


async def actual_points(conn, start, end):
    accounts = await balances(conn, start)
    values = {k: v["balance"] for k,v in accounts.items()}
    points = [(date.fromisoformat(start), values.copy())]
    for row in await rows(conn, """SELECT t.day,e.account,SUM(e.amount) n FROM entries e
        JOIN transactions t ON t.id=e.tx WHERE t.day>:s AND t.day<=:e
        GROUP BY t.day,e.account ORDER BY t.day""", s=start, e=end):
        values[row["account"]] += row["n"]
        day = date.fromisoformat(row["day"])
        if points[-1][0] == day:
            points[-1][1].update(values)
        else:
            points.append((day, values.copy()))
    return points


def chart(points, title, series, projected=False, *, colors=None):
    figure = Figure(figsize=(7, 4), facecolor="#10141C", layout="constrained")
    ax = figure.subplots()
    ax.set_facecolor("#1D2430")
    ax.set_title(title, color="white")
    ax.tick_params(colors="#dbeafe", labelsize=8)
    ax.grid(alpha=.16)
    if not points:
        ax.text(.5,.5,"Нет данных",color="white",ha="center",transform=ax.transAxes)
    for (label, keys), color in zip(series.items(), colors or ("#64E4A6","#C1A6FF","#78CDFF","#819bda")):
        if points:
            ax.plot([p[0] for p in points], [sum(p[1].get(k,0) for k in keys)/1_000_000
                    for p in points], color=color, label=label, marker=".",
                    linestyle="--" if projected else "-")
    if points:
        ax.legend(facecolor="#1D2430", labelcolor="white")
        ax.set_ylabel("млн сум", color="white")
        figure.autofmt_xdate()
    output = io.BytesIO()
    FigureCanvasAgg(figure).print_png(output)
    return output.getvalue()


def workbook(sheets):
    book = Workbook()
    book.remove(book.active)
    for name, (headers, records, numeric) in sheets.items():
        sheet = book.create_sheet(name)
        sheet.append(headers)
        sums = {i: 0 for i in numeric}
        for record in records:
            sheet.append(record)
            for cell in sheet[sheet.max_row]:
                if isinstance(cell.value, str):
                    cell.data_type = "s"
            for col in numeric:
                cell = sheet.cell(sheet.max_row,col)
                if isinstance(cell.value,int):
                    sums[col] += cell.value
                    cell.number_format = '#,##0 "сум"'
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        for cell in sheet[1]:
            cell.font = Font(bold=True,color="FFFFFF")
            cell.fill = PatternFill("solid",fgColor="234269")
        if numeric:
            index = sheet.max_row+1
            sheet.cell(index,1,"Итого")
            for col,total in sums.items():
                sheet.cell(index,col,total).number_format = '#,##0 "сум"'
        for i in range(1,len(headers)+1):
            sheet.column_dimensions[get_column_letter(i)].width = min(55,max(15,len(headers[i-1])+5))
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


async def export(conn, start, end):
    data = await report(conn,start,end)
    records = await history(conn,start,end)
    def ledger(kinds=None):
        return (("Дата","Тип","Счёт","Сумма","Комментарий"),
                [(r["day"],LABELS[r["kind"]],r["name"],r["amount"],r["note"])
                 for r in records if kinds is None or (r["original_kind"] or r["kind"]) in kinds],
                (4,))
    return workbook({
        "Общий капитал": (("Счёт","Баланс"), [(v["name"],v["balance"])
                            for v in data["accounts"].values()], (2,)),
        "Основные накопления": (("Счёт","Баланс"), [(data["accounts"][k]["name"],
                                data["accounts"][k]["balance"]) for k in CORE], (2,)),
        "Доходы": ledger(INCOME), "Расходы": ledger(("expense",)),
        "Переводы": ledger(("topup","withdraw","transfer","leftover","closure")),
        "Проценты по вкладам": ledger(("interest",)),
        "Финансовый план": (("Действует с","Выплата","Счёт","План"),
            [tuple(r.values()) for r in await rows(conn, """SELECT p.effective,p.kind,a.name,p.amount
                FROM plan_items p JOIN accounts a ON a.id=p.account WHERE p.effective<=:e
                ORDER BY p.effective""", e=end)], (4,)),
        "Финансовые цели": (("Счёт","Название","Цель","Желаемая дата"),
            [tuple(r.values()) for r in await rows(conn,"SELECT account,name,target,desired FROM goals")], (3,)),
        "Календарь выплат": (("Дата","Выплата","Статус","План","Факт"),
            [tuple(r.values()) for r in await rows(conn, """SELECT due,kind,status,amount,actual
                FROM payments WHERE due BETWEEN :s AND :e ORDER BY due""", s=start,e=end)], (4,5)),
        "Остатки бюджета": ledger(("closure","leftover")),
        "История операций": ledger(),
    })

def summary_chart(title, labels, series, *, stack=False):
    figure = Figure(figsize=(7,4),facecolor="#10141C",layout="constrained")
    ax = figure.subplots()
    ax.set_facecolor("#1D2430")
    ax.set_title(title,color="white")
    ax.tick_params(colors="#dbeafe",labelsize=8)
    ax.grid(axis="y",alpha=.16)
    if not labels:
        ax.text(.5,.5,"Нет данных",color="white",ha="center",transform=ax.transAxes)
    width=.8 if stack else .8/max(1,len(series))
    baseline=[0]*len(labels)
    for index,(name,values) in enumerate(series.items()):
        positions=list(range(len(labels))) if stack else [
            x+(index-(len(series)-1)/2)*width for x in range(len(labels))]
        scaled=[value/1_000_000 for value in values]
        ax.bar(positions,scaled,width=width,label=name,bottom=baseline if stack else None,
               color=("#64E4A6","#C1A6FF","#78CDFF","#819bda")[index%4])
        if stack:
            baseline=[a+b for a,b in zip(baseline,scaled)]
    if labels:
        ax.set_xticks(range(len(labels)),labels,rotation=25,ha="right")
        ax.set_ylabel("млн сум",color="white")
        ax.legend(facecolor="#1D2430",labelcolor="white")
    output=io.BytesIO()
    FigureCanvasAgg(figure).print_png(output)
    return output.getvalue()


async def monthly_flows(conn,start,end):
    return await rows(conn,"""SELECT SUBSTR(t.day,1,7) month,
        SUM(CASE WHEN COALESCE(o.kind,t.kind) IN ('salary','advance','income','bonus','gift','interest')
            THEN e.amount ELSE 0 END) income,
        SUM(CASE WHEN COALESCE(o.kind,t.kind)='expense' THEN -e.amount ELSE 0 END) expenses
        FROM transactions t JOIN entries e ON e.tx=t.id
        LEFT JOIN transactions o ON o.id=t.reverses WHERE t.day BETWEEN :s AND :e
        GROUP BY month ORDER BY month""",s=start,e=end)





