from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
from pathlib import Path
import tempfile
from threading import Lock
from typing import Any
from uuid import uuid4
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from app.core.config import Settings, get_settings
from app.core.security import verify_internal_token
from app.services.hinglish_transcriber import transcribe_hinglish
from app.services.storage_client import S3StorageClient, StorageError
from app.services.whisper_transcriber import (
    TranscriptionError,
    TranscriptionResult,
    transcribe_audio_file,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/internal/transcription",
    tags=["Internal Transcription"],
    dependencies=[Depends(verify_internal_token)],
)

# Bounded executor: prevents loading multiple large Whisper models concurrently
_transcription_executor = ThreadPoolExecutor(
    max_workers=1, thread_name_prefix="whisper-worker"
)


class CreateTranscriptionJobRequest(BaseModel):
    jobId: str = Field(..., min_length=1)
    mediaAssetId: str = Field(..., min_length=1)
    audioStorageKey: str = Field(..., min_length=1)
    bucket: str | None = Field(default=None, min_length=1)
    language: str | None = Field(default=None)
    organizationId: str = Field(..., min_length=1)


@dataclass
class TranscriptionJobState:
    job_id: str
    media_asset_id: str
    organization_id: str
    audio_storage_key: str
    bucket: str
    language_override: str | None
    request_id: str
    status: str = "QUEUED"
    stage: str = "QUEUED"
    decoded_percent: int = 0
    error_code: str | None = None
    error_message: str | None = None
    retryable: bool = False
    result: dict[str, Any] | None = None
    created_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    updated_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


class TranscriptionJobStore:
    def __init__(self) -> None:
        self._lock = Lock()
        self._jobs: dict[str, TranscriptionJobState] = {}

    def put(self, job: TranscriptionJobState) -> None:
        with self._lock:
            job.updated_at = datetime.now(timezone.utc).isoformat()
            self._jobs[job.job_id] = job

    def update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            for key, value in fields.items():
                setattr(job, key, value)
            job.updated_at = datetime.now(timezone.utc).isoformat()

    def get(self, job_id: str) -> TranscriptionJobState | None:
        with self._lock:
            return self._jobs.get(job_id)


transcription_job_store = TranscriptionJobStore()


def _serialize_result(res: TranscriptionResult) -> dict[str, Any]:
    return {
        "detectedLanguage": res.detected_language,
        "languageName": res.language_name,
        "languageConfidence": res.language_confidence,
        "languageWarning": res.language_warning,
        "modelName": res.model_name,
        "modelVersion": res.model_version,
        "durationSeconds": res.duration_seconds,
        "processingDurationMs": res.processing_duration_ms,
        "fullText": res.full_text,
        "wordCount": res.word_count,
        "segments": [
            {
                "segmentIndex": seg.segment_index,
                "startTime": seg.start_time,
                "endTime": seg.end_time,
                "text": seg.text,
                "confidence": seg.confidence,
                "words": [
                    {
                        "word": w.word,
                        "start": w.start,
                        "end": w.end,
                        "probability": w.probability,
                    }
                    for w in seg.words
                ],
            }
            for seg in res.segments
        ],
    }


def _execute_transcription_job(
    job_id: str,
    settings: Settings,
    storage_client: S3StorageClient,
) -> None:
    job = transcription_job_store.get(job_id)
    if not job:
        return

    logger.info(
        "[%s] Starting transcription job=%s asset=%s",
        job.request_id,
        job.job_id,
        job.media_asset_id,
    )

    try:
        settings.temp_path.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(
            prefix="whisper_", dir=str(settings.temp_path)
        ) as tmp_dir:
            local_wav = Path(tmp_dir) / "audio.wav"
            transcription_job_store.update(
                job_id, status="RUNNING", stage="LOADING_AUDIO"
            )
            storage_client.download_to_file(
                job.bucket, job.audio_storage_key, local_wav
            )

            def report_stage(stage: str) -> None:
                transcription_job_store.update(
                    job_id, status="RUNNING", stage=stage
                )

            def report_progress(percent: int) -> None:
                transcription_job_store.update(job_id, decoded_percent=percent)

            if job.language_override == "hinglish":
                try:
                    result = transcribe_hinglish(local_wav, settings, report_stage, report_progress)
                except TranscriptionError as exc:
                    if exc.error_code not in {
                        "MISSING_SARVAM_API_KEY", "SARVAM_TRANSCRIPTION_FAILED",
                        "SARVAM_TRANSCRIPTION_UNAVAILABLE", "INVALID_SARVAM_TRANSCRIPT",
                    }:
                        raise
                    logger.warning("Hinglish job %s falling back to local Whisper (%s)", job_id, exc.error_code)
                    report_progress(0)
                    result = transcribe_audio_file(
                        local_wav, None, settings, on_stage=report_stage, on_progress=report_progress,
                    )
                    result.detected_language = "hinglish"
                    result.language_name = "Hinglish (Hindi + English)"
                    result.language_confidence = None
                    warning = "Sarvam unavailable. Local Whisper used; review mixed-language terms."
                    result.language_warning = " ".join(filter(None, (warning, result.language_warning)))
            else:
                result = transcribe_audio_file(
                    audio_path=local_wav,
                    language_override=job.language_override,
                    settings=settings,
                    on_stage=report_stage,
                    on_progress=report_progress,
                )

            serialized = _serialize_result(result)
            transcription_job_store.update(
                job_id,
                status="COMPLETED",
                stage="COMPLETED",
                result=serialized,
                error_code=None,
                error_message=None,
            )
            logger.info(
                "[%s] Completed transcription job=%s language=%s segments=%d durationMs=%d",
                job.request_id,
                job.job_id,
                result.detected_language,
                len(result.segments),
                result.processing_duration_ms,
            )
    except TranscriptionError as exc:
        logger.error(
            "[%s] Transcription job=%s failed (%s): %s",
            job.request_id,
            job.job_id,
            exc.error_code,
            exc.message,
        )
        transcription_job_store.update(
            job_id,
            status="FAILED",
            stage="FAILED",
            error_code=exc.error_code,
            error_message=exc.message,
            retryable=exc.retryable,
        )
    except StorageError as exc:
        logger.error(
            "[%s] Storage error in job=%s (%s): %s",
            job.request_id,
            job.job_id,
            exc.error_code,
            exc.message,
        )
        transcription_job_store.update(
            job_id,
            status="FAILED",
            stage="FAILED",
            error_code=exc.error_code,
            error_message=exc.message,
            retryable=exc.retryable,
        )
    except Exception as exc:
        logger.exception("[%s] Unexpected failure in job=%s", job.request_id, job.job_id)
        transcription_job_store.update(
            job_id,
            status="FAILED",
            stage="FAILED",
            error_code="UNEXPECTED_TRANSCRIPTION_ERROR",
            error_message=str(exc)[:500],
            retryable=True,
        )


def get_storage_client(settings: Settings = Depends(get_settings)) -> S3StorageClient:
    return S3StorageClient(settings)


@router.post("/jobs", status_code=status.HTTP_202_ACCEPTED)
def create_transcription_job(
    payload: CreateTranscriptionJobRequest,
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
    settings: Settings = Depends(get_settings),
    storage_client: S3StorageClient = Depends(get_storage_client),
) -> dict[str, Any]:
    request_id = x_request_id or f"req_{uuid4()}"

    existing = transcription_job_store.get(payload.jobId)
    if existing and existing.status in ("QUEUED", "RUNNING", "COMPLETED"):
        return {
            "jobId": existing.job_id,
            "status": existing.status,
            "stage": existing.stage,
            "requestId": existing.request_id,
            "duplicate": True,
        }

    bucket = payload.bucket or settings.s3_bucket
    job = TranscriptionJobState(
        job_id=payload.jobId,
        media_asset_id=payload.mediaAssetId,
        organization_id=payload.organizationId,
        audio_storage_key=payload.audioStorageKey,
        bucket=bucket,
        language_override=payload.language,
        request_id=request_id,
    )
    transcription_job_store.put(job)
    _transcription_executor.submit(
        _execute_transcription_job, job.job_id, settings, storage_client
    )

    return {
        "jobId": job.job_id,
        "status": job.status,
        "stage": job.stage,
        "requestId": request_id,
        "duplicate": False,
    }


@router.get("/jobs/{job_id}")
def get_transcription_job_status(job_id: str) -> dict[str, Any]:
    job = transcription_job_store.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "errorCode": "TRANSCRIPTION_JOB_NOT_FOUND",
                "message": f"Transcription job '{job_id}' was not found.",
            },
        )

    return {
        "jobId": job.job_id,
        "mediaAssetId": job.media_asset_id,
        "organizationId": job.organization_id,
        "status": job.status,
        "stage": job.stage,
        "decodedPercent": job.decoded_percent,
        "errorCode": job.error_code,
        "errorMessage": job.error_message,
        "retryable": job.retryable,
        "requestId": job.request_id,
        "createdAt": job.created_at,
        "updatedAt": job.updated_at,
    }


@router.get("/jobs/{job_id}/result")
def get_transcription_job_result(job_id: str) -> dict[str, Any]:
    job = transcription_job_store.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "errorCode": "TRANSCRIPTION_JOB_NOT_FOUND",
                "message": f"Transcription job '{job_id}' was not found.",
            },
        )

    if job.status == "FAILED":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "errorCode": job.error_code or "TRANSCRIPTION_FAILED",
                "message": job.error_message or "Transcription failed.",
                "retryable": job.retryable,
            },
        )

    if job.status != "COMPLETED" or job.result is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "errorCode": "TRANSCRIPTION_NOT_READY",
                "message": f"Transcription job is currently '{job.status}' ({job.stage}).",
            },
        )

    return {
        "jobId": job.job_id,
        "mediaAssetId": job.media_asset_id,
        "organizationId": job.organization_id,
        "requestId": job.request_id,
        **job.result,
    }
