import wave

import httpx

from app.core.config import Settings
from app.services.hinglish_transcriber import transcribe_hinglish


def test_hinglish_preserves_mixed_words_and_offsets_multiple_windows(tmp_path, monkeypatch):
    audio_path = tmp_path / "sample.wav"
    with wave.open(str(audio_path), "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        audio.writeframes(bytes(32_000 * 31))

    requests = []

    def respond(request):
        requests.append(request.content)
        return httpx.Response(200, json={
            "transcript": "पहले preview देखिए।",
            "words": [
                {"text": "पहले", "start": 0.1, "end": 0.2},
                {"text": "preview", "start": 0.2, "end": 0.4},
                {"text": "देखिए।", "start": 0.4, "end": 0.8},
            ],
        })

    client = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: client(
        transport=httpx.MockTransport(respond), **kwargs
    ))
    progress = []
    result = transcribe_hinglish(
        audio_path, Settings(sarvam_api_key="test"), lambda _: None, progress.append
    )
    assert len(requests) == 2
    assert all(b"codemix" in request and b"saaras:v4" in request for request in requests)
    assert result.detected_language == "hinglish"
    assert result.full_text == "पहले preview देखिए। पहले preview देखिए।"
    assert result.segments[1].segment_index == 1
    assert 24 < result.segments[1].start_time < 28
    assert result.segments[1].words[1].word == "preview"
    assert result.segments[1].words[1].probability is None
    assert 0 < progress[0] < progress[1] == 100
