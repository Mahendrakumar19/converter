import logging
import re
import threading
import time
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable
from app.core.config import Settings

logger = logging.getLogger(__name__)

LANGUAGE_NAMES: dict[str, str] = {
    "en": "English",
    "hi": "Hindi",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "ja": "Japanese",
    "ar": "Arabic",
    "pt": "Portuguese",
    "zh": "Chinese",
    "ko": "Korean",
    "it": "Italian",
    "ru": "Russian",
    "nl": "Dutch",
    "tr": "Turkish",
    "pl": "Polish",
    "vi": "Vietnamese",
    "th": "Thai",
    "id": "Indonesian",
    "uk": "Ukrainian",
    "sv": "Swedish",
}

VALID_LANG_RE = re.compile(r"^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$")


class TranscriptionError(Exception):
    """Typed error raised for validation or Whisper transcription failures."""

    def __init__(
        self,
        error_code: str,
        message: str,
        status_code: int = 422,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


@dataclass
class WordTimestamp:
    word: str
    start: float
    end: float
    probability: float | None


@dataclass
class TranscriptSegmentResult:
    segment_index: int
    start_time: float
    end_time: float
    text: str
    confidence: float | None
    words: list[WordTimestamp]


@dataclass
class TranscriptionResult:
    detected_language: str
    language_name: str
    language_confidence: float | None
    language_warning: str | None
    model_name: str
    model_version: str
    duration_seconds: float
    processing_duration_ms: int
    full_text: str
    word_count: int
    segments: list[TranscriptSegmentResult]


@dataclass
class AudioValidationInfo:
    duration_seconds: float
    sample_rate: int
    channels: int
    sample_width: int


def get_language_name(code: str) -> str:
    base = code.lower().split("-")[0]
    return LANGUAGE_NAMES.get(code.lower(), LANGUAGE_NAMES.get(base, code.upper()))


def validate_language_override(language: str | None) -> str | None:
    if language is None or language.strip() == "" or language.strip().lower() == "auto":
        return None
    cleaned = language.strip().lower()
    if not VALID_LANG_RE.match(cleaned):
        raise TranscriptionError(
            "INVALID_LANGUAGE_OVERRIDE",
            f"Unsupported language override code '{language}'. Use ISO-639 codes such as 'en' or 'hi'.",
            status_code=400,
            retryable=False,
        )
    return cleaned


def validate_audio_for_transcription(
    audio_path: Path, settings: Settings
) -> AudioValidationInfo:
    """Validates that the extracted audio file exists, is non-empty, and has valid WAV structure."""
    if not audio_path.exists() or not audio_path.is_file():
        raise TranscriptionError(
            "AUDIO_FILE_MISSING",
            "Extracted audio file was not found in worker workspace.",
            status_code=404,
            retryable=False,
        )

    size_bytes = audio_path.stat().st_size
    if size_bytes <= 44:
        raise TranscriptionError(
            "EMPTY_AUDIO_FILE",
            "Audio file is empty or contains no audio samples.",
            status_code=422,
            retryable=False,
        )

    with audio_path.open("rb") as fh:
        header = fh.read(12)

    if len(header) < 12 or header[:4] != b"RIFF" or header[8:12] != b"WAVE":
        raise TranscriptionError(
            "UNSUPPORTED_AUDIO_FORMAT",
            "Only PCM WAV audio artifacts are supported for Phase 3 transcription.",
            status_code=422,
            retryable=False,
        )

    try:
        with wave.open(str(audio_path), "rb") as wav_file:
            channels = wav_file.getnchannels()
            sample_width = wav_file.getsampwidth()
            sample_rate = wav_file.getframerate()
            frame_count = wav_file.getnframes()
    except (wave.Error, EOFError, RuntimeError, OSError) as exc:
        raise TranscriptionError(
            "CORRUPTED_AUDIO_FILE",
            f"Audio file header or frames are corrupted: {exc}",
            status_code=422,
            retryable=False,
        ) from exc

    if sample_rate <= 0 or channels <= 0 or frame_count <= 0:
        raise TranscriptionError(
            "EMPTY_AUDIO_FILE",
            "Audio file contains zero audio frames.",
            status_code=422,
            retryable=False,
        )

    duration_seconds = round(frame_count / float(sample_rate), 3)
    if duration_seconds <= 0:
        raise TranscriptionError(
            "EMPTY_AUDIO_FILE",
            "Audio duration must be greater than zero.",
            status_code=422,
            retryable=False,
        )

    if duration_seconds > settings.max_transcription_audio_duration_seconds:
        raise TranscriptionError(
            "AUDIO_DURATION_EXCEEDED",
            f"Audio duration ({duration_seconds}s) exceeds maximum allowed ({settings.max_transcription_audio_duration_seconds}s).",
            status_code=422,
            retryable=False,
        )

    return AudioValidationInfo(
        duration_seconds=duration_seconds,
        sample_rate=sample_rate,
        channels=channels,
        sample_width=sample_width,
    )


class WhisperModelManager:
    """Thread-safe model cache reusing faster-whisper WhisperModel across jobs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._models: dict[tuple[str, str, str, str], Any] = {}

    def resolve_execution_device(self, settings: Settings) -> tuple[str, str]:
        requested_device = settings.whisper_device.strip().lower()
        requested_compute = settings.whisper_compute_type.strip().lower()

        cuda_count = 0
        cuda_probe_error: str | None = None
        try:
            import ctranslate2

            cuda_count = ctranslate2.get_cuda_device_count()
        except Exception as exc:
            cuda_probe_error = str(exc)

        if requested_device == "cuda":
            if cuda_count <= 0:
                reason = cuda_probe_error or "No CUDA-capable GPU detected by CTranslate2"
                logger.error(
                    "WHISPER_DEVICE=cuda requested, but CUDA is unavailable (%s). Refusing silent fallback.",
                    reason,
                )
                raise TranscriptionError(
                    "CUDA_DEVICE_UNAVAILABLE",
                    f"CUDA execution requested but unavailable: {reason}",
                    status_code=503,
                    retryable=False,
                )
            compute = "float16" if requested_compute == "auto" else requested_compute
            return "cuda", compute

        if requested_device == "auto":
            if cuda_count > 0:
                compute = "float16" if requested_compute == "auto" else requested_compute
                logger.info(
                    "WHISPER_DEVICE=auto resolved to CUDA (%d device(s), compute_type=%s).",
                    cuda_count,
                    compute,
                )
                return "cuda", compute

            reason = cuda_probe_error or "No CUDA device available"
            logger.warning(
                "WHISPER_DEVICE=auto falling back to CPU int8 because CUDA is unavailable: %s",
                reason,
            )
            return "cpu", ("int8" if requested_compute == "auto" else requested_compute)

        if requested_device == "cpu":
            compute = "int8" if requested_compute == "auto" else requested_compute
            return "cpu", compute

        raise TranscriptionError(
            "INVALID_WHISPER_DEVICE",
            f"Unsupported WHISPER_DEVICE '{settings.whisper_device}'. Use 'cpu', 'cuda', or 'auto'.",
            status_code=500,
            retryable=False,
        )

    def get_model(self, settings: Settings) -> tuple[Any, str, str]:
        device, compute_type = self.resolve_execution_device(settings)
        cache_dir = settings.whisper_cache_path
        cache_dir.mkdir(parents=True, exist_ok=True)
        cache_key = (
            settings.whisper_model_size,
            device,
            compute_type,
            str(cache_dir),
        )

        with self._lock:
            cached = self._models.get(cache_key)
            if cached is not None:
                return cached, device, compute_type

            logger.info(
                "Loading faster-whisper model size=%s device=%s compute_type=%s cache_dir=%s",
                settings.whisper_model_size,
                device,
                compute_type,
                cache_dir,
            )
            try:
                from faster_whisper import WhisperModel

                model = WhisperModel(
                    settings.whisper_model_size,
                    device=device,
                    compute_type=compute_type,
                    download_root=str(cache_dir),
                )
            except Exception as exc:
                logger.exception("Failed to initialize faster-whisper model: %s", exc)
                raise TranscriptionError(
                    "WHISPER_MODEL_INIT_FAILED",
                    f"Failed to initialize faster-whisper model '{settings.whisper_model_size}': {exc}",
                    status_code=503,
                    retryable=True,
                ) from exc

            self._models[cache_key] = model
            return model, device, compute_type


model_manager = WhisperModelManager()


def transcribe_audio_file(
    audio_path: Path,
    language_override: str | None,
    settings: Settings,
    manager: WhisperModelManager = model_manager,
    on_stage: Callable[[str], None] | None = None,
    on_progress: Callable[[int], None] | None = None,
) -> TranscriptionResult:
    """Validates audio, runs faster-whisper ASR, and returns ordered segments & word timestamps."""
    normalized_override = validate_language_override(language_override)

    if on_stage:
        on_stage("VALIDATING_AUDIO")
    audio_info = validate_audio_for_transcription(audio_path, settings)

    if on_stage:
        on_stage("LOADING_MODEL")
    model, device, compute_type = manager.get_model(settings)

    start_ms = time.monotonic()
    if on_stage:
        on_stage("DETECTING_LANGUAGE")

    try:
        segments_iter, info = model.transcribe(
            str(audio_path),
            language=normalized_override,
            beam_size=settings.whisper_beam_size,
            vad_filter=settings.whisper_vad_filter,
            word_timestamps=settings.whisper_word_timestamps,
        )

        if on_stage:
            on_stage("TRANSCRIBING")

        detected_code = (
            getattr(info, "language", None) or normalized_override or "en"
        ).lower()
        raw_prob = getattr(info, "language_probability", None)
        lang_prob = round(float(raw_prob), 4) if raw_prob is not None else None
        duration = round(
            float(getattr(info, "duration", None) or audio_info.duration_seconds), 3
        )

        language_warning: str | None = None
        if (
            normalized_override is None
            and lang_prob is not None
            and lang_prob < settings.whisper_low_confidence_threshold
        ):
            language_warning = (
                f"Low language detection confidence ({lang_prob:.2f}) for '{detected_code}'. "
                "Consider specifying the source language manually."
            )

        segments: list[TranscriptSegmentResult] = []
        full_text_parts: list[str] = []
        progress = 0

        for raw_seg in segments_iter:
            seg_start = round(float(raw_seg.start), 3)
            seg_end = round(float(raw_seg.end), 3)
            if seg_end < seg_start:
                seg_end = seg_start
            if on_progress and duration > 0:
                percent = max(0, min(100, int(seg_end / duration * 100)))
                if percent > progress:
                    progress = percent
                    on_progress(progress)

            seg_text = (raw_seg.text or "").strip()
            if not seg_text:
                continue

            words: list[WordTimestamp] = []
            for raw_word in getattr(raw_seg, "words", None) or []:
                word_text = (getattr(raw_word, "word", "") or "").strip()
                if not word_text:
                    continue
                w_start = round(float(raw_word.start), 3)
                w_end = round(float(raw_word.end), 3)
                if w_end < w_start:
                    w_end = w_start
                w_prob = round(float(getattr(raw_word, "probability", 0.0) or 0.0), 4)
                words.append(
                    WordTimestamp(
                        word=word_text,
                        start=w_start,
                        end=w_end,
                        probability=w_prob,
                    )
                )

            avg_logprob = getattr(raw_seg, "avg_logprob", None)
            confidence = round(float(avg_logprob), 4) if avg_logprob is not None else 0.0

            segments.append(
                TranscriptSegmentResult(
                    segment_index=len(segments),
                    start_time=seg_start,
                    end_time=seg_end,
                    text=seg_text,
                    confidence=confidence,
                    words=words,
                )
            )
            full_text_parts.append(seg_text)

    except TranscriptionError:
        raise
    except Exception as exc:
        logger.exception("Whisper transcription execution failed: %s", exc)
        raise TranscriptionError(
            "TRANSCRIPTION_EXECUTION_FAILED",
            f"Whisper transcription failed: {exc}",
            status_code=500,
            retryable=True,
        ) from exc

    processing_ms = int((time.monotonic() - start_ms) * 1000)
    full_text = " ".join(full_text_parts).strip()
    word_count = len(full_text.split()) if full_text else 0

    return TranscriptionResult(
        detected_language=detected_code,
        language_name=get_language_name(detected_code),
        language_confidence=lang_prob,
        language_warning=language_warning,
        model_name=f"faster-whisper-{settings.whisper_model_size}",
        model_version=f"{device}:{compute_type}",
        duration_seconds=duration,
        processing_duration_ms=processing_ms,
        full_text=full_text,
        word_count=word_count,
        segments=segments,
    )
