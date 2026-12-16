from app.services.translation.models import (
    GlossaryEntryInput,
    ProviderBatchResult,
    TranslationSegmentInput,
)
from app.services.translation.provider import TranslationProvider


class MockTranslationProvider(TranslationProvider):
    """Deterministic test-only provider; never use for production or real verification."""

    def __init__(self, model: str = "mock-deterministic-v1") -> None:
        self._model = model

    @property
    def provider_name(self) -> str:
        return "mock"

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
        translations = {
            seg.segment_index: f"[{target_language}] {seg.text}"
            for seg in target_segments
        }
        return ProviderBatchResult(
            translations=translations,
            input_tokens=sum(len(s.text.split()) for s in target_segments),
            output_tokens=sum(len(v.split()) for v in translations.values()),
            latency_ms=1,
        )
