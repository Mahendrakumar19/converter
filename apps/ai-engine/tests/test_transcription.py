import struct
import time
import wave
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
import pytest
from fastapi.testclient import TestClient
from app.core.config import Settings, get_settings
from app.main import app
from app.services.whisper_transcriber import (
    TranscriptionError,
    WhisperModelManager,
    transcribe_audio_file,
    validate_audio_for_transcription,
)


def _create_pcm_wav(path: Path, duration_sec: float = 1.0, sample_rate: int = 16000) -> None:
    num_samples = int(duration_sec * sample_rate)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack("<" + "h" * num_samples, *([0] * num_samples)))


def _make_settings(tmp_path: Path, **overrides: object) -> Settings:
    defaults = {
        "ai_engine_internal_token": "test-internal-secret",
        "temp_work_dir": str(tmp_path / "tmp"),
        "whisper_model_cache_dir": str(tmp_path / "models"),
        "whisper_model_size": "tiny",
        "whisper_device": "cpu",
        "whisper_compute_type": "int8",
        "max_transcription_audio_duration_seconds": 3600.0,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def test_transcription_internal_auth_required(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "secret-token")
    get_settings.cache_clear()
    client = TestClient(app)

    res = client.post(
        "/internal/transcription/jobs",
        json={
            "jobId": "job-1",
            "mediaAssetId": "m-1",
            "audioStorageKey": "organizations/o/projects/p/extracted-audio/a.wav",
            "organizationId": "o-1",
        },
    )
    assert res.status_code == 401
    get_settings.cache_clear()


def test_audio_validation_rejects_empty_and_corrupted_and_unsupported(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)

    empty_wav = tmp_path / "empty.wav"
    empty_wav.write_bytes(b"RIFF" + b"\x00" * 40)
    with pytest.raises(TranscriptionError) as exc_empty:
        validate_audio_for_transcription(empty_wav, settings)
    assert exc_empty.value.error_code == "EMPTY_AUDIO_FILE"

    unsupported = tmp_path / "notes.mp3"
    unsupported.write_bytes(b"ID3" + b"\x00" * 100)
    with pytest.raises(TranscriptionError) as exc_fmt:
        validate_audio_for_transcription(unsupported, settings)
    assert exc_fmt.value.error_code == "UNSUPPORTED_AUDIO_FORMAT"

    corrupted = tmp_path / "corrupt.wav"
    corrupted.write_bytes(b"RIFF\x24\x00\x00\x00WAVEjunkdata" + b"\x00" * 60)
    with pytest.raises(TranscriptionError) as exc_corrupt:
        validate_audio_for_transcription(corrupted, settings)
    assert exc_corrupt.value.error_code == "CORRUPTED_AUDIO_FILE"


def test_model_manager_refuses_silent_cuda_fallback(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path, whisper_device="cuda")
    manager = WhisperModelManager()

    with patch("ctranslate2.get_cuda_device_count", return_value=0):
        with pytest.raises(TranscriptionError) as exc:
            manager.resolve_execution_device(settings)

    assert exc.value.error_code == "CUDA_DEVICE_UNAVAILABLE"


def test_model_manager_reuses_loaded_instance_and_handles_init_error(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    manager = WhisperModelManager()
    fake_model = MagicMock()

    with patch("faster_whisper.WhisperModel", return_value=fake_model) as ctor:
        m1, dev1, comp1 = manager.get_model(settings)
        m2, dev2, comp2 = manager.get_model(settings)

    assert m1 is fake_model and m2 is fake_model
    assert dev1 == "cpu" and comp1 == "int8"
    assert dev2 == "cpu" and comp2 == "int8"
    ctor.assert_called_once()

    failing_manager = WhisperModelManager()
    with patch("faster_whisper.WhisperModel", side_effect=RuntimeError("OOM")):
        with pytest.raises(TranscriptionError) as exc:
            failing_manager.get_model(settings)
    assert exc.value.error_code == "WHISPER_MODEL_INIT_FAILED"


def test_transcribe_audio_generates_ordered_segments_and_word_timestamps(
    tmp_path: Path,
) -> None:
    wav_path = tmp_path / "english.wav"
    _create_pcm_wav(wav_path, duration_sec=4.0)
    settings = _make_settings(tmp_path)

    fake_segments = [
        SimpleNamespace(
            start=0.12,
            end=1.85,
            text=" Welcome to enterprise localization.",
            avg_logprob=-0.18,
            words=[
                SimpleNamespace(word="Welcome", start=0.12, end=0.55, probability=0.98),
                SimpleNamespace(word="to", start=0.56, end=0.72, probability=0.99),
            ],
        ),
        SimpleNamespace(
            start=1.9,
            end=3.8,
            text=" Audio extraction succeeded.",
            avg_logprob=-0.21,
            words=[
                SimpleNamespace(word="Audio", start=1.9, end=2.3, probability=0.95),
            ],
        ),
    ]
    fake_info = SimpleNamespace(
        language="en", language_probability=0.97, duration=4.0
    )

    fake_model = MagicMock()
    fake_model.transcribe.return_value = (iter(fake_segments), fake_info)

    fake_manager = MagicMock()
    fake_manager.get_model.return_value = (fake_model, "cpu", "int8")

    result = transcribe_audio_file(
        audio_path=wav_path,
        language_override=None,
        settings=settings,
        manager=fake_manager,
    )

    assert result.detected_language == "en"
    assert result.language_name == "English"
    assert result.language_confidence == 0.97
    assert result.language_warning is None
    assert len(result.segments) == 2
    assert result.segments[0].segment_index == 0
    assert result.segments[1].segment_index == 1
    assert result.segments[0].words[0].word == "Welcome"
    assert result.segments[0].words[0].start == 0.12
    assert "Welcome to enterprise localization." in result.full_text


def test_transcribe_low_confidence_emits_warning(tmp_path: Path) -> None:
    wav_path = tmp_path / "noisy.wav"
    _create_pcm_wav(wav_path, duration_sec=2.0)
    settings = _make_settings(tmp_path)

    fake_model = MagicMock()
    fake_model.transcribe.return_value = (
        iter([]),
        SimpleNamespace(language="en", language_probability=0.35, duration=2.0),
    )
    fake_manager = MagicMock()
    fake_manager.get_model.return_value = (fake_model, "cpu", "int8")

    result = transcribe_audio_file(wav_path, None, settings, manager=fake_manager)
    assert result.language_warning is not None
    assert "Low language detection confidence" in result.language_warning


def test_internal_transcription_cleans_temp_workspace_on_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "")
    monkeypatch.setenv("TEMP_WORK_DIR", str(tmp_path / "tmp"))
    get_settings.cache_clear()

    client = TestClient(app)

    mock_storage = MagicMock()
    mock_storage.download_to_file.side_effect = lambda _b, _k, dest: dest.write_bytes(b"bad")

    from app.api import internal_transcription

    app.dependency_overrides[internal_transcription.get_storage_client] = (
        lambda: mock_storage
    )

    try:
        res = client.post(
            "/internal/transcription/jobs",
            json={
                "jobId": "job-clean-test",
                "mediaAssetId": "m-1",
                "audioStorageKey": "organizations/o/projects/p/extracted-audio/a.wav",
                "organizationId": "o-1",
            },
        )
        assert res.status_code == 202

        for _ in range(30):
            status_res = client.get("/internal/transcription/jobs/job-clean-test")
            data = status_res.json()
            if data["status"] in ("COMPLETED", "FAILED"):
                break
            time.sleep(0.05)

        assert data["status"] == "FAILED"
        assert data["errorCode"] == "EMPTY_AUDIO_FILE"
        assert list((tmp_path / "tmp").glob("whisper_*")) == []
    finally:
        app.dependency_overrides.clear()
        get_settings.cache_clear()
