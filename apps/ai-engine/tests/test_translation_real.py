import re
import httpx
import pytest
from app.core.config import Settings
from app.services.translation.factory import TranslationProviderFactory
from app.services.translation.models import (
    TranslationConfiguration,
    TranslationRequest,
    TranslationSegmentInput,
)
from app.services.translation.service import TranslationService


def _ollama_available(base_url: str, model: str) -> bool:
    try:
        r = httpx.get(f"{base_url.rstrip('/')}/api/tags", timeout=2.0)
        if r.status_code != 200:
            return False
        names = [m.get("name", "") for m in r.json().get("models", [])]
        return any(model in n for n in names)
    except Exception:
        return False


def test_real_ollama_english_to_hindi_translation() -> None:
    """Real non-mocked translation test using local Ollama qwen2.5:3b."""
    settings = Settings(
        translation_provider="ollama",
        translation_model="qwen2.5:3b",
        ollama_base_url="http://127.0.0.1:11434",
        translation_timeout_seconds=120,
        translation_batch_size=3,
        translation_context_window=1,
    )

    if not _ollama_available(settings.ollama_base_url, settings.translation_model):
        pytest.skip("Local Ollama qwen2.5:3b not running.")

    provider = TranslationProviderFactory.create(settings)
    service = TranslationService(
        provider=provider,
        config=TranslationConfiguration(
            provider=provider.provider_name,
            model=provider.model_name,
            timeout_seconds=settings.translation_timeout_seconds,
            max_retries=2,
            batch_size=3,
            context_window=1,
        ),
    )

    req = TranslationRequest(
        job_id="real-ollama-hi-test",
        organization_id="org-test",
        source_language="en",
        target_language="hi",
        segments=[
            TranslationSegmentInput(
                source_transcript_segment_id="s0",
                segment_index=0,
                text="Welcome to our enterprise video localization platform.",
                start_time=0.0,
                end_time=3.36,
            ),
            TranslationSegmentInput(
                source_transcript_segment_id="s1",
                segment_index=1,
                text="PostgreSQL stores every transcript segment securely.",
                start_time=3.5,
                end_time=7.2,
            ),
        ],
    )

    result = service.translate(req)

    assert result.provider == "ollama"
    assert result.model == "qwen2.5:3b"
    assert result.total_segments == 2
    assert result.failed_segments == 0
    assert result.segments[0].start_time == 0.0
    assert result.segments[0].end_time == 3.36
    assert re.search(r"[\u0900-\u097F]", result.segments[0].translated_text)
    assert re.search(r"[\u0900-\u097F]", result.segments[1].translated_text)
