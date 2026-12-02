import os
import logging
import time

import requests

log = logging.getLogger(__name__)

# OpenAI-compatible inference endpoint. Providers can reuse this shape even if
# the model is served locally; the caller only needs ``chat_completions``.
# Defaults chosen for local testing only, never committed secrets.
_DEFAULT_TIMEOUT = 30

# Z.ai's OpenAI-compatible surface lives under /paas/v4 and ends at
# /chat/completions, unlike Ollama's /v1/chat/completions.
_ZAI_BASE_URL = "https://api.z.ai/api/paas/v4"


def _default_base_url(provider):
    if provider == "zai":
        return _ZAI_BASE_URL
    return "http://localhost:11434"


def _default_chat_path(base_url, provider):
    explicit = _env_str("LLM_CHAT_PATH")
    if explicit:
        return "/" + explicit.strip("/")
    if provider == "zai" or "/paas/v4" in base_url:
        return "/chat/completions"
    return "/v1/chat/completions"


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
    """A thin chat-completions client for an OpenAI-compatible endpoint.

    The class name is kept for compatibility with existing callers and tests;
    it now serves both local Ollama and hosted providers such as Z.ai. The
    public method is still ``chat_completions(messages, ...)`` so the generator
    contract does not depend on the provider.
    """

    def __init__(
        self,
        base_url=None,
        model=None,
        api_key=None,
        timeout_seconds=_DEFAULT_TIMEOUT,
        provider=None,
        chat_path=None,
    ):
        self.provider = (
            provider or _env_str("LLM_PROVIDER") or "ollama"
        ).strip().lower()
        self.base_url = (
            base_url or _env_str("LLM_BASE_URL") or _default_base_url(self.provider)
        ).rstrip("/")
        self.model = model or _env_str("LLM_MODEL") or (
            "glm-4.7-flash" if self.provider == "zai" else "llama3.1"
        )
        self.api_key = api_key or _env_str("LLM_API_KEY")
        if not self.api_key and self.provider == "zai":
            self.api_key = _env_str("ZAI_API_KEY")
        self.timeout_seconds = timeout_seconds
        raw_timeout = _env_str("LLM_TIMEOUT_SECONDS")
        if raw_timeout and timeout_seconds == _DEFAULT_TIMEOUT:
            try:
                self.timeout_seconds = int(raw_timeout)
            except ValueError:
                log.warning("invalid LLM_TIMEOUT_SECONDS=%r; using %s", raw_timeout, timeout_seconds)

        # Compatibility: some local setups still configure a single OpenAI-style
        # base URL. Treat it as a drop-in if it is set explicitly.
        explicit_base = _env_str("OLLAMA_BASE_URL")
        if explicit_base and not base_url and not _env_str("LLM_BASE_URL"):
            self.base_url = explicit_base.rstrip("/")

        path = chat_path or _default_chat_path(self.base_url, self.provider)
        if self.base_url.endswith("/chat/completions"):
            self.chat_url = self.base_url
        else:
            self.chat_url = self.base_url + path

        if _env_bool("LLM_DEBUG"):
            log.info(
                "LLM client provider=%s base=%s model=%s key=set:%s timeout=%s",
                self.provider,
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

        # Z.ai Flash models default to thinking mode, which can consume the
        # entire token budget and leave ``content`` empty. Short commentary does
        # not need reasoning, so it is disabled by default for this provider.
        if self.provider == "zai":
            thinking = _env_str("LLM_THINKING") or "disabled"
            payload["thinking"] = {"type": thinking}

        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        url = self.chat_url
        started = time.time()
        resp = None

        # Free hosted tiers occasionally answer 429 or 5xx under load. One
        # short retry keeps a single blip from forcing the template fallback;
        # anything else (auth, bad request) fails immediately.
        retryable = {429, 500, 502, 503, 504}
        for attempt in range(2):
            try:
                resp = requests.post(
                    url,
                    json=payload,
                    headers=headers,
                    timeout=self.timeout_seconds,
                )
            except requests.RequestException as exc:
                if attempt == 0:
                    log.info("LLM request failed, retrying once: %s", type(exc).__name__)
                    time.sleep(1.5)
                    continue
                log.warning(
                    "LLM request failed for model %s: %s", self.model, exc
                )
                raise
            if resp.status_code in retryable and attempt == 0:
                log.info("LLM returned %s, retrying once", resp.status_code)
                time.sleep(1.5)
                continue
            break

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
            f"LocalLlmClient(provider={self.provider!r}, base={self.base_url!r},"
            f" model={self.model!r}, key=set:{bool(self.api_key)},"
            f" timeout={self.timeout_seconds})"
        )


def create_local_llm_client(provider=None):
    """Factory used by the generator; resolves the provider from config."""
    return LocalLlmClient(provider=provider)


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
