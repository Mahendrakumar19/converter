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


class OllamaTranslationProvider(TranslationProvider):
    """Local Ollama LLM chat provider using structured JSON output."""

    def __init__(
        self,
        base_url: str,
        model: str,
        timeout_seconds: int = 120,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model
        self._timeout = timeout_seconds

    @property
    def provider_name(self) -> str:
        return "ollama"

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
                    f"{self._base_url}/api/chat",
                    json={
                        "model": self._model,
                        "stream": False,
                        "format": "json",
                        "options": {"temperature": 0.15},
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
        except httpx.TimeoutException as exc:
            raise TranslationProviderError(
                "PROVIDER_TIMEOUT",
                "Local Ollama translation request timed out.",
                status_code=504,
                retryable=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise TranslationProviderError(
                "PROVIDER_UNAVAILABLE",
                f"Ollama service unreachable at {self._base_url}: {exc}",
                status_code=503,
                retryable=True,
            ) from exc

        latency_ms = int((time.monotonic() - started) * 1000)

        if response.status_code == 404:
            raise TranslationProviderError(
                "MODEL_NOT_FOUND",
                f"Ollama model '{self._model}' is not installed locally.",
                status_code=404,
                retryable=False,
            )
        if response.status_code >= 400:
            raise TranslationProviderError(
                "PROVIDER_HTTP_ERROR",
                f"Ollama API returned HTTP {response.status_code}.",
                status_code=502,
                retryable=response.status_code >= 500,
            )

        data = response.json()
        message = data.get("message") or {}
        content = str(message.get("content") or "")

        return ProviderBatchResult(
            translations=parse_batch_translation_json(content),
            input_tokens=int(data.get("prompt_eval_count") or 0),
            output_tokens=int(data.get("eval_count") or 0),
            latency_ms=latency_ms,
        )
