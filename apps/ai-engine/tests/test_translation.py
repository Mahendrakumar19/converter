import json
import time
from unittest.mock import MagicMock, patch
import httpx
import pytest
from fastapi.testclient import TestClient
from app.core.config import Settings, get_settings
from app.main import app
from app.services.translation.factory import TranslationProviderFactory
from app.services.translation.models import (
    ProviderBatchResult,
    TranslationConfiguration,
    TranslationRequest,
    TranslationSegmentInput,
)
from app.services.translation.provider import (
    TranslationProvider,
    TranslationProviderError,
    parse_batch_translation_json,
)
from app.services.translation.providers.gemini_provider import (
    GeminiTranslationProvider,
)
from app.services.translation.providers.mock_provider import MockTranslationProvider
from app.services.translation.providers.openai_provider import (
    OpenAITranslationProvider,
)
from app.services.translation.service import (
    TranslationService,
    validate_language_pair,
)


def _sample_segments() -> list[TranslationSegmentInput]:
    return [
        TranslationSegmentInput(
            source_transcript_segment_id="seg-0",
            segment_index=0,
            text="Welcome to our enterprise video localization platform.",
            start_time=0.0,
            end_time=3.36,
        ),
        TranslationSegmentInput(
            source_transcript_segment_id="seg-1",
            segment_index=1,
            text="Today we test Hindi dubbing quality.",
            start_time=4.48,
            end_time=8.12,
        ),
        TranslationSegmentInput(
            source_transcript_segment_id="seg-2",
            segment_index=2,
            text="PostgreSQL stores every segment safely.",
            start_time=8.5,
            end_time=12.0,
        ),
    ]


def test_translation_internal_auth_required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "secret-token")
    get_settings.cache_clear()
    client = TestClient(app)

    res = client.post(
        "/internal/translation/jobs",
        json={
            "jobId": "tx-1",
            "organizationId": "org-1",
            "sourceTranscriptId": "tr-1",
            "sourceLanguage": "en",
            "targetLanguage": "hi",
            "segments": [
                {
                    "sourceTranscriptSegmentId": "seg-0",
                    "segmentIndex": 0,
                    "text": "Hello",
                    "startTime": 0.0,
                    "endTime": 1.0,
                }
            ],
        },
    )
    assert res.status_code == 401
    get_settings.cache_clear()


def test_provider_factory_and_missing_credentials() -> None:
    settings_openai = Settings(translation_provider="openai", openai_api_key="")
    with pytest.raises(TranslationProviderError) as exc_openai:
        TranslationProviderFactory.create(settings_openai)
    assert exc_openai.value.error_code == "MISSING_PROVIDER_CREDENTIALS"
    assert exc_openai.value.retryable is False

    settings_gemini = Settings(translation_provider="gemini", gemini_api_key="")
    with pytest.raises(TranslationProviderError) as exc_gemini:
        TranslationProviderFactory.create(settings_gemini)
    assert exc_gemini.value.error_code == "MISSING_PROVIDER_CREDENTIALS"

    settings_mock = Settings(translation_provider="mock")
    provider = TranslationProviderFactory.create(settings_mock)
    assert isinstance(provider, MockTranslationProvider)
    assert provider.provider_name == "mock"


def test_language_pair_validation() -> None:
    assert validate_language_pair("EN", "HI") == ("en", "hi")

    with pytest.raises(TranslationProviderError) as exc_unsupported:
        validate_language_pair("en", "xx")
    assert exc_unsupported.value.error_code == "UNSUPPORTED_TARGET_LANGUAGE"

    with pytest.raises(TranslationProviderError) as exc_same:
        validate_language_pair("hi", "hi")
    assert exc_same.value.error_code == "SAME_SOURCE_AND_TARGET_LANGUAGE"


def test_parse_batch_translation_json_handles_fences_and_malformed() -> None:
    fenced = '```json\n{"translations": [{"segmentIndex": 0, "translatedText": "नमस्ते"}]}\n```'
    assert parse_batch_translation_json(fenced) == {0: "नमस्ते"}

    with pytest.raises(TranslationProviderError) as exc:
        parse_batch_translation_json("not valid json at all")
    assert exc.value.error_code == "MALFORMED_PROVIDER_RESPONSE"


def test_context_window_batching_preserves_order_and_timestamps() -> None:
    seen_calls: list[tuple[list[int], list[int], list[int]]] = []

    class ContextRecordingProvider(TranslationProvider):
        provider_name = "test-provider"
        model_name = "test-model"

        def translate_batch(
            self,
            source_language,
            target_language,
            target_segments,
            preceding_context,
            following_context,
            glossary=None,
        ):
            seen_calls.append(
                (
                    [s.segment_index for s in preceding_context],
                    [s.segment_index for s in target_segments],
                    [s.segment_index for s in following_context],
                )
            )
            return ProviderBatchResult(
                translations={
                    s.segment_index: f"हिंदी अनुवाद {s.segment_index}"
                    for s in target_segments
                },
                input_tokens=10,
                output_tokens=12,
                latency_ms=5,
            )

    service = TranslationService(
        provider=ContextRecordingProvider(),
        config=TranslationConfiguration(
            provider="test-provider",
            model="test-model",
            batch_size=2,
            context_window=1,
            max_retries=1,
        ),
    )

    # Pass segments out of order to verify ordering preservation
    segs = _sample_segments()
    reversed_segs = [segs[2], segs[0], segs[1]]

    response = service.translate(
        TranslationRequest(
            job_id="j1",
            organization_id="o1",
            source_language="en",
            target_language="hi",
            segments=reversed_segs,
        )
    )

    assert seen_calls == [
        ([], [0, 1], [2]),
        ([1], [2], []),
    ]
    assert [s.segment_index for s in response.segments] == [0, 1, 2]
    assert response.segments[0].start_time == 0.0
    assert response.segments[0].end_time == 3.36
    assert response.segments[2].start_time == 8.5
    assert response.completed_segments == 3
    assert response.failed_segments == 0


def test_missing_and_empty_and_non_devanagari_handling() -> None:
    class PartialProvider(TranslationProvider):
        provider_name = "partial"
        model_name = "m1"

        def translate_batch(
            self,
            source_language,
            target_language,
            target_segments,
            preceding_context,
            following_context,
            glossary=None,
        ):
            # Omit segment 2, return Latin script for segment 1, empty for 0 fallback
            out = {}
            for s in target_segments:
                if s.segment_index == 0:
                    out[0] = "   "
                elif s.segment_index == 1:
                    out[1] = "Latin script only warning"
            return ProviderBatchResult(translations=out)

    service = TranslationService(
        provider=PartialProvider(),
        config=TranslationConfiguration(
            provider="partial",
            model="m1",
            batch_size=5,
            context_window=1,
            max_retries=1,
        ),
    )

    res = service.translate(
        TranslationRequest(
            job_id="j2",
            organization_id="o1",
            source_language="en",
            target_language="hi",
            segments=_sample_segments(),
        )
    )

    assert res.total_segments == 3
    assert res.segments[0].status == "FAILED"
    assert "MISSING_SEGMENT_OUTPUT" in res.segments[0].warnings
    assert res.segments[1].status == "FLAGGED"
    assert any("NO_DEVANAGARI_SCRIPT" in w for w in res.segments[1].warnings)
    assert res.segments[2].status == "FAILED"
    assert res.failed_segments == 2
    assert res.completed_segments == 1


def test_openai_and_gemini_timeout_and_rate_limit_handling() -> None:
    openai = OpenAITranslationProvider(api_key="sk-test", model="gpt-4o-mini")
    gemini = GeminiTranslationProvider(api_key="gm-test", model="gemini-2.5-flash")
    seg = _sample_segments()[:1]

    with patch("httpx.Client.post", side_effect=httpx.ReadTimeout("timeout")):
        with pytest.raises(TranslationProviderError) as exc_to:
            openai.translate_batch("en", "hi", seg, [], [])
        assert exc_to.value.error_code == "PROVIDER_TIMEOUT"
        assert exc_to.value.retryable is True

    rate_resp = httpx.Response(429, json={"error": "rate limit"})
    with patch("httpx.Client.post", return_value=rate_resp):
        with pytest.raises(TranslationProviderError) as exc_rl:
            gemini.translate_batch("en", "hi", seg, [], [])
        assert exc_rl.value.error_code == "PROVIDER_RATE_LIMITED"
        assert exc_rl.value.retryable is True


def test_internal_translation_endpoints_lifecycle(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "")
    monkeypatch.setenv("TRANSLATION_PROVIDER", "mock")
    monkeypatch.setenv("TRANSLATION_MODEL", "mock-v1")
    get_settings.cache_clear()
    client = TestClient(app)

    try:
        res = client.post(
            "/internal/translation/jobs",
            json={
                "jobId": "tx-unit-1",
                "organizationId": "org-1",
                "sourceTranscriptId": "tr-1",
                "sourceLanguage": "en",
                "targetLanguage": "hi",
                "segments": [
                    {
                        "sourceTranscriptSegmentId": "s0",
                        "segmentIndex": 0,
                        "text": "Hello world",
                        "startTime": 0.0,
                        "endTime": 1.5,
                    }
                ],
            },
        )
        assert res.status_code == 202

        for _ in range(30):
            st = client.get("/internal/translation/jobs/tx-unit-1").json()
            if st["status"] in ("COMPLETED", "FAILED"):
                break
            time.sleep(0.05)

        assert st["status"] == "COMPLETED"
        result = client.get("/internal/translation/jobs/tx-unit-1/result").json()
        assert result["provider"] == "mock"
        assert result["segments"][0]["translatedText"] == "[hi] Hello world"
        assert result["segments"][0]["startTime"] == 0.0
    finally:
        get_settings.cache_clear()
