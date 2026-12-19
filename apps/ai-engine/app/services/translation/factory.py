from app.core.config import Settings
from app.services.translation.provider import (
    TranslationProvider,
    TranslationProviderError,
)
from app.services.translation.providers.gemini_provider import (
    GeminiTranslationProvider,
)
from app.services.translation.providers.mock_provider import MockTranslationProvider
from app.services.translation.providers.ollama_provider import (
    OllamaTranslationProvider,
)
from app.services.translation.providers.openai_provider import (
    OpenAITranslationProvider,
)
from app.services.translation.providers.sarvam_provider import SarvamTranslationProvider


class TranslationProviderFactory:
    """Instantiates configured translation providers without leaking vendor details."""

    @staticmethod
    def create(
        settings: Settings,
        provider_override: str | None = None,
        model_override: str | None = None,
    ) -> TranslationProvider:
        provider_name = (provider_override or settings.translation_provider).strip().lower()
        model_name = (model_override or settings.translation_model).strip()
        timeout = settings.translation_timeout_seconds

        if provider_name == "openai":
            return OpenAITranslationProvider(
                api_key=settings.openai_api_key,
                model=model_name or "gpt-4o-mini",
                timeout_seconds=timeout,
            )

        if provider_name == "gemini":
            return GeminiTranslationProvider(
                api_key=settings.gemini_api_key,
                model=model_name or "gemini-2.5-flash",
                timeout_seconds=timeout,
            )

        if provider_name == "sarvam":
            return SarvamTranslationProvider(
                api_key=settings.sarvam_api_key,
                timeout_seconds=timeout,
                model=model_name if model_name == "mayura:v1" else "sarvam-translate:v1",
            )

        if provider_name == "ollama":
            return OllamaTranslationProvider(
                base_url=settings.ollama_base_url,
                model=model_name or "qwen2.5:3b",
                timeout_seconds=timeout,
            )

        if provider_name == "mock":
            return MockTranslationProvider(model=model_name or "mock-deterministic-v1")

        raise TranslationProviderError(
            "UNSUPPORTED_TRANSLATION_PROVIDER",
            f"Unsupported TRANSLATION_PROVIDER '{provider_name}'. Supported: ollama, openai, gemini, sarvam, mock.",
            status_code=400,
            retryable=False,
        )
