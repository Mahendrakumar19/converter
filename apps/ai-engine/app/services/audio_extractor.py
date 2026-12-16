import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from app.core.config import Settings
from app.services.media_probe import (
    MediaValidationError,
    ProbeMetadata,
    probe_and_validate_media,
)
from app.services.storage_client import S3StorageClient


class MediaProcessingError(Exception):
    """Raised when FFmpeg extraction or workspace preparation fails."""

    def __init__(
        self,
        error_code: str,
        message: str,
        status_code: int = 500,
        retryable: bool = True,
    ) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


@dataclass
class AudioExtractionResult:
    bucket: str
    extracted_audio_key: str
    sample_rate: int
    channels: int
    codec: str
    duration_seconds: float
    file_size_bytes: int


def _ensure_sufficient_disk_space(work_root: Path, min_free_mb: int) -> None:
    work_root.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(work_root)
    free_mb = usage.free // (1024 * 1024)
    if free_mb < min_free_mb:
        raise MediaProcessingError(
            "INSUFFICIENT_DISK_SPACE",
            f"Available temporary disk space ({free_mb} MB) is below required minimum ({min_free_mb} MB).",
            status_code=507,
            retryable=True,
        )


def validate_remote_media(
    bucket: str,
    object_key: str,
    expected_size_bytes: int | None,
    settings: Settings,
    storage_client: S3StorageClient,
) -> ProbeMetadata:
    """Downloads remote object into an isolated temp directory, validates via FFprobe, and cleans up."""
    actual_size = storage_client.head_object(bucket, object_key)
    if actual_size <= 0 or actual_size > settings.max_upload_size_bytes:
        raise MediaValidationError(
            "FILE_SIZE_LIMIT_EXCEEDED",
            f"Stored object size ({actual_size} bytes) is invalid or exceeds limit.",
        )

    if expected_size_bytes is not None and expected_size_bytes != actual_size:
        raise MediaValidationError(
            "OBJECT_SIZE_MISMATCH",
            f"Stored object size ({actual_size}) does not match expected size ({expected_size_bytes}).",
        )

    _ensure_sufficient_disk_space(settings.temp_path, settings.min_free_disk_mb)

    with tempfile.TemporaryDirectory(
        prefix="probe_", dir=str(settings.temp_path)
    ) as tmp_dir:
        local_video = Path(tmp_dir) / "source_video"
        storage_client.download_to_file(bucket, object_key, local_video)
        return probe_and_validate_media(local_video, settings)


def extract_audio_from_remote_media(
    bucket: str,
    source_object_key: str,
    target_audio_key: str,
    sample_rate: int,
    channels: int,
    settings: Settings,
    storage_client: S3StorageClient,
) -> AudioExtractionResult:
    """Extracts PCM16 WAV audio from remote MinIO video using FFmpeg and uploads it back."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise MediaProcessingError(
            "FFMPEG_NOT_AVAILABLE",
            "FFmpeg binary is not installed in the AI Engine runtime.",
            status_code=503,
            retryable=True,
        )

    _ensure_sufficient_disk_space(settings.temp_path, settings.min_free_disk_mb)

    with tempfile.TemporaryDirectory(
        prefix="extract_", dir=str(settings.temp_path)
    ) as tmp_dir:
        tmp_path = Path(tmp_dir)
        local_video = tmp_path / "source_video"
        local_wav = tmp_path / "extracted_audio.wav"

        storage_client.download_to_file(bucket, source_object_key, local_video)
        probe_meta = probe_and_validate_media(local_video, settings)

        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(local_video),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            str(channels),
            str(local_wav),
        ]

        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=settings.ffmpeg_timeout_seconds,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise MediaProcessingError(
                "FFMPEG_TIMEOUT",
                "Audio extraction timed out.",
                status_code=504,
                retryable=True,
            ) from exc

        if proc.returncode != 0:
            err = (proc.stderr or "FFmpeg failed during audio extraction.").strip()
            raise MediaProcessingError(
                "FFMPEG_EXTRACTION_FAILED",
                f"FFmpeg audio extraction failed: {err[:300]}",
                status_code=422,
                retryable=False,
            )

        if not local_wav.exists() or local_wav.stat().st_size <= 44:
            raise MediaProcessingError(
                "EXTRACTED_AUDIO_EMPTY",
                "FFmpeg completed but produced an empty audio file.",
                status_code=422,
                retryable=False,
            )

        wav_size = local_wav.stat().st_size
        storage_client.upload_file(
            local_wav, bucket, target_audio_key, content_type="audio/wav"
        )

        return AudioExtractionResult(
            bucket=bucket,
            extracted_audio_key=target_audio_key,
            sample_rate=sample_rate,
            channels=channels,
            codec="pcm_s16le",
            duration_seconds=probe_meta.duration_seconds,
            file_size_bytes=wav_size,
        )
