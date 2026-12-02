from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import logging
import os

from app.config import Config
from app.services.message_formatter import format_price_message, message_safe_snapshot
from app.services.verifier import verify_commentary

from app.services.llm_client import build_chat_messages, create_local_llm_client

IST = ZoneInfo("Asia/Kolkata")

# Providers that speak the OpenAI-compatible chat-completions contract. Z.ai
# is the hosted default; ollama remains supported for local development.
SUPPORTED_AI_PROVIDERS = {"zai", "ollama", "openai_compatible"}

log = logging.getLogger(__name__)


class NotificationGenerationError(Exception):
    """The generator failed to produce a sendable message for this slot."""


def generate_notification_text(snapshot: dict, event_label: str) -> str:
    """Return the message text to send for one notification job.

    This is the AI automation contract. It receives the snapshot that was saved
    for this delivery and the event type, and returns the exact text the bot
    should send. If the generator cannot produce a sendable message, it must
    raise ``NotificationGenerationError``; the dispatcher then treats that as a
    generation failure and falls back to the safe price message.
    """
    if not message_safe_snapshot(snapshot):
        raise NotificationGenerationError("snapshot is not message-safe")

    if Config.AI_MESSAGE_ENABLED:
        return _generate_ai_message(snapshot, event_label)

    return format_price_message(snapshot, event_label)


def _generate_ai_message(snapshot: dict, event_label: str) -> str:
    """Optional AI-generated message.

    When a local Ollama client is configured, this returns commentary built only
    from the verified snapshot payload. On any failure the caller falls back to
    the safe formatter, so the bot still sends something.
    """
    if not Config.AI_MESSAGE_ENABLED:
        raise NotificationGenerationError("ai_message_disabled")

    provider = (os.getenv("LLM_PROVIDER") or "").strip().lower()
    if provider not in SUPPORTED_AI_PROVIDERS:
        raise NotificationGenerationError(
            f"ai_message_provider_not_supported: {provider or 'unset'}"
        )

    model = (os.getenv("LLM_MODEL") or "").strip()
    if not model:
        raise NotificationGenerationError("ai_message_model_not_configured")

    build_system, prompt = _ai_prompt(snapshot, event_label)
    try:
        client = create_local_llm_client()
        text, latency_ms = client.chat_completions(
            build_chat_messages(prompt, system=build_system),
            temperature=0.2,
            max_tokens=220,
        )
    except Exception as exc:
        log.warning(
            "LLM generation failed for %s (provider=%s): %s",
            event_label,
            provider,
            exc,
        )
        raise NotificationGenerationError(
            f"ai_generation_failed: {type(exc).__name__}"
        ) from exc

    log.info(
        "ai generation ok for %s: model=%s latency_ms=%s text_len=%s",
        event_label,
        model,
        latency_ms,
        len(text),
    )

    if not text:
        raise NotificationGenerationError("ai_generation_empty")

    # Verify AI-generated text against the snapshot before returning
    passed, error = verify_commentary(text, snapshot)
    if not passed:
        log.warning(
            "ai generation verification failed for %s: %s",
            event_label,
            error,
        )
        raise NotificationGenerationError(
            f"ai_generation_verification_failed: {error}"
        )

    return text


def _ai_prompt(snapshot: dict, event_label: str) -> tuple[str, str]:
    """Build the system instruction and user prompt for one notification slot.

    The model is told to use only the figures in the payload, so commentary is
    grounded and auditable.
    """
    metals = snapshot.get("metals") or {}
    fx = snapshot.get("fx") or {}

    gold = metals.get("XAU") or {}
    silver = metals.get("XAG") or {}

    def _num(value):
        if value in (None, ""):
            return ""
        try:
            import decimal
            return str(decimal.Decimal(str(value)).quantize(decimal.Decimal("0.01")))
        except Exception:
            return str(value)

    system = (
        "You are a concise market-commentary assistant. Answer in at most two "
        "sentences in plain English. Use only the figures in the payload below; "
        "do not invent numbers, do not mention sources, and do not offer advice. "
        "If a figure is missing, say so briefly."
    )

    lines = []
    if gold.get("inr_per_gram"):
        lines.append(
            "Gold 24K: INR {}/g, INR {}/10g".format(
                _num(gold["inr_per_gram"]),
                _num(gold.get("inr_per_10g", gold["inr_per_gram"] * 10)),
            )
        )
    else:
        lines.append("Gold 24K: INR not available")

    if silver.get("inr_per_gram"):
        lines.append(
            "Silver 999: INR {}/g, INR {}/10g".format(
                _num(silver["inr_per_gram"]),
                _num(silver.get("inr_per_10g", silver["inr_per_gram"] * 10)),
            )
        )
    else:
        lines.append("Silver 999: INR not available")

    usd_inr = fx.get("USD_INR")
    lines.append("USD/INR: {}".format(
        "" if not usd_inr else _num(usd_inr)
    ))

    reading = snapshot.get("captured_at") or gold.get("updated_at") or ""
    if reading:
        lines.append("Quote time: {}".format(reading))

    payload = "\n".join(lines)
    prompt = (
        "Current figures:\n{}\n\n"
        "Give one short sentence of market commentary for a {} update.".format(
            payload, event_label
        )
    )

    return system, prompt


def _ai_prompt_local(snapshot: dict) -> tuple[str, str]:
    """Build the local-Ollama prompt without exposing provider details.

    This mirrors ``_ai_prompt`` so the public contract stays provider-
    agnostic; it exists so the dispatcher path and the tests can inspect the
    same grounded prompt the generator would build for an ``ollama`` call.
    """
    return _ai_prompt(snapshot, "periodic_update")
