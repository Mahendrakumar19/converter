import time
import httpx
from app.services.translation.models import (
    GlossaryEntryInput,
    ProviderBatchResult,
    TranslationSegmentInput,
)
from app.services.translation.provider import (
    TranslationProvider,
    TranslationProviderError,
    build_translation_prompts,
    parse_batch_translation_json,
)


class OpenAITranslationProvider(TranslationProvider):
    """OpenAI Chat Completions JSON translation provider."""

    def __init__(self, api_key: str, model: str, timeout_seconds: int = 120) -> None:
        if not api_key or not api_key.strip():
            raise TranslationProviderError(
                "MISSING_PROVIDER_CREDENTIALS",
                "OPENAI_API_KEY is required when TRANSLATION_PROVIDER=openai.",
                status_code=503,
                retryable=False,
            )
        self._api_key = api_key.strip()
        self._model = model
        self._timeout = timeout_seconds

    @property
    def provider_name(self) -> str:
        return "openai"

    @property
    def model_name(self) -> str:
        return self._model

    def translate_batch(
        self,
        source_language: str,
        target_language: str,
        target_segments: list[TranslationSegmentInput],
        preceding_context: list[TranslationSegmentInput],
        following_context: list[TranslationSegmentInput],
        glossary: dict[str, str] | None = None,
        glossary_entries: list[GlossaryEntryInput] | None = None,
    ) -> ProviderBatchResult:
        system_prompt, user_prompt = build_translation_prompts(
            source_language,
            target_language,
            target_segments,
            preceding_context,
            following_context,
            glossary,
            glossary_entries,
        )

        started = time.monotonic()
        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={
                        "Authorization": f"Bearer {self._api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": self._model,
                        "temperature": 0.2,
                        "response_format": {"type": "json_object"},
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
        except httpx.TimeoutException as exc:
            raise TranslationProviderError(
                "PROVIDER_TIMEOUT",
                "OpenAI translation request timed out.",
                status_code=504,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise TranslationProviderError(
                "PROVIDER_NETWORK_ERROR",
                f"OpenAI connection error: {exc}",
                status_code=502,
                retryable=True,
            ) from exc

        latency_ms = int((time.monotonic() - started) * 1000)

        if response.status_code == 429:
            raise TranslationProviderError(
                "PROVIDER_RATE_LIMITED",
                "OpenAI translation rate limit exceeded.",
                status_code=429,
                retryable=True,
            )
        if response.status_code in (401, 403):
            raise TranslationProviderError(
                "PROVIDER_AUTH_FAILED",
                "OpenAI rejected the configured API credentials.",
                status_code=401,
                retryable=False,
            )
        if response.status_code >= 400:
            raise TranslationProviderError(
                "PROVIDER_HTTP_ERROR",
                f"OpenAI API error (HTTP {response.status_code}).",
                status_code=502,
                retryable=response.status_code >= 500,
            )

        data = response.json()
        choices = data.get("choices") or []
        content = choices[0]["message"]["content"] if choices else ""
        usage = data.get("usage") or {}

        return ProviderBatchResult(
            translations=parse_batch_translation_json(content),
            input_tokens=int(usage.get("prompt_tokens") or 0),
            output_tokens=int(usage.get("completion_tokens") or 0),
            latency_ms=latency_ms,
        )
