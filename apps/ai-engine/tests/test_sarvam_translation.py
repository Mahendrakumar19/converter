import json

import httpx
import pytest

from app.core.config import Settings
from app.services.translation.factory import TranslationProviderFactory
from app.services.translation.models import TranslationSegmentInput
from app.services.translation.provider import INDIAN_LANGUAGE_NAMES, TranslationProviderError
from app.services.translation.providers.sarvam_provider import (
    SARVAM_LANGUAGE_CODES,
    SarvamTranslationProvider,
)
from app.services.translation.service import validate_language_pair
from app.services.translation.validator import TranslationQualityValidator


def test_sarvam_language_catalog():
    assert len(INDIAN_LANGUAGE_NAMES) == 22
    assert set(SARVAM_LANGUAGE_CODES) == {"en", *INDIAN_LANGUAGE_NAMES}
    for language in INDIAN_LANGUAGE_NAMES:
        assert validate_language_pair("en", language) == ("en", language)


def test_sarvam_translates_each_target_segment_and_chunks_long_text(monkeypatch):
    requests = []

    def respond(request):
        assert request.url == "https://api.sarvam.ai/translate"
        assert request.headers["api-subscription-key"] == "test-key"
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"translated_text": "ନମସ୍କାର"})

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: client(
        transport=httpx.MockTransport(respond), **kwargs
    ))
    provider = TranslationProviderFactory.create(
        Settings(translation_provider="sarvam", sarvam_api_key="test-key")
    )
    segment = TranslationSegmentInput("seg-1", 7, "Hello " * 400, 3, 12)
    context = TranslationSegmentInput("seg-2", 8, "Context only", 12, 14)
    result = provider.translate_batch("en", "or", [segment], [], [context])

    assert result.translations == {7: "ନମସ୍କାର ନମସ୍କାର"}
    assert len(requests) == 2
    assert " ".join(body["input"] for body in requests) == segment.text.strip()
    for body in requests:
        assert len(body["input"]) <= 2_000
        assert body["source_language_code"] == "en-IN"
        assert body["target_language_code"] == "od-IN"
        assert body["model"] == "sarvam-translate:v1"


def test_sarvam_requires_key_and_rejects_unsupported_pairs():
    with pytest.raises(TranslationProviderError) as missing:
        SarvamTranslationProvider("")
    assert missing.value.error_code == "MISSING_PROVIDER_API_KEY"

    with pytest.raises(TranslationProviderError) as unsupported:
        SarvamTranslationProvider("test-key").translate_batch("fr", "hi", [], [], [])
    assert unsupported.value.error_code == "UNSUPPORTED_LANGUAGE_PAIR"
    assert not unsupported.value.retryable


@pytest.mark.parametrize("target,source,model", [
    ("hi", "auto", "mayura:v1"),
    ("ta", "hi-IN", "sarvam-translate:v1"),
    ("brx", "hi-IN", "sarvam-translate:v1"),
])
def test_sarvam_routes_hinglish_target(target, source, model, monkeypatch):
    segment = TranslationSegmentInput("seg-1", 0, "मैं तो पहले preview देख रहा था।", 0, 1)

    def respond(request):
        payload = json.loads(request.content)
        assert payload["input"] == segment.text
        assert payload["source_language_code"] == source
        assert payload["target_language_code"] == f"{target}-IN"
        assert payload["model"] == model
        assert payload["speaker_gender"] == "Male"
        if target == "hi":
            assert payload["output_script"] == "fully-native"
        return httpx.Response(200, json={"translated_text": "localized"})

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: client(
        transport=httpx.MockTransport(respond), **kwargs
    ))
    assert validate_language_pair("hinglish", target) == ("hinglish", target)
    provider = TranslationProviderFactory.create(
        Settings(sarvam_api_key="test"), provider_override="sarvam", model_override=model
    )
    result = provider.translate_batch("hinglish", target, [segment], [], [])
    assert provider.model_name == model
    assert result.translations == {0: "localized"}


def test_hinglish_preserves_acronym_when_translation_keeps_its_marker(monkeypatch):
    def respond(request):
        assert json.loads(request.content)["input"] == "देखिए, {{TERM_1}} का notification आया।"
        return httpx.Response(200, json={"translated_text": "{{TERM_1}} அறிவிப்பு வந்தது."})

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: client(
        transport=httpx.MockTransport(respond), **kwargs
    ))
    segment = TranslationSegmentInput("seg-1", 0, "देखिए, UPSI का notification आया।", 0, 1)
    result = SarvamTranslationProvider("test").translate_batch("hinglish", "ta", [segment], [], [])
    assert result.translations == {0: "UPSI அறிவிப்பு வந்தது."}


@pytest.mark.parametrize("language", ["ks", "sd", "ur"])
def test_perso_arabic_script_is_valid_for_applicable_languages(language):
    segment = TranslationSegmentInput("seg-1", 0, "Hello", 0, 1)
    status, issues, _, _ = TranslationQualityValidator().validate_segment(
        segment, "سلام", "en", language, {}
    )
    assert status != "FAILED"
    assert all(issue.code != "UNEXPECTED_SCRIPT_ARABIC" for issue in issues)
