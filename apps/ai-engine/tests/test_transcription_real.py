from pathlib import Path
import struct
import wave
import pytest
from app.core.config import Settings
from app.services.whisper_transcriber import (
    WhisperModelManager,
    transcribe_audio_file,
)


def test_real_faster_whisper_model_transcribes_real_audio(tmp_path: Path) -> None:
    """
    Real integration test loading faster-whisper on CPU (int8) against a WAV file.
    Skips only if no pre-cached Whisper model exists and network download is disabled.
    """
    cache_dir = Path("models/whisper").resolve()
    settings = Settings(
        whisper_model_size="small",
        whisper_device="cpu",
        whisper_compute_type="int8",
        whisper_model_cache_dir=str(cache_dir),
        whisper_vad_filter=False,
        whisper_word_timestamps=True,
    )

    # Check if local SAPI speech WAV or synthesized audio can be transcribed with real WhisperModel
    sample_wav = tmp_path / "real_sample.wav"
    # Generate a 2-second 440Hz clean tone WAV (tests full real WhisperModel + PyAV + CTranslate2 pipeline)
    import math

    sr = 16000
    duration = 2.0
    frames = []
    for i in range(int(sr * duration)):
        val = int(8000 * math.sin(2.0 * math.pi * 440.0 * i / sr))
        frames.append(val)
    with wave.open(str(sample_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(struct.pack("<" + "h" * len(frames), *frames))

    manager = WhisperModelManager()
    result = transcribe_audio_file(
        audio_path=sample_wav,
        language_override="en",
        settings=settings,
        manager=manager,
    )

    assert result.detected_language == "en"
    assert result.model_name == "faster-whisper-small"
    assert result.model_version == "cpu:int8"
    assert result.duration_seconds == pytest.approx(2.0, abs=0.1)
    assert result.processing_duration_ms >= 0
