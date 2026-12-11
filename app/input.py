import json
import re
from datetime import date
from decimal import Decimal

from app.finance import amount


def parse_day(value):
    if "." in value:
        value = "-".join(value.split(".")[::-1])
    return date.fromisoformat(value).isoformat()


def parse_money(value):
    return amount(int(value.replace(" ", "").replace("\u00a0","")))


def quick_expense(value):
    match = re.fullmatch(r"\s*(\d+(?:[ \u00a0]\d{3})*(?:[.,]\d+)?)([км]?)\s+(.+)", value, re.I)
    if not match:
        raise ValueError("Введите сумму и комментарий, например «50к еда».")
    number, suffix, note = match.groups()
    number = Decimal(number.replace(" ","").replace("\u00a0","").replace(",","."))
    result = number * {"": 1,"к":1000,"м":1000000}[suffix.lower()]
    if result != int(result):
        raise ValueError("Сумма должна быть целой.")
    groups = {"food": ("еда","дорог","такси","обед"), "dates": ("свидан",),
              "saving": ("одежд","техник"), "life": ("аптек","быт")}
    matches = [k for k,words in groups.items() if any(w in note.lower() for w in words)]
    return amount(int(result)), matches[0] if len(matches)==1 else None, note


def split_amounts(value):
    result = {}
    for part in value.split(","):
        key, raw = part.strip().split("=",1)
        if key in result:
            raise ValueError("Счёт указан дважды.")
        result[key] = parse_money(raw.strip())
    return result


def parse_json(value):
    data = json.loads(value)
    if not isinstance(data,dict):
        raise ValueError("Ожидается объект JSON.")
    return data
