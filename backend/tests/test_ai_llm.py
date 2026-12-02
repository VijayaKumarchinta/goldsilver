"""AI provider path tests.

These test the real generator behaviour when a provider is configured, not
only the raw HTTP client. The client itself is deliberately kept thin; what
matters here is that the generator calls it only when configured, builds a
grounded prompt, and falls back cleanly when the model is unavailable.
"""

from datetime import datetime, timezone

import pytest

from app.config import Config
from app.services import notification_dispatcher as dispatcher
from app.services.llm_client import LocalLlmClient, build_chat_messages, create_local_llm_client
from app.services.generator import NotificationGenerationError, generate_notification_text, _ai_prompt_local


def _snapshot(gold="6500.00", silver="80.00", usd_inr="85.00"):
    return {
        "captured_at": "2026-12-01T10:00:00+00:00",
        "metals": {
            "XAU": {"inr_per_gram": gold, "inr_per_10g": str(float(gold) * 10)},
            "XAG": {"inr_per_gram": silver, "inr_per_10g": str(float(silver) * 10)},
        },
        "fx": {"USD_INR": usd_inr},
    }


def _snapshot_unsafe(gold=None, silver="80.00", usd_inr="85.00", silver_10g=None):
        return {
            "captured_at": "2026-12-01T10:00:00+00:00",
            "metals": {
                "XAU": {"inr_per_gram": gold, "inr_per_10g": None if gold is None else str(float(gold) * 10)},
                "XAG": {"inr_per_gram": silver, "inr_per_10g": silver_10g if silver_10g is not None else (None if silver is None else str(float(silver) * 10))},
            },
            "fx": {"USD_INR": usd_inr},
        }


def _make_job(snapshot_id=10, destination_id=1, identifier="-100"):
    return {
        "id": 1,
        "event_type": "periodic_update",
        "attempts": 0,
        "snapshot_id": snapshot_id,
        "destination_id": destination_id,
        "channel": "telegram",
        "identifier": identifier,
    }


class _Cursor:
    def __init__(self, jobs=None):
        self.jobs = jobs or []
        self.executions = []

    def execute(self, *args, **kwargs):
        self.executions.append(args)

    def fetchall(self):
        return self.jobs

    def fetchone(self):
        return None


class _Conn:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False

    def cursor(self, *args, **kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def close(self):
        pass


def _patch_env(monkeypatch, provider="ollama", model="llama3.1"):
    monkeypatch.setenv("LLM_PROVIDER", provider)
    monkeypatch.setenv("LLM_MODEL", model)
    monkeypatch.setenv("AI_MESSAGE_ENABLED", "1")
    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", True)


class TestLocalOllamaGate:
    def test_generator_raises_when_ai_enabled_but_provider_is_not_supported(self, monkeypatch):
        _patch_env(monkeypatch, provider="openai", model="gpt-4o")
        with pytest.raises(NotificationGenerationError) as exc:
            generate_notification_text(_snapshot(), "periodic_update")
        assert "provider_not_supported" in str(exc)

    def test_generator_raises_when_ai_enabled_but_model_not_configured(self, monkeypatch):
        _patch_env(monkeypatch, provider="ollama", model="")
        with pytest.raises(NotificationGenerationError) as exc:
            generate_notification_text(_snapshot(), "periodic_update")
        assert "model_not_configured" in str(exc)

    def test_generator_uses_formatter_when_ai_disabled(self, monkeypatch):
        monkeypatch.setenv("AI_MESSAGE_ENABLED", "0")
        monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", False)
        text = generate_notification_text(_snapshot(), "periodic_update")
        assert "Gold 24K" in text
        assert "USD/INR" in text


class TestLocalOllamaPrompt:
    def test_build_chat_messages_shape(self):
        system, user = "Be concise.", "Use only these numbers."
        messages = build_chat_messages(user, system=system)
        assert messages == [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ]

    def test_ai_prompt_includes_gold_silver_and_fx(self, monkeypatch):
        _patch_env(monkeypatch)
        system, prompt = _ai_prompt_local(_snapshot())
        assert "Gold 24K: INR" in prompt or "Gold 24K" in prompt.splitlines()[0]
        assert "Silver 999: INR" in prompt or "Silver 999" in prompt.splitlines()[1]
        assert "USD/INR: 85.00" in prompt
        assert "Give one short sentence" in prompt
        assert "do not invent numbers" in system

    def test_ai_prompt_handles_missing_fx(self, monkeypatch):
        _patch_env(monkeypatch)
        system, prompt = _ai_prompt_local(_snapshot(usd_inr=None))
        assert "USD/INR:" in prompt

    def test_ai_prompt_handles_missing_silver(self, monkeypatch):
        _patch_env(monkeypatch)
        system, prompt = _ai_prompt_local(
            _snapshot_unsafe(silver=None, silver_10g=None)
        )
        assert "Silver 999: INR not available" in prompt


class TestLocalOllamaDispatcherPath:
    def test_generate_job_message_returns_generation_failed_when_ollama_unavailable(
        self, monkeypatch,
    ):
        _patch_env(monkeypatch)
        Config.TELEGRAM_BOT_TOKEN = "123:placeholder"

        conn = _Conn(_Cursor())
        job = _make_job()
        monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

        def broken_client():
            raise RuntimeError("connection refused")

        monkeypatch.setattr(
            "app.services.generator.create_local_llm_client",
            broken_client,
        )

        text, outcome = dispatcher.generate_job_message(
            conn.cursor(), job["id"], _snapshot(), "periodic_update"
        )

        assert "Gold 24K" in text
        assert outcome.startswith("generation_failed:")
        assert outcome.endswith("NotificationGenerationError")

    def test_generate_job_message_is_unsendable_when_ollama_fails_and_formatter_fails(
        self, monkeypatch,
    ):
        _patch_env(monkeypatch)
        Config.TELEGRAM_BOT_TOKEN = "123:placeholder"

        conn = _Conn(_Cursor())
        job = _make_job()
        monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

        def broken_client():
            raise RuntimeError("connection refused")

        monkeypatch.setattr(
            "app.services.generator.create_local_llm_client",
            broken_client,
        )

        with pytest.raises(NotificationGenerationError):
            dispatcher.generate_job_message(
                conn.cursor(),
                job["id"],
                _snapshot_unsafe(gold=None),
                "periodic_update",
            )

    def test_generate_job_message_persists_ai_outcome_when_provider_succeeds(
        self, monkeypatch,
    ):
        _patch_env(monkeypatch)
        Config.TELEGRAM_BOT_TOKEN = "123:placeholder"

        conn = _Conn(_Cursor())
        job = _make_job()
        monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

        class _FakeClient:
            def chat_completions(self, messages, temperature=0.2, max_tokens=None):
                assert any(m["role"] == "system" for m in messages)
                assert any("Gold 24K: INR" in m["content"] for m in messages)
                return "Gold 24K: INR 6,500.00/g, INR 65,000.00/10g\nSilver 999: INR 80.00/g, INR 800.00/10g\nUSD/INR: 85.00\nMarket open", 12

        monkeypatch.setattr(
            "app.services.generator.create_local_llm_client",
            lambda: _FakeClient(),
        )

        text, outcome = dispatcher.generate_job_message(
            conn.cursor(), job["id"], _snapshot(), "periodic_update"
        )

        assert "Gold 24K" in text or "Gold 24K" in text.splitlines()[0]
        assert outcome == "ai_generated"
        update_rows = [
            r for r in conn._cursor.executions if r[0].strip().startswith("UPDATE notification_jobs")
        ]
        assert any("generated_message" in r[0] for r in update_rows)
        assert any("ai_outcome" in r[0] for r in update_rows)


class TestHostedProvider:
    def test_zai_uses_paas_chat_completions_path(self, monkeypatch):
        monkeypatch.setenv("LLM_PROVIDER", "zai")
        monkeypatch.setenv("LLM_MODEL", "glm-4.7-flash")
        monkeypatch.delenv("LLM_BASE_URL", raising=False)
        monkeypatch.delenv("LLM_CHAT_PATH", raising=False)
        monkeypatch.delenv("OLLAMA_BASE_URL", raising=False)

        captured = {}

        class _Resp:
            ok = True
            status_code = 200
            text = ""

            def json(self):
                return {"choices": [{"message": {"content": "ok"}}]}

        def _fake_post(url, **kwargs):
            captured["url"] = url
            captured["payload"] = kwargs.get("json") or {}
            return _Resp()

        monkeypatch.setattr(
            "app.services.llm_client.requests.post", _fake_post
        )

        client = LocalLlmClient(api_key="test-key")
        text, latency_ms = client.chat_completions(
            [{"role": "user", "content": "hi"}]
        )

        assert text == "ok"
        assert isinstance(latency_ms, int)
        assert (
            captured["url"]
            == "https://api.z.ai/api/paas/v4/chat/completions"
        )
        assert captured["payload"]["thinking"] == {"type": "disabled"}

    def test_full_chat_completions_base_is_not_doubled(self, monkeypatch):
        monkeypatch.setenv("LLM_PROVIDER", "zai")
        monkeypatch.setenv(
            "LLM_BASE_URL",
            "https://api.z.ai/api/paas/v4/chat/completions",
        )
        client = LocalLlmClient(api_key="test-key")
        assert (
            client.chat_url
            == "https://api.z.ai/api/paas/v4/chat/completions"
        )

    def test_zai_generator_accepts_configuration(self, monkeypatch):
        _patch_env(monkeypatch, provider="zai", model="glm-4.7-flash")

        class _FakeClient:
            def chat_completions(self, messages, temperature=0.2, max_tokens=None):
                return (
                    "Gold 24K: INR 6,500.00/g, INR 65,000.00/10g\n"
                    "Silver 999: INR 80.00/g, INR 800.00/10g\n"
                    "USD/INR: 85.00",
                    10,
                )

        monkeypatch.setattr(
            "app.services.generator.create_local_llm_client",
            lambda: _FakeClient(),
        )

        text = generate_notification_text(_snapshot(), "periodic_update")
        assert "Gold 24K" in text
