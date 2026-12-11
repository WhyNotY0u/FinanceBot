"""Send date-only reminders through the existing Telegram bot."""
import json
import os
from datetime import datetime, timedelta
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

TITLES = {"salary": "зарплата", "advance": "аванс"}
PREFIX = {"eve": "Завтра", "payday": "Сегодня"}


def messages_for(calendar, slot):
    since = slot - timedelta(minutes=15)
    seen = set()
    for row in calendar:
        at = datetime.fromisoformat(row["at"]).replace(tzinfo=slot.tzinfo)
        key = (row["kind"], row["notice"], at)
        if since < at <= slot and key not in seen:
            seen.add(key)
            yield f"{PREFIX[row['notice']]} по календарю: {TITLES[row['kind']]}."


def main():
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat = os.environ.get("OWNER_CHAT_ID")
    calendar = os.environ.get("REMINDER_CALENDAR")
    url = os.environ.get("MINI_APP_URL", "")
    if not token or not chat or not calendar:
        if os.environ.get("SCHEDULED_RUN") == "true":
            return
        raise SystemExit("Заполни секреты Mini App для напоминаний.")
    try:
        now = datetime.now(ZoneInfo("Asia/Tashkent"))
        entries = json.loads(calendar)
        if not isinstance(entries, list):
            raise ValueError
        scheduled = os.environ.get("SCHEDULED_RUN") == "true"
        minute = int(os.environ["TRIGGER_CRON"].split()[0]) if scheduled else now.minute
        if scheduled and minute not in (7, 22, 37, 52):
            raise ValueError
        slot = now.replace(minute=minute, second=0, microsecond=0)
        if slot > now:
            slot -= timedelta(hours=1)
        messages = list(messages_for(entries, slot))
        parsed = urlparse(url)
        if url and (parsed.scheme != "https" or not parsed.netloc):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        raise SystemExit("Некорректный календарь или ссылка Mini App.") from None
    if os.environ.get("SCHEDULED_RUN") != "true":
        print("Настройки напоминаний прошли проверку. Сообщений не отправлено.")
        return
    for message in messages:
        payload = {"chat_id": chat, "text": message}
        if url:
            payload["reply_markup"] = {"inline_keyboard": [[{"text": "Открыть MyFinance",
                                                              "web_app": {"url": url}}]]}
        request = Request(f"https://api.telegram.org/bot{token}/sendMessage",
                          json.dumps(payload).encode(), {"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=20) as response:
                if not json.load(response).get("ok"):
                    raise ValueError
        except (ValueError, URLError, OSError):
            raise SystemExit("Telegram не подтвердил отправку напоминания.") from None


if __name__ == "__main__":
    main()
