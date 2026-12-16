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


class GeminiTranslationProvider(TranslationProvider):
    """Google Gemini generateContent JSON translation provider."""

    def __init__(self, api_key: str, model: str, timeout_seconds: int = 120) -> None:
        if not api_key or not api_key.strip():
            raise TranslationProviderError(
                "MISSING_PROVIDER_CREDENTIALS",
                "GEMINI_API_KEY is required when TRANSLATION_PROVIDER=gemini.",
                status_code=503,
                retryable=False,
            )
        self._api_key = api_key.strip()
        self._model = model
        self._timeout = timeout_seconds

    @property
    def provider_name(self) -> str:
        return "gemini"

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

        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self._model}:generateContent"
        )
        started = time.monotonic()
        try:
            with httpx.Client(timeout=self._timeout) as client:
                response = client.post(
                    url,
                    headers={
                        "x-goog-api-key": self._api_key,
                        "Content-Type": "application/json",
                    },
                    json={
                        "system_instruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                        "generationConfig": {
                            "temperature": 0.2,
                            "responseMimeType": "application/json",
                        },
                    },
                )
        except httpx.TimeoutException as exc:
            raise TranslationProviderError(
                "PROVIDER_TIMEOUT",
                "Gemini translation request timed out.",
                status_code=504,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise TranslationProviderError(
                "PROVIDER_NETWORK_ERROR",
                f"Gemini connection error: {exc}",
                status_code=502,
                retryable=True,
            ) from exc

        latency_ms = int((time.monotonic() - started) * 1000)

        if response.status_code == 429:
            raise TranslationProviderError(
                "PROVIDER_RATE_LIMITED",
                "Gemini translation rate limit exceeded.",
                status_code=429,
                retryable=True,
            )
        if response.status_code in (401, 403):
            raise TranslationProviderError(
                "PROVIDER_AUTH_FAILED",
                "Gemini rejected the configured API key.",
                status_code=401,
                retryable=False,
            )
        if response.status_code >= 400:
            raise TranslationProviderError(
                "PROVIDER_HTTP_ERROR",
                f"Gemini API error (HTTP {response.status_code}).",
                status_code=502,
                retryable=response.status_code >= 500,
            )

        data = response.json()
        candidates = data.get("candidates") or []
        parts = (
            candidates[0].get("content", {}).get("parts", [])
            if candidates
            else []
        )
        text = parts[0].get("text", "") if parts else ""
        usage = data.get("usageMetadata") or {}

        return ProviderBatchResult(
            translations=parse_batch_translation_json(text),
            input_tokens=int(usage.get("promptTokenCount") or 0),
            output_tokens=int(usage.get("candidatesTokenCount") or 0),
            latency_ms=latency_ms,
        )
