import array
import io
from pathlib import Path
import re
import time
from typing import Callable
import wave

import httpx

from app.services.sarvam_keys import sarvam_keys, sarvam_post

from app.core.config import Settings
from app.services.whisper_transcriber import (
    TranscriptSegmentResult,
    TranscriptionError,
    TranscriptionResult,
    WordTimestamp,
    validate_audio_for_transcription,
)

MODEL = "saaras:v4"
ENDPOINT = "https://api.sarvam.ai/speech-to-text"


def _window_end(audio: wave.Wave_read, start: int) -> int:
    rate = audio.getframerate()
    total = audio.getnframes()
    if total - start <= 28 * rate:
        return total
    # Prefer a quiet boundary, keeping each request below Sarvam's 30 s limit.
    block = rate // 10
    audio.setpos(start + 24 * rate)
    samples = array.array("h", audio.readframes(4 * rate))
    channels = audio.getnchannels()
    width = block * channels
    quietest = min(
        range(0, len(samples) - width + 1, width),
        key=lambda offset: sum(sample * sample for sample in samples[offset:offset + width:8]),
    )
    return start + 24 * rate + (quietest + width // 2) // channels


def _wav_bytes(audio: wave.Wave_read, start: int, end: int) -> bytes:
    audio.setpos(start)
    output = io.BytesIO()
    with wave.open(output, "wb") as clip:
        clip.setparams(audio.getparams())
        clip.writeframes(audio.readframes(end - start))
    return output.getvalue()


def _segments(payload: dict, offset: float, limit: float) -> list[TranscriptSegmentResult]:
    text = payload["transcript"].strip()
    if not text:
        return []
    raw_words = payload.get("words") or []
    if not raw_words:
        raise ValueError("Missing word timestamps")
    segments = []
    words = []
    previous_end = offset
    for item in raw_words:
        word = item["text"].strip()
        start = max(previous_end, min(limit, offset + float(item["start"])))
        end = max(start, min(limit, offset + float(item["end"])))
        if not word:
            continue
        if words and (start - previous_end >= 1.25 or len(words) >= 36):
            segments.append(_segment(words))
            words = []
        words.append(WordTimestamp(word, round(start, 3), round(end, 3), None))
        previous_end = end
        if re.search(r"(?<!\.)[.!?।॥][”\"']?$", word) and not re.fullmatch(
            r"(?:[A-Za-z]{1,3}\.)+", word
        ):
            segments.append(_segment(words))
            words = []
    if words:
        segments.append(_segment(words))
    if not segments or any(segment.end_time <= segment.start_time for segment in segments):
        raise ValueError("Invalid word timestamps")
    return segments


def _segment(words: list[WordTimestamp]) -> TranscriptSegmentResult:
    text = re.sub(r"\s+([,.;:!?।॥])", r"\1", " ".join(word.word for word in words))
    return TranscriptSegmentResult(0, words[0].start, words[-1].end, text, None, words)


def transcribe_hinglish(
    audio_path: Path,
    settings: Settings,
    on_stage: Callable[[str], None],
    on_progress: Callable[[int], None],
) -> TranscriptionResult:
    keys = sarvam_keys(settings.sarvam_api_key)
    if not keys:
        raise TranscriptionError("MISSING_SARVAM_API_KEY", "Set SARVAM_API_KEY to transcribe Hinglish.", 503)
    on_stage("VALIDATING_AUDIO")
    info = validate_audio_for_transcription(audio_path, settings)
    if info.sample_width != 2:
        raise TranscriptionError("UNSUPPORTED_AUDIO_FORMAT", "Hinglish requires 16-bit PCM audio.")
    on_stage("TRANSCRIBING")
    started = time.monotonic()
    segments = []
    try:
        with wave.open(str(audio_path), "rb") as audio, httpx.Client(
            timeout=60
        ) as client:
            start = 0
            total = audio.getnframes()
            rate = audio.getframerate()
            while start < total:
                end = _window_end(audio, start)
                response = sarvam_post(
                    client, keys, ENDPOINT,
                    data={"model": MODEL, "mode": "codemix", "language_code": "unknown",
                          "timestamp_granularity": "word"},
                    files={"file": ("audio.wav", _wav_bytes(audio, start, end), "audio/wav")},
                )
                response.raise_for_status()
                segments.extend(_segments(response.json(), start / rate, end / rate))
                on_progress(int(100 * end / total))
                start = end
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        raise TranscriptionError(
            "SARVAM_TRANSCRIPTION_FAILED", f"Sarvam transcription returned HTTP {code}.",
            502, retryable=code in (408, 429) or code >= 500,
        ) from exc
    except httpx.RequestError as exc:
        raise TranscriptionError("SARVAM_TRANSCRIPTION_UNAVAILABLE", "Sarvam transcription is unreachable.", 503, True) from exc
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise TranscriptionError("INVALID_SARVAM_TRANSCRIPT", "Sarvam returned an invalid timestamped transcript.", 502) from exc

    if not segments:
        raise TranscriptionError("NO_SPEECH_DETECTED", "No speech was detected in the audio.")
    for index, segment in enumerate(segments):
        segment.segment_index = index
    return TranscriptionResult(
        detected_language="hinglish",
        language_name="Hinglish (Hindi + English)",
        language_confidence=None,
        language_warning=None,
        model_name="sarvam-saaras",
        model_version=MODEL,
        duration_seconds=info.duration_seconds,
        processing_duration_ms=int((time.monotonic() - started) * 1000),
        full_text=" ".join(segment.text for segment in segments),
        word_count=sum(len(segment.words) for segment in segments),
        segments=segments,
    )
