import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env", encoding="utf-8-sig")
DATA = Path(os.getenv("DATA_DIR", "data"))
BACKUPS = Path(os.getenv("BACKUP_DIR", "backups"))
URL = os.getenv("DATABASE_URL", f"sqlite+aiosqlite:///{DATA.as_posix()}/finance.db")
ZONE = ZoneInfo(os.getenv("TIMEZONE", "Asia/Tashkent"))


def now():
    return datetime.now(ZONE)

