"""Create a private SQLite backup and migration files for Telegram Mini App."""
import argparse
import json
import os
import sqlite3
from contextlib import closing
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

TABLES = (
    "settings", "accounts", "transactions", "entries", "plans", "schedule",
    "plan_items", "calendar", "payments", "goals", "closures", "snapshots",
)


def write_private(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        json.dump(data, out, ensure_ascii=False, separators=(",", ":"))


def reminder_calendar(tables, now):
    settings = {row["key"]: json.loads(row["value"]) for row in tables["settings"]}
    if not settings.get("start"):
        raise ValueError("Учёт ещё не инициализирован.")
    notices = {"eve": [True, "15:00"], "payday": [True, "15:00"]} | settings.get("notices", {})
    overrides = {date.fromisoformat(row["day"]): row["working"] for row in tables["calendar"]}
    plan = sorted(tables["schedule"], key=lambda row: row["effective"], reverse=True)
    saved = {row["id"]: row for row in tables["payments"]}
    start = date.fromisoformat(settings["start"])
    month = now.replace(day=1)
    results = []
    for _ in range(13):
        next_month = (month.replace(day=28) + timedelta(days=4)).replace(day=1)
        for kind in ("salary", "advance"):
            existing = saved.get(f"{month:%Y-%m}:{kind}")
            if existing and (existing["manual"] or existing["status"] != "pending"):
                due = date.fromisoformat(existing["due"])
            else:
                due = None
                for rule in plan:
                    nominal = month.replace(day=min(rule["day"], (next_month-timedelta(days=1)).day))
                    if rule["kind"] == kind and rule["effective"] <= nominal.isoformat():
                        due = nominal
                        while not overrides.get(due, due.weekday() < 5):
                            due -= timedelta(days=1)
                        break
            if due is None or due < start:
                continue
            for notice, delta in (("eve", -1), ("payday", 0)):
                enabled, clock = notices[notice]
                day = due + timedelta(days=delta)
                if enabled and day >= now:
                    results.append(dict(kind=kind, notice=notice, at=f"{day.isoformat()}T{clock}"))
        month = next_month
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=Path("data/finance.db"))
    parser.add_argument("--output", type=Path, default=Path("mini-app/private_config"))
    args = parser.parse_args()
    args.output.mkdir(mode=0o700, parents=True, exist_ok=True)
    stem = datetime.now().strftime("migration-%Y%m%d-%H%M%S-%f")
    backup = args.output / f"{stem}.sqlite3"
    fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    with closing(sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)) as source:
        with closing(sqlite3.connect(backup)) as target:
            source.backup(target)
            if target.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise RuntimeError("Резервная копия не прошла проверку целостности.")
            target.row_factory = sqlite3.Row
            tables = {name: [dict(row) for row in target.execute(f"SELECT * FROM {name} ORDER BY rowid")]
                      for name in TABLES}
    write_private(args.output / f"{stem}.private.json", dict(format=1, tables=tables))
    write_private(args.output / f"{stem}-reminders.private.json",
                  reminder_calendar(tables, datetime.now(ZoneInfo("Asia/Tashkent")).date()))
    print("Созданы приватная копия SQLite, файл импорта и календарь напоминаний.")


if __name__ == "__main__":
    main()
