import pytest

from app import create_app
from app.config import Config
from app.repositories.chats_subscriptions import get_chat, get_subscription


def _app():
    app = create_app(start_sched=False)
    app.config["TESTING"] = True
    return app


@pytest.fixture
def client():
    return _app().test_client()


class TestWebhookSecretAuth:
    def test_webhook_route_exists_for_valid_path_secret(self, client):
        # The endpoint must exist when WEBHOOK_PATH_SECRET is configured.
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        resp = client.post(
            "/telegram/webhook/test-path-secret",
            json={"update_id": 1, "message": {"message_id": 1, "chat": {"id": 1}}},
            headers={Config.WEBHOOK_SECRET_HEADER_KEY: "test-path-secret"},
        )
        Config.WEBHOOK_PATH_SECRET = None
        assert resp.status_code == 200

    def test_webhook_rejects_wrong_path_segment(self, client):
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        resp = client.post(
            "/telegram/webhook/wrong-segment",
            json={"update_id": 1},
        )
        Config.WEBHOOK_PATH_SECRET = None
        assert resp.status_code == 404

    def test_webhook_rejects_missing_secret_header(self, client):
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        resp = client.post(
            "/telegram/webhook/test-path-secret",
            json={"update_id": 1},
        )
        Config.WEBHOOK_PATH_SECRET = None
        assert resp.status_code == 403

    def test_webhook_rejects_wrong_secret_header(self, client):
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        resp = client.post(
            "/telegram/webhook/test-path-secret",
            json={"update_id": 1},
            headers={Config.WEBHOOK_SECRET_HEADER_KEY: "wrong-secret"},
        )
        Config.WEBHOOK_PATH_SECRET = None
        assert resp.status_code == 403

    def test_webhook_requires_path_secret_configured(self, client):
        Config.WEBHOOK_PATH_SECRET = None
        resp = client.post(
            "/telegram/webhook/anything",
            json={"update_id": 1},
        )
        assert resp.status_code == 503


class TestWebhookSubscribeFlow:
    def test_start_creates_chat_and_subscription(self, client, db_schema):
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        try:
            resp = client.post(
                "/telegram/webhook/test-path-secret",
                json={
                    "update_id": 1,
                    "message": {
                        "message_id": 1,
                        "chat": {"id": "1001", "type": "private"},
                        "from": {"username": "testuser", "language_code": "en"},
                        "text": "/start",
                    },
                },
                headers={Config.WEBHOOK_SECRET_HEADER_KEY: "test-path-secret"},
            )
            assert resp.status_code == 200
            assert resp.get_json()["handled_commands"] == ["/start"]

            chat = get_chat(1001)
            assert chat is not None
            assert chat["chat_type"] == "private"
            assert chat["username"] == "testuser"

            sub = get_subscription(1001)
            assert sub is not None
            assert sub["cadence"] == "hourly"
            assert sub["metals"] == ["gold", "silver"]
        finally:
            Config.WEBHOOK_PATH_SECRET = None

    def test_subscribe_creates_chat_and_subscription(self, client, db_schema):
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        try:
            resp = client.post(
                "/telegram/webhook/test-path-secret",
                json={
                    "update_id": 2,
                    "message": {
                        "message_id": 2,
                        "chat": {"id": "1002", "type": "group"},
                        "from": {"username": "groupadmin", "language_code": "en"},
                        "text": "/subscribe",
                    },
                },
                headers={Config.WEBHOOK_SECRET_HEADER_KEY: "test-path-secret"},
            )
            assert resp.status_code == 200
            assert resp.get_json()["handled_commands"] == ["/subscribe"]

            sub = get_subscription(1002)
            assert sub is not None
            assert sub["cadence"] == "hourly"
        finally:
            Config.WEBHOOK_PATH_SECRET = None

    def test_stop_marks_chat_left(self, client, db_schema):
        Config.WEBHOOK_PATH_SECRET = "test-path-secret"
        try:
            # First establish the chat.
            client.post(
                "/telegram/webhook/test-path-secret",
                json={
                    "update_id": 3,
                    "message": {
                        "message_id": 3,
                        "chat": {"id": "1003", "type": "private"},
                        "from": {"username": "leaver"},
                        "text": "/start",
                    },
                },
                headers={Config.WEBHOOK_SECRET_HEADER_KEY: "test-path-secret"},
            )

            resp = client.post(
                "/telegram/webhook/test-path-secret",
                json={
                    "update_id": 4,
                    "message": {
                        "message_id": 4,
                        "chat": {"id": "1003", "type": "private"},
                        "from": {"username": "leaver", "language_code": "en"},
                        "text": "/stop",
                    },
                },
                headers={Config.WEBHOOK_SECRET_HEADER_KEY: "test-path-secret"},
            )
            assert resp.status_code == 200
            assert resp.get_json()["handled_commands"] == ["/stop"]

            chat = get_chat(1003)
            assert chat is not None
            assert chat["status"] == "left"
        finally:
            Config.WEBHOOK_PATH_SECRET = None


class TestAdminLogsAuth:
    def test_logs_endpoint_requires_admin_token(self, client):
        resp = client.get("/api/logs")
        assert resp.status_code == 403

    def test_logs_endpoint_accepts_admin_token(self, client, db_schema):
        Config.ADMIN_TOKEN = "admin-token"
        try:
            resp = client.get(
                "/api/logs",
                headers={"X-Admin-Token": "admin-token"},
            )
            assert resp.status_code == 200
            body = resp.get_json()
            assert "logs" in body
            assert "source" in body
        finally:
            Config.ADMIN_TOKEN = None

    def test_logs_endpoint_rejects_wrong_admin_token(self, client):
        Config.ADMIN_TOKEN = "admin-token"
        try:
            resp = client.get(
                "/api/logs",
                headers={"X-Admin-Token": "wrong-token"},
            )
            assert resp.status_code == 403
        finally:
            Config.ADMIN_TOKEN = None
