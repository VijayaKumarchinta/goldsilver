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
    for statement in schema_sql.split(";"):
        stmt = statement.strip()
        if stmt:
            cur.execute(stmt)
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
