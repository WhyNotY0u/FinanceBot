import os
import sqlite3
from contextlib import closing
from pathlib import Path

from app.config import BACKUPS, now


def copy_verified(source, target):
    fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(fd)
    try:
        with closing(sqlite3.connect(Path(source).resolve().as_uri()+"?mode=ro",uri=True)) as src:
            with closing(sqlite3.connect(target)) as dst:
                src.backup(dst)
                if dst.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                    raise RuntimeError("Ошибка проверки целостности.")
    except BaseException:
        Path(target).unlink(missing_ok=True)
        raise


def backup(source):
    BACKUPS.mkdir(mode=0o700,parents=True,exist_ok=True)
    target = BACKUPS / f"finance-{now():%Y-%m-%d}.sqlite3"
    temporary = target.with_suffix(".pending")
    temporary.unlink(missing_ok=True)
    copy_verified(source,temporary)
    temporary.replace(target)
    for old in sorted(BACKUPS.glob("finance-*.sqlite3"),reverse=True)[14:]:
        old.unlink()
    return target


def restore(source,target):
    target = Path(target)
    if target.exists() or any(Path(str(target)+suffix).exists() for suffix in ("-wal","-shm")):
        raise ValueError("Восстанавливайте в новый путь при остановленном приложении.")
    target.parent.mkdir(parents=True,exist_ok=True)
    copy_verified(source,target)
