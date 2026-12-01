import os
import pytest
from app import create_app
from app.config import Config
from app.extensions import close_pool


@pytest.fixture(autouse=True)
def _reset_config():
    """Keep test environment mutations from leaking between tests."""
    original = {
        "ADMIN_TOKEN": Config.ADMIN_TOKEN,
        "WEBHOOK_PATH_SECRET": Config.WEBHOOK_PATH_SECRET,
    }
    try:
        yield
    finally:
        Config.ADMIN_TOKEN = original["ADMIN_TOKEN"]
        Config.WEBHOOK_PATH_SECRET = original["WEBHOOK_PATH_SECRET"]


def _ensure_schema(conn):
    cur = conn.cursor()
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    schema_sql = ""
    candidate = os.path.join(base, "database", "schema.sql")
    if os.path.exists(candidate):
        with open(candidate, "r", encoding="utf-8") as fh:
            schema_sql = fh.read()

    # Drop stale indexes that reference old columns
    stale_indexes = [
        "idx_notification_schedule_slot",
    ]
    for idx in stale_indexes:
        try:
            cur.execute(f"DROP INDEX IF EXISTS goldbot.{idx}")
        except Exception:
            pass

    # Drop old notification_jobs table if it has old columns (no chat_id)
    try:
        cur.execute("""
            SELECT column_name 
            FROM information_schema.columns 
            WHERE table_schema = 'goldbot' 
            AND table_name = 'notification_jobs'
            AND column_name = 'chat_id'
        """)
        has_chat_id = cur.fetchone() is not None
        if not has_chat_id:
            # Old schema - drop and recreate
            cur.execute("DROP TABLE IF EXISTS goldbot.notification_jobs CASCADE")
    except Exception:
        pass

    # Apply the schema (IF NOT EXISTS handles existing tables)
    for statement in schema_sql.split(";"):
        stmt = statement.strip()
        if stmt:
            try:
                cur.execute(stmt)
            except Exception:
                pass
    conn.commit()
    cur.close()


@pytest.fixture
def app():
    app = create_app(start_sched=False)
    app.config["TESTING"] = True
    yield app
    close_pool()


@pytest.fixture
def client(app):
    with app.test_client() as c:
        yield c
    close_pool()


@pytest.fixture
def db_schema(app):
    """Ensure the full goldbot schema, including new chat/subscription tables,
    exists for a test that talks to the database."""
    conn = None
    try:
        from app.extensions import get_db

        conn = get_db()
        _ensure_schema(conn)
    finally:
        if conn is not None:
            conn.close()
