# MyFinanceBot

Личный Telegram-бот для учёта в UZS. Главный экран показывает квартиру, машину, путешествия, общий капитал и ближайшую выплату. Один процесс получает обновления Telegram через Long Polling и хранит данные в SQLite.

## Создание бота и настройка доступа

1. Откройте официальный аккаунт [@BotFather](https://t.me/BotFather), отправьте команду /newbot, задайте имя и уникальный username. Сохраните токен в приватном файле .env. Через /setjoingroups отключите добавление в группы. [Документация Telegram](https://core.telegram.org/bots/features#botfather)
2. Создайте .env из .env.example и заполните BOT_TOKEN. После установки зависимостей выполните команду ниже и отправьте своему боту /start в личном чате. Вставьте ID своего аккаунта в ALLOWED_USER_ID. При нескольких ID повторите проверку и установите ID своего сообщения. Идентификация выполняется при остановленном основном процессе. [Документация getUpdates](https://core.telegram.org/bots/api#getupdates)
3. Проверьте TIMEZONE=Asia/Tashkent, DATABASE_URL=sqlite+aiosqlite:///data/finance.db, DATA_DIR=data и BACKUP_DIR=backups. LOG_LEVEL=INFO подходит для обычного запуска.

## Локальный запуск

Windows PowerShell, Python 3.12:

```powershell
Copy-Item .env.example .env
py -3.12 -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt
.venv/Scripts/python -m app.identify
.venv/Scripts/python -m alembic upgrade head
.venv/Scripts/python -m app.admin init private_config/initial.private.json
.venv/Scripts/python -m app.main
```

Заполните токен перед identify и добавьте ID перед запуском main. Для Linux замените команды создания окружения на python3.12 -m venv .venv и используйте .venv/bin/python. Импорт можно пропустить и завершить настройку в /start.

## Первоначальные данные

Создайте private_config/initial.private.json. Файл исключён из Git и контекста сборки Docker. Ниже синтетическая схема. Замените даты, суммы и распределение. Нулевые остатки задаются явно. Сумма всех позиций каждой выплаты должна равняться amount. Даты выплат задаются днями месяца. already_received перечисляет выплаты, уже включённые в начальные балансы, с номинальной и фактической датой.

```json
{
  "start": "2024-02-01",
  "balances": {
    "apartment": 100, "car": 15, "travel": 25, "saving": 0,
    "food": 0, "dates": 10, "life": 0, "free": 0, "reserve": 0
  },
  "plan": {
    "salary": {"day": 3, "amount": 70, "items": {"apartment": 50, "food": 20}},
    "advance": {"day": 21, "amount": 90, "items": {"car": 30, "travel": 30, "life": 30}}
  },
  "already_received": []
}
```

Импорт атомарен. Повторный импорт оставляет учёт в прежнем состоянии. После настройки откройте «Выплаты» для проверки просроченных и будущих выплат, затем «Финансовые цели» для установки целей по желанию. Начальные проводки исключены из новых доходов. Суммы уже полученных выплат отражаются в отчётах как известные поступления до начала учёта.

## Использование

Основные экраны показывают PNG-карточки Pillow с кнопками под изображением. Подробности открываются отдельной кнопкой, а при ошибке рендера бот показывает текст. Графики Matplotlib доступны по кнопкам в соответствующих разделах.

- Для расходов можно написать «50к еда». Бот покажет проводку перед подтверждением. Если категория неоднозначна, выберите её вручную.
- В формах вертикальная черта отделяет поля. Дата принимается как ДД.ММ.ГГГГ или ГГГГ-ММ-ДД. Слово «сегодня» поддерживается в формах операций. При выборе счёта через его экран поле этого счёта можно опустить.
- Финансовый план изменяется новой версией JSON вида {"effective":"ГГГГ-ММ-ДД","plan":{…}}. Версия применяется по номинальной дате выплаты. Просроченные и обработанные выплаты сохраняют исходный план.
- Календарь принимает JSON вида {"days":[{"day":"ГГГГ-ММ-ДД","working":false,"reason":"Основание"}],"verified_year":2027}. Добавляйте verified_year только после проверки полного календаря за соответствующий год. Запись с working=true учитывает дополнительные рабочие дни.
- Полуавтоматический режим действует по умолчанию. Автоматический режим требует согласия и действует для новых дат расписания после включения. Ручной режим собирает подтверждения категорий перед одной атомарной записью.
- По окончании месяца расходные остатки попадают в резерв. Частичный перевод из резерва выполняется через «Распределить остатки». История содержит исходные записи и сторно.
- Черновики ввода сбрасываются при перезапуске. Для проверки незавершённой операции откройте историю. Финансовая запись появляется только после подтверждения.

## Docker и VPS

На Linux VPS установите Docker Engine и плагин Compose. Клонируйте приватный репозиторий по SSH, создайте .env из шаблона и ограничьте доступ к .env и приватной конфигурации.

```sh
chmod 600 .env private_config/initial.private.json
docker compose build
docker compose run --rm bot python -m app.identify
docker compose run --rm bot alembic upgrade head
```

Идентификация нужна только при отсутствии готового ID. Для инициализации можно запустить бота и использовать /start. Для приватного импорта на VPS передайте файл через stdin и временный файл контейнера, сохраняя права доступа процесса:

```sh
docker compose run -T --rm bot sh -c 'umask 077 && cat > /tmp/setup.json && python -m app.admin init /tmp/setup.json && rm /tmp/setup.json' < private_config/initial.private.json
docker compose up -d
docker compose ps
docker compose logs --tail=100 bot
```

Используйте один контейнер. Домены, входящие порты и webhook не нужны. На каждой загрузке контейнера выполняются миграции. Именованные тома finance-data и finance-backups сохраняют данные при пересборке. Healthcheck проверяет регулярное обновление heartbeat. После первоначального старта отправьте /start и проверьте счета и дату следующей выплаты.

## Приватный репозиторий и обновление

Создайте пустой репозиторий MyFinanceBot с видимостью Private. Проверьте список файлов перед добавлением. После проверки и только по своему решению выполните команды публикации. [Создание репозитория на GitHub](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository)

```sh
git status --short --ignored
git add .
git diff --cached --stat
git commit -m "Initialize MyFinanceBot"
git branch -M main
git remote add origin git@github.com:YOUR_ACCOUNT/MyFinanceBot.git
git push -u origin main
```

Для обновления сначала сделайте резервную копию, затем выполните git pull --ff-only и docker compose up -d --build на VPS. Не применяйте docker compose down -v к рабочему проекту.

## Резервные копии и восстановление

Планировщик ежедневно использует SQLite Backup API и оставляет 14 последних ежедневных копий. Для копии по запросу:

```sh
docker compose exec bot python -m app.admin backup data/finance.db
```

Скачивайте копии по SSH на шифрованное хранилище с доступом владельца. Например, выгрузите выбранный файл через docker compose cp bot:/app/backups/ИМЯ_ФАЙЛА ./ и передайте его по SFTP. Защитите выгруженный файл правами 0600.

Для восстановления остановите бота и используйте проверенную копию. Команда восстанавливает только в новый путь:

```sh
docker compose stop bot
docker compose run --rm bot python -m app.admin restore backups/ИМЯ_ФАЙЛА data/recovered.db
```

Укажите DATABASE_URL=sqlite+aiosqlite:///data/recovered.db в .env. Запустите docker compose up -d и проверьте капитал и историю. Сохраните исходную базу для аудита. Для локального режима используйте те же команды app.admin через Python.

## Архитектура и проверка

- app/finance.py отвечает за проводки, планы, календарь и выплаты.
- app/database.py управляет асинхронным доступом SQLAlchemy и транзакциями BEGIN IMMEDIATE.
- app/telegram.py, app/input.py и app/presentation.py отвечают за авторизацию, FSM и отображение.
- app/analytics.py формирует отчёты, прогнозы, графики и XLSX.
- app/tasks.py запускает фоновые операции и отмечает доставленные уведомления.
- migrations/ содержит версионированную схему. tests/ проверяет финансовые сценарии на временной базе. CI запускает Ruff, pytest, миграции и сборку Docker.

```sh
python -m pytest -q
python -m ruff check .
python scripts/smoke.py
docker build -t myfinancebot:test .
```

Тесты используют синтетические данные. Отдельный smoke-тест проверяет SQL миграции и финансовые инварианты через стандартный sqlite3. При сбое Telegram после фактической доставки, но до записи статуса, повторная доставка возможна.



## Telegram Mini App

Инструкция по сборке, переносу SQLite и запуску доступна в [mini-app/README.md](mini-app/README.md).
