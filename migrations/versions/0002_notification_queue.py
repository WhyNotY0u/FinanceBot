from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade():
    op.execute("""CREATE TABLE notification_queue (
        id TEXT PRIMARY KEY, body TEXT NOT NULL, markup TEXT NOT NULL
    )""")


def downgrade():
    op.execute("DROP TABLE notification_queue")
