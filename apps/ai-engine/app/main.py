import logging
import time
from uuid import uuid4
from fastapi import FastAPI, Request
from app.api.health import router as health_router
from app.api.internal_media import router as internal_media_router
from app.api.internal_transcription import router as internal_transcription_router
from app.api.internal_translation import router as internal_translation_router
from app.api.internal_reviewed_dubbing import router as reviewed_dubbing_router
from app.core.config import get_settings
from app.core.logging import configure_structured_logging, request_id_ctx

logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    settings = get_settings()
    configure_structured_logging(settings.log_level)

    application = FastAPI(
        title=settings.app_name,
        version="0.5.0",
        description="Modular media ingestion, ASR, translation, quality validation, diarization, TTS, and rendering engine.",
    )

    @application.middleware("http")
    async def correlation_logging_middleware(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or f"req_{uuid4()}"
        token = request_id_ctx.set(request_id)
        started = time.monotonic()
        try:
            response = await call_next(request)
            elapsed_ms = int((time.monotonic() - started) * 1000)
            response.headers["X-Request-ID"] = request_id
            logger.info(
                "HTTP %s %s -> %d (%dms)",
                request.method,
                request.url.path,
                response.status_code,
                elapsed_ms,
            )
            return response
        finally:
            request_id_ctx.reset(token)

    application.include_router(health_router)
    application.include_router(internal_media_router)
    application.include_router(internal_transcription_router)
    application.include_router(internal_translation_router)
    application.include_router(reviewed_dubbing_router)
    return application


app = create_app()
