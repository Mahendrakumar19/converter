import platform
import shutil
from datetime import datetime, timezone
from fastapi import APIRouter, Response, status
from app.core.config import get_settings

router = APIRouter(tags=["Health"])


@router.get("/health")
def health_check() -> dict:
    """Liveness probe for the FastAPI AI Engine."""
    settings = get_settings()
    return {
        "status": "ok",
        "service": "ai-engine",
        "version": "0.1.0",
        "environment": settings.app_env,
        "pythonVersion": platform.python_version(),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/ready")
def readiness_check(response: Response) -> dict:
    """Readiness probe verifying FFmpeg/FFprobe availability and storage access."""
    settings = get_settings()
    ffmpeg_path = shutil.which("ffmpeg")
    ffprobe_path = shutil.which("ffprobe")

    ffmpeg_ok = ffmpeg_path is not None
    ffprobe_ok = ffprobe_path is not None

    storage_ok = True
    try:
        settings.storage_path.mkdir(parents=True, exist_ok=True)
    except OSError:
        storage_ok = False

    is_ready = ffmpeg_ok and ffprobe_ok and storage_ok
    if not is_ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return {
        "status": "ready" if is_ready else "degraded",
        "service": "ai-engine",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "checks": {
            "ffmpeg": {"available": ffmpeg_ok, "path": ffmpeg_path},
            "ffprobe": {"available": ffprobe_ok, "path": ffprobe_path},
            "storage": {"writable": storage_ok, "path": str(settings.storage_path)},
        },
        "whisperConfig": {
            "modelSize": settings.whisper_model_size,
            "device": settings.whisper_device,
            "computeType": settings.whisper_compute_type,
        },
    }
