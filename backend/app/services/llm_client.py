import os
import logging
import time

import requests

log = logging.getLogger(__name__)

# OpenAI-compatible inference endpoint. Providers can reuse this shape even if
# the model is served locally; the caller only needs ``chat_completions``.
# Defaults chosen for local testing only, never committed secrets.
_DEFAULT_TIMEOUT = 30


def _env_str(name, default=""):
    return (os.getenv(name) or "").strip()


def _env_bool(name, default=False):
    raw = _env_str(name).lower()
    return raw in ("1", "true", "yes")


def _split_hosts(raw):
    # Accept a single host or a comma/semicolon separated list; keep the first
    # reachable one later if multi-host is configured.
    if not raw:
        return []
    parts = []
    for segment in raw.replace(";", ",").split(","):
        segment = segment.strip()
        if segment:
            parts.append(segment.rstrip("/"))
    return parts


class LocalLlmClient:
    """A thin chat-completions client for a local model endpoint.

    Today this is targeted at an Ollama-style API, but the public method is
    just ``chat_completions(model, messages, ...)`` so a future provider can
    swap the implementation without changing the generator contract.
    """

    def __init__(
        self,
        base_url=None,
        model=None,
        api_key=None,
        timeout_seconds=_DEFAULT_TIMEOUT,
    ):
        self.base_url = base_url or _env_str("LLM_BASE_URL", "http://localhost:11434")
        self.model = model or _env_str("LLM_MODEL", "llama3.1")
        self.api_key = api_key or _env_str("LLM_API_KEY")
        self.timeout_seconds = timeout_seconds

        # Compatibility: some local setups still configure a single OpenAI-style
        # base URL. Treat it as a drop-in if it is set explicitly.
        explicit_base = _env_str("OLLAMA_BASE_URL")
        if explicit_base and not base_url:
            self.base_url = explicit_base.rstrip("/")
        if _env_bool("LLM_DEBUG"):
            log.info(
                "LocalLlmClient base=%s model=%s key=set:%s timeout=%s",
                self.base_url,
                self.model,
                bool(self.api_key),
                self.timeout_seconds,
            )

    def chat_completions(self, messages, temperature=0.2, max_tokens=None):
        """Return the assistant text for the given messages.

        Raises on timeout, HTTP errors, or malformed responses. Callers treat
        any exception as "AI unavailable" and fall back to the safe formatter.
        """
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "stream": False,
        }
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens

        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        url = f"{self.base_url}/v1/chat/completions"
        started = time.time()
        try:
            resp = requests.post(
                url,
                json=payload,
                headers=headers,
                timeout=self.timeout_seconds,
            )
        except requests.RequestException as exc:
            log.warning(
                "local LLM request failed for model %s: %s",
                self.model,
                exc,
            )
            raise
        latency_ms = int((time.time() - started) * 1000)

        if not resp.ok:
            desc = ""
            try:
                desc = resp.json().get("error", {}).get("message", "") or resp.text[:200]
            except Exception:
                desc = resp.text[:200]
            raise RuntimeError(
                f"llm_http_error_{resp.status_code}: {desc}"
            )

        try:
            body = resp.json()
            choices = body.get("choices") or []
            if not choices:
                raise RuntimeError("llm_response_missing_choices")
            message = choices[0].get("message") or {}
            text = (message.get("content") or "").strip()
            if not text:
                # Some local models emit reasoning in ``message.reasoning`` and
                # leave ``content`` empty, which conflicts with the OpenAI
                # ``chat.completions`` contract this client originally targeted.
                # Treat reasoning as the assistant output only when content is
                # empty so the generator can still read a grounded message.
                reasoning = (message.get("reasoning") or "").strip()
                if reasoning:
                    text = reasoning
                else:
                    raise RuntimeError("llm_response_empty")
            return text, latency_ms
        except ValueError:
            raise RuntimeError("llm_response_not_json")

    def __repr__(self):
        return (
            f"LocalLlmClient(base={self.base_url!r}, model={self.model!r},"
            f" key=set:{bool(self.api_key)}, timeout={self.timeout_seconds})"
        )


def create_local_llm_client():
    """Factory used by the generator when the local provider is enabled."""
    return LocalLlmClient()


def build_chat_messages(prompt, system=None):
    """Assemble a minimal chat payload for a single turn.

    ``prompt`` is the user message; ``system`` is optional instructions that
    constrain the model to the provided verified figures.
    """
    messages = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})
    return messages


def llm_available():
    """Rough readiness check: can we reach the configured endpoint and talk to
    the configured model?

    This is intentionally cheap and best-effort. A false result does not
    disable the generator; it only means the AI path will fail at send time
    and fall back to the formatted price message.
    """
    try:
        client = create_local_llm_client()
        client.chat_completions(
            [{"role": "user", "content": "Reply with exactly: ok"}],
            temperature=0.0,
            max_tokens=8,
        )
        return True
    except Exception:
        return False
