import pytest
from fastapi import HTTPException

from app.api import internal_reviewed_dubbing as dubbing
from app.api.internal_reviewed_dubbing import Cue, RATE, _fit_cue
from app.core.config import Settings


def test_fit_uses_pause_without_speeding_up():
    cue = Cue(start=1, end=2, text="one")
    assert _fit_cue(cue, int(1.5 * RATE), 0, 3) == (RATE, int(2.5 * RATE), 1)


def test_fit_extends_overflow_and_moves_following_cue_without_overlap():
    first = Cue(start=0, end=1, max_end=1, text="one")
    _, end, speed = _fit_cue(first, 3 * RATE, 0, 1)
    assert speed == pytest.approx(1.15, abs=0.0001)
    assert end > 2.5 * RATE
    second = Cue(start=1, end=2, text="two")
    start, next_end, next_speed = _fit_cue(second, RATE, end, 2)
    assert start == end + RATE // 10
    assert next_end > start
    assert next_speed <= 1.15


def test_fit_keeps_original_slot_for_shorter_speech():
    cue = Cue(start=1, end=3, text="one")
    assert _fit_cue(cue, RATE, 0, 4) == (RATE, 3 * RATE, 1)


def test_reviewed_dub_fallback_retries_the_whole_script(monkeypatch):
    calls = []
    cues = [Cue(start=0, end=1, text="one"), Cue(start=1, end=2, text="two")]

    def elevenlabs(script, language, reference, settings):
        calls.append("elevenlabs")
        raise HTTPException(502, "ElevenLabs rejected segment 2.")

    def sarvam(script, language, reference, settings):
        calls.append("sarvam")
        assert script == cues
        return [b"first", b"second"]

    monkeypatch.setattr(dubbing, "_synthesize_elevenlabs", elevenlabs)
    monkeypatch.setattr(dubbing, "_synthesize_sarvam", sarvam)
    settings = Settings(elevenlabs_api_key="test", sarvam_api_key="test", reviewed_dubbing_provider="auto")
    assert dubbing._synthesize_with_fallback(cues, "as-IN", b"reference", settings) == [b"first", b"second"]
    assert calls == ["elevenlabs", "sarvam"]


def test_resolve_providers_auto_and_explicit():
    from app.api.internal_reviewed_dubbing import _resolve_providers
    from app.core.config import Settings

    both = Settings(elevenlabs_api_key="el-key", sarvam_api_key="sv-key", reviewed_dubbing_provider="auto")
    assert _resolve_providers(both) == ["elevenlabs", "sarvam"]

    only_sarvam = Settings(elevenlabs_api_key="", sarvam_api_key="sv-key", reviewed_dubbing_provider="auto")
    assert _resolve_providers(only_sarvam) == ["sarvam"]

    forced = Settings(elevenlabs_api_key="el-key", sarvam_api_key="sv-key", reviewed_dubbing_provider="sarvam")
    assert _resolve_providers(forced) == ["sarvam"]


def test_synthesize_falls_back_from_elevenlabs_to_sarvam(monkeypatch):
    from fastapi import HTTPException
    from app.api import internal_reviewed_dubbing as mod
    from app.core.config import Settings

    def fail_elevenlabs(*args, **kwargs):
        raise HTTPException(502, "ElevenLabs quota exceeded")

    def ok_sarvam(*args, **kwargs):
        return [b"sarvam-audio"]

    monkeypatch.setattr(mod, "_synthesize_elevenlabs", fail_elevenlabs)
    monkeypatch.setattr(mod, "_synthesize_sarvam", ok_sarvam)

    settings = Settings(elevenlabs_api_key="el-key", sarvam_api_key="sv-key", reviewed_dubbing_provider="auto")
    result = mod._synthesize_with_fallback([Cue(start=0, end=1, text="hello")], "mr-IN", b"ref", settings)
    assert result == [b"sarvam-audio"]
