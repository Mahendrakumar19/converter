import json
import logging
import time
from fastapi.testclient import TestClient
import pytest
from app.core.config import get_settings
from app.core.logging import JsonLogFormatter, redact_secrets, request_id_ctx
from app.main import app
from app.services.translation.models import (
    GlossaryEntryInput,
    TranslationSegmentInput,
)
from app.services.translation.provider import build_translation_prompts
from app.services.translation.validator import TranslationQualityValidator


def test_internal_auth_fails_closed_outside_test_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "")
    get_settings.cache_clear()
    client = TestClient(app)

    res = client.post(
        "/internal/translation/jobs",
        json={
            "jobId": "tx-fail-closed",
            "organizationId": "org-1",
            "sourceTranscriptId": "tr-1",
            "sourceLanguage": "en",
            "targetLanguage": "hi",
            "segments": [
                {
                    "sourceTranscriptSegmentId": "s0",
                    "segmentIndex": 0,
                    "text": "Hello",
                    "startTime": 0.0,
                    "endTime": 1.0,
                }
            ],
        },
    )
    assert res.status_code == 503
    assert res.json()["detail"]["errorCode"] == "INTERNAL_AUTH_NOT_CONFIGURED"

    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "prod-secret-token")
    get_settings.cache_clear()

    bad_res = client.post(
        "/internal/translation/jobs",
        headers={"X-Internal-Token": "wrong-token"},
        json={
            "jobId": "tx-bad-token",
            "organizationId": "org-1",
            "sourceTranscriptId": "tr-1",
            "sourceLanguage": "en",
            "targetLanguage": "hi",
            "segments": [
                {
                    "sourceTranscriptSegmentId": "s0",
                    "segmentIndex": 0,
                    "text": "Hello",
                    "startTime": 0.0,
                    "endTime": 1.0,
                }
            ],
        },
    )
    assert bad_res.status_code == 401
    assert bad_res.json()["detail"]["errorCode"] == "INVALID_INTERNAL_TOKEN"


def test_quality_validator_catches_hangul_and_unexpected_scripts() -> None:
    validator = TranslationQualityValidator()
    seg = TranslationSegmentInput("s0", 0, "Welcome to our studio.", 0.0, 2.0)

    # Exact regression case from Phase 4 qwen2.5:3b run: stray Korean Hangul character
    status, issues, _, err = validator.validate_segment(
        seg, "हमारे स्टूडियो में आउडी우 स्वागत है", "en", "hi", {}
    )
    assert status == "FAILED"
    assert err is not None
    assert any(i.severity == "ERROR" and i.code == "UNEXPECTED_SCRIPT_HANGUL" for i in issues)

    # Cyrillic leak check
    status_cyr, issues_cyr, _, _ = validator.validate_segment(
        seg, "नमस्ते мир", "en", "hi", {}
    )
    assert status_cyr == "FAILED"
    assert any(i.code == "UNEXPECTED_SCRIPT_CYRILLIC" for i in issues_cyr)


def test_quality_validator_allows_natural_mixed_hindi_english_terms() -> None:
    validator = TranslationQualityValidator()
    seg = TranslationSegmentInput(
        "s1", 1, "PostgreSQL and Next.js power our platform.", 2.0, 5.0
    )

    status, issues, _, err = validator.validate_segment(
        seg,
        "PostgreSQL और Next.js हमारे प्लेटफॉर्म को चलाते हैं।",
        "en",
        "hi",
        {},
    )
    assert status == "COMPLETED"
    assert err is None
    assert any(i.severity == "INFO" and i.code == "MIXED_HINDI_ENGLISH_TERMS" for i in issues)


def test_quality_validator_placeholders_duplicates_and_markup() -> None:
    validator = TranslationQualityValidator(max_length_ratio=3.5)
    seen: dict[str, str] = {}

    seg0 = TranslationSegmentInput(
        "s0", 0, "Welcome {username} to the first cloud session today.", 0.0, 3.0
    )
    st0, iss0, _, _ = validator.validate_segment(
        seg0, "पहले क्लाउड सत्र में आपका स्वागत है।", "en", "hi", seen
    )
    assert st0 == "FAILED"
    assert any(i.severity == "ERROR" and i.code == "BROKEN_PLACEHOLDERS" for i in iss0)

    seg1 = TranslationSegmentInput(
        "s1", 1, "Today we will inspect the translation quality engine.", 3.0, 6.0
    )
    st1, iss1, _, _ = validator.validate_segment(
        seg1, "<script>आज हम गुणवत्ता</script> की जांच करेंगे।", "en", "hi", seen
    )
    assert st1 == "FLAGGED"
    assert any(i.severity == "WARNING" and i.code == "UNEXPECTED_MARKUP" for i in iss1)

    seg2 = TranslationSegmentInput(
        "s2", 2, "This sentence is completely different from before.", 6.0, 9.0
    )
    st2, iss2, _, _ = validator.validate_segment(
        seg2, "<script>आज हम गुणवत्ता</script> की जांच करेंगे।", "en", "hi", seen
    )
    assert st2 == "FLAGGED"
    assert any(i.severity == "WARNING" and i.code == "DUPLICATE_TRANSLATION_OUTPUT" for i in iss2)


def test_glossary_entries_injected_into_translation_prompts() -> None:
    sys_prompt, _ = build_translation_prompts(
        source_language="en",
        target_language="hi",
        target_segments=[
            TranslationSegmentInput("s0", 0, "Cloud Computing runs on PostgreSQL.", 0.0, 2.0)
        ],
        preceding_context=[],
        following_context=[],
        glossary_entries=[
            GlossaryEntryInput(
                source_term="Cloud Computing",
                preferred_term="क्लाउड कंप्यूटिंग",
                do_not_translate=False,
                context="Technical term",
            ),
            GlossaryEntryInput(
                source_term="PostgreSQL",
                preferred_term="PostgreSQL",
                do_not_translate=True,
            ),
        ],
    )
    assert "Cloud Computing => prefer 'क्लाउड कंप्यूटिंग' [Technical term]" in sys_prompt
    assert "PostgreSQL => KEEP EXACTLY AS 'PostgreSQL' (do not translate)" in sys_prompt


def test_structured_logging_redacts_secrets_and_propagates_request_id() -> None:
    redacted = redact_secrets("Auth Bearer eyJhbGciOiJIUzI1NiJ9 and sk-secretkey12345678")
    assert "eyJhbGciOiJIUzI1NiJ9" not in redacted
    assert "sk-secretkey12345678" not in redacted
    assert "[REDACTED]" in redacted

    token = request_id_ctx.set("req-hardening-123")
    try:
        formatter = JsonLogFormatter()
        record = logging.LogRecord(
            name="test.logger",
            level=logging.INFO,
            pathname="test.py",
            lineno=1,
            msg="Call with sk-secretkey12345678",
            args=(),
            exc_info=None,
        )
        parsed = json.loads(formatter.format(record))
        assert parsed["requestId"] == "req-hardening-123"
        assert parsed["service"] == "ai-engine"
        assert "sk-secretkey12345678" not in parsed["message"]
    finally:
        request_id_ctx.reset(token)


def test_internal_translation_glossary_and_validation_summary_e2e(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TRANSLATION_PROVIDER", "mock")
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "test-internal-tok")
    get_settings.cache_clear()
    client = TestClient(app)

    res = client.post(
        "/internal/translation/jobs",
        headers={
            "X-Internal-Token": "test-internal-tok",
            "X-Request-ID": "req-glossary-check",
        },
        json={
            "jobId": "tx-glossary-1",
            "organizationId": "org-1",
            "sourceTranscriptId": "tr-1",
            "sourceLanguage": "en",
            "targetLanguage": "hi",
            "glossaryEntries": [
                {
                    "sourceTerm": "PostgreSQL",
                    "preferredTerm": "PostgreSQL",
                    "doNotTranslate": True,
                    "caseSensitive": True,
                }
            ],
            "segments": [
                {
                    "sourceTranscriptSegmentId": "s0",
                    "segmentIndex": 0,
                    "text": "Hello PostgreSQL world.",
                    "startTime": 0.0,
                    "endTime": 2.0,
                }
            ],
        },
    )
    assert res.status_code == 202
    assert res.headers.get("X-Request-ID") == "req-glossary-check"

    for _ in range(30):
        st = client.get(
            "/internal/translation/jobs/tx-glossary-1",
            headers={"X-Internal-Token": "test-internal-tok"},
        ).json()
        if st["status"] in ("COMPLETED", "FAILED"):
            break
        time.sleep(0.05)

    assert st["status"] == "COMPLETED"
    result = client.get(
        "/internal/translation/jobs/tx-glossary-1/result",
        headers={"X-Internal-Token": "test-internal-tok"},
    ).json()
    assert "validationSummary" in result
    assert result["validationSummary"]["validator"] == "deterministic-validator-v1"
    assert len(result["segments"][0]["validationIssues"]) >= 1
