import json
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from app.core.config import Settings

SUPPORTED_CONTAINER_TOKENS = {"mp4", "mov", "m4a", "3gp", "3g2", "mj2", "matroska", "webm"}


class MediaValidationError(Exception):
    """Non-retryable validation failure raised when media fails FFprobe checks."""

    def __init__(self, error_code: str, message: str, status_code: int = 422) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.status_code = status_code


@dataclass
class ProbeMetadata:
    duration_seconds: float
    width: int
    height: int
    frame_rate: float
    video_codec: str
    audio_codec: str | None
    has_audio_stream: bool
    container_format: str
    file_size_bytes: int
    raw_metadata: dict[str, Any]


def _parse_frame_rate(raw_rate: str | None) -> float:
    if not raw_rate or raw_rate == "0/0":
        return 0.0
    if "/" in raw_rate:
        num_str, den_str = raw_rate.split("/", 1)
        try:
            num = float(num_str)
            den = float(den_str)
            return round(num / den, 3) if den > 0 else 0.0
        except ValueError:
            return 0.0
    try:
        return round(float(raw_rate), 3)
    except ValueError:
        return 0.0


def probe_and_validate_media(file_path: Path, settings: Settings) -> ProbeMetadata:
    """Inspects a media file via FFprobe and validates container, streams, and limits."""
    if not file_path.exists() or not file_path.is_file():
        raise MediaValidationError(
            "MEDIA_FILE_MISSING",
            "Media file does not exist on worker workspace.",
            status_code=400,
        )

    file_size = file_path.stat().st_size
    if file_size <= 0:
        raise MediaValidationError(
            "EMPTY_MEDIA_FILE",
            "Uploaded media file is empty.",
        )

    if file_size > settings.max_upload_size_bytes:
        raise MediaValidationError(
            "FILE_SIZE_LIMIT_EXCEEDED",
            f"File size ({file_size} bytes) exceeds maximum allowed ({settings.max_upload_size_bytes} bytes).",
        )

    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        raise MediaValidationError(
            "FFPROBE_NOT_AVAILABLE",
            "FFprobe binary is not installed in the AI Engine runtime.",
            status_code=503,
        )

    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(file_path),
    ]

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=settings.ffprobe_timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaValidationError(
            "FFPROBE_TIMEOUT",
            "Media inspection timed out.",
            status_code=504,
        ) from exc

    if proc.returncode != 0:
        detail = (proc.stderr or "Corrupted or unreadable media container.").strip()
        raise MediaValidationError(
            "CORRUPTED_MEDIA_FILE",
            f"FFprobe rejected the uploaded file: {detail[:300]}",
        )

    try:
        probe_data = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise MediaValidationError(
            "FFPROBE_INVALID_OUTPUT",
            "FFprobe returned malformed JSON metadata.",
        ) from exc

    format_info = probe_data.get("format") or {}
    streams = probe_data.get("streams") or []

    raw_format_name = str(format_info.get("format_name") or "").lower()
    format_tokens = {tok.strip() for tok in raw_format_name.split(",") if tok.strip()}
    if not format_tokens.intersection(SUPPORTED_CONTAINER_TOKENS):
        raise MediaValidationError(
            "UNSUPPORTED_CONTAINER_FORMAT",
            f"Unsupported media container '{raw_format_name or 'unknown'}'.",
        )

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    if not video_stream:
        raise MediaValidationError(
            "MISSING_VIDEO_STREAM",
            "No usable video stream was detected in the uploaded file.",
        )

    width = int(video_stream.get("width") or 0)
    height = int(video_stream.get("height") or 0)
    video_codec = str(video_stream.get("codec_name") or "").strip()
    if width <= 0 or height <= 0 or not video_codec:
        raise MediaValidationError(
            "INVALID_VIDEO_STREAM",
            "Video stream has invalid dimensions or codec.",
        )

    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if not audio_stream or not audio_stream.get("codec_name"):
        raise MediaValidationError(
            "MISSING_AUDIO_STREAM",
            "No usable audio stream was detected in the uploaded video.",
        )

    duration_raw = format_info.get("duration") or video_stream.get("duration")
    try:
        duration_seconds = round(float(duration_raw), 3) if duration_raw is not None else 0.0
    except (TypeError, ValueError):
        duration_seconds = 0.0

    if duration_seconds <= 0:
        raise MediaValidationError(
            "INVALID_DURATION",
            "Video duration could not be determined or is zero.",
        )

    if duration_seconds > settings.max_video_duration_seconds:
        raise MediaValidationError(
            "DURATION_LIMIT_EXCEEDED",
            f"Video duration ({duration_seconds}s) exceeds maximum allowed ({settings.max_video_duration_seconds}s).",
        )

    frame_rate = _parse_frame_rate(
        video_stream.get("avg_frame_rate") or video_stream.get("r_frame_rate")
    )

    return ProbeMetadata(
        duration_seconds=duration_seconds,
        width=width,
        height=height,
        frame_rate=frame_rate,
        video_codec=video_codec,
        audio_codec=str(audio_stream.get("codec_name")),
        has_audio_stream=True,
        container_format=raw_format_name,
        file_size_bytes=file_size,
        raw_metadata={
            "formatName": raw_format_name,
            "bitRate": format_info.get("bit_rate"),
            "audioSampleRate": audio_stream.get("sample_rate"),
            "audioChannels": audio_stream.get("channels"),
        },
    )
