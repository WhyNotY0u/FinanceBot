from alembic import op

revision = "0001"
down_revision = None

SCHEMA = {
    "settings": "key TEXT PRIMARY KEY, value TEXT NOT NULL",
    "accounts": """id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('primary','saving','expense','free','reserve')),
        archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))""",
    "transactions": """id TEXT PRIMARY KEY, kind TEXT NOT NULL, day TEXT NOT NULL,
        note TEXT NOT NULL, created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        reverses TEXT UNIQUE REFERENCES transactions(id)""",
    "entries": """tx TEXT REFERENCES transactions(id), account TEXT REFERENCES accounts(id),
        amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount != 0),
        PRIMARY KEY(tx,account)""",
    "plans": "effective TEXT PRIMARY KEY",
    "schedule": """effective TEXT REFERENCES plans(effective), kind TEXT, day INTEGER NOT NULL
        CHECK(day BETWEEN 1 AND 31), amount INTEGER NOT NULL CHECK(amount > 0),
        PRIMARY KEY(effective,kind)""",
    "plan_items": """effective TEXT, kind TEXT, account TEXT REFERENCES accounts(id),
        amount INTEGER NOT NULL CHECK(amount > 0), PRIMARY KEY(effective,kind,account),
        FOREIGN KEY(effective,kind) REFERENCES schedule(effective,kind)""",
    "calendar": "day TEXT PRIMARY KEY, working INTEGER NOT NULL CHECK(working IN (0,1)), reason TEXT NOT NULL",
    "payments": """id TEXT PRIMARY KEY, kind TEXT NOT NULL, nominal TEXT NOT NULL, due TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount > 0), effective TEXT REFERENCES plans(effective),
        status TEXT NOT NULL CHECK(status IN ('pending','distributed','opening','cancelled')),
        actual INTEGER CHECK(actual > 0), attempt INTEGER NOT NULL DEFAULT 0,
        manual INTEGER NOT NULL DEFAULT 0, reminder TEXT, UNIQUE(nominal,kind)""",
    "goals": """account TEXT PRIMARY KEY REFERENCES accounts(id), name TEXT NOT NULL,
        target INTEGER NOT NULL CHECK(target > 0), desired TEXT, version TEXT NOT NULL""",
    "notifications": "id TEXT PRIMARY KEY, delivered TEXT, claimed TEXT",
    "closures": "month TEXT PRIMARY KEY, tx TEXT UNIQUE REFERENCES transactions(id)",
    "snapshots": """period TEXT, revision INTEGER, payload TEXT NOT NULL,
        PRIMARY KEY(period,revision)""",
}


def upgrade():
    for table, definition in SCHEMA.items():
        op.execute(f"CREATE TABLE {table} ({definition})")
    op.execute("CREATE INDEX ix_transactions_day ON transactions(day,id)")
    op.execute("CREATE INDEX ix_entries_account ON entries(account,tx)")
    op.execute("CREATE INDEX ix_payments_due ON payments(due,status)")


def downgrade():
    for table in reversed(SCHEMA):
        op.execute(f"DROP TABLE {table}")
