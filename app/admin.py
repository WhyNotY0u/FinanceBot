import argparse
import asyncio
import json
import os
from pathlib import Path

from app.backup import backup, restore
from app.config import URL, now
from app.database import Database
from app.finance import initialize


async def setup(path):
    db=Database(URL)
    try:
        data=json.loads(Path(path).read_text(encoding="utf-8-sig"))
        if data["start"]>now().date().isoformat():
            raise ValueError("Дата начала учёта ещё не наступила.")
        async with db.write() as conn:
            changed=await initialize(conn,data)
        print("Начальные данные сохранены." if changed else "Учёт уже настроен.")
    finally:
        await db.engine.dispose()


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser()
    commands=parser.add_subparsers(dest="command",required=True)
    commands.add_parser("init").add_argument("path")
    commands.add_parser("backup").add_argument("database")
    recovery=commands.add_parser("restore")
    recovery.add_argument("source")
    recovery.add_argument("destination")
    args=parser.parse_args()
    if args.command=="init":
        asyncio.run(setup(args.path))
    elif args.command=="backup":
        print(backup(args.database))
    else:
        restore(args.source,args.destination)


if __name__=="__main__":
    main()
