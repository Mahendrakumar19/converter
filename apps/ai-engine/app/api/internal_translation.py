from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
import logging
import threading
from threading import Lock
from typing import Any
from uuid import uuid4
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from app.core.config import Settings, get_settings
from app.core.logging import request_id_ctx
from app.core.security import verify_internal_token
from app.services.translation.factory import TranslationProviderFactory
from app.services.translation.models import (
    GlossaryEntryInput,
    TranslationConfiguration,
    TranslationRequest,
    TranslationResponse,
    TranslationSegmentInput,
)
from app.services.translation.provider import TranslationProviderError
from app.services.translation.service import (
    TranslationCancelledError,
    TranslationService,
    validate_language_pair,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/internal/translation",
    tags=["Internal Translation"],
    dependencies=[Depends(verify_internal_token)],
)

_translation_executor = ThreadPoolExecutor(
    max_workers=2, thread_name_prefix="translation-worker"
)


class TranslationSegmentPayload(BaseModel):
    sourceTranscriptSegmentId: str = Field(..., min_length=1)
    segmentIndex: int = Field(..., ge=0)
    text: str = Field(..., min_length=1)
    startTime: float = Field(..., ge=0)
    endTime: float = Field(..., ge=0)


class GlossaryEntryPayload(BaseModel):
    sourceTerm: str = Field(..., min_length=1, max_length=200)
    preferredTerm: str = Field(..., min_length=1, max_length=200)
    doNotTranslate: bool = False
    caseSensitive: bool = False
    context: str | None = Field(default=None, max_length=300)


class CreateTranslationJobRequest(BaseModel):
    jobId: str = Field(..., min_length=1)
    organizationId: str = Field(..., min_length=1)
    sourceTranscriptId: str = Field(..., min_length=1)
    sourceLanguage: str = Field(..., min_length=2, max_length=16)
    targetLanguage: str = Field(..., min_length=2, max_length=16)
    segments: list[TranslationSegmentPayload] = Field(..., min_length=1)
    glossary: dict[str, str] = Field(default_factory=dict)
    glossaryEntries: list[GlossaryEntryPayload] = Field(default_factory=list)
    provider: str | None = Field(default=None)
    model: str | None = Field(default=None)


@dataclass
class TranslationJobState:
    job_id: str
    organization_id: str
    source_transcript_id: str
    source_language: str
    target_language: str
    request_id: str
    total_segments: int
    completed_segments: int = 0
    failed_segments: int = 0
    status: str = "QUEUED"
    stage: str = "QUEUED"
    error_code: str | None = None
    error_message: str | None = None
    retryable: bool = False
    result: dict[str, Any] | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event)
    created_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    updated_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


class TranslationJobStore:
    def __init__(self) -> None:
        self._lock = Lock()
        self._jobs: dict[str, TranslationJobState] = {}

    def put(self, job: TranslationJobState) -> None:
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

    def get(self, job_id: str) -> TranslationJobState | None:
        with self._lock:
            return self._jobs.get(job_id)


translation_job_store = TranslationJobStore()


def _serialize_translation_response(res: TranslationResponse) -> dict[str, Any]:
    return {
        "provider": res.provider,
        "model": res.model,
        "sourceLanguage": res.source_language,
        "targetLanguage": res.target_language,
        "totalSegments": res.total_segments,
        "completedSegments": res.completed_segments,
        "failedSegments": res.failed_segments,
        "usageMetadata": res.usage_metadata,
        "validationSummary": res.validation_summary,
        "evaluatorModel": res.evaluator_model,
        "evaluatedAt": res.evaluated_at,
        "segments": [
            {
                "sourceTranscriptSegmentId": s.source_transcript_segment_id,
                "segmentIndex": s.segment_index,
                "sourceText": s.source_text,
                "translatedText": s.translated_text,
                "startTime": s.start_time,
                "endTime": s.end_time,
                "status": s.status,
                "warnings": s.warnings,
                "validationIssues": [
                    {
                        "severity": issue.severity,
                        "code": issue.code,
                        "message": issue.message,
                    }
                    for issue in s.validation_issues
                ],
                "errorMessage": s.error_message,
            }
            for s in res.segments
        ],
    }


def _execute_translation_job(
    job_id: str,
    payload: CreateTranslationJobRequest,
    settings: Settings,
) -> None:
    job = translation_job_store.get(job_id)
    if not job:
        return

    if job.cancel_event.is_set():
        translation_job_store.update(job_id, status="CANCELLED", stage="CANCELLED")
        return

    ctx_token = request_id_ctx.set(job.request_id)
    logger.info(
        "[%s] Starting translation job=%s (%s -> %s) segments=%d",
        job.request_id,
        job.job_id,
        payload.sourceLanguage,
        payload.targetLanguage,
        len(payload.segments),
    )

    try:
        provider = TranslationProviderFactory.create(
            settings,
            provider_override=payload.provider,
            model_override=payload.model,
        )
        evaluator_provider = None
        if settings.translation_evaluator_provider.strip():
            try:
                evaluator_provider = TranslationProviderFactory.create(
                    settings,
                    provider_override=settings.translation_evaluator_provider,
                    model_override=settings.translation_evaluator_model or None,
                )
            except TranslationProviderError as eval_exc:
                logger.warning(
                    "[%s] Optional evaluator provider unavailable (%s): %s",
                    job.request_id,
                    eval_exc.error_code,
                    eval_exc.message,
                )

        config = TranslationConfiguration(
            provider=provider.provider_name,
            model=provider.model_name,
            timeout_seconds=settings.translation_timeout_seconds,
            max_retries=settings.translation_max_retries,
            batch_size=settings.translation_batch_size,
            context_window=settings.translation_context_window,
            max_chars_per_request=settings.translation_max_chars_per_request,
            max_length_ratio=settings.translation_max_length_ratio,
        )
        service = TranslationService(
            provider=provider,
            config=config,
            evaluator_provider=evaluator_provider,
        )

        req = TranslationRequest(
            job_id=job.job_id,
            organization_id=payload.organizationId,
            source_language=payload.sourceLanguage,
            target_language=payload.targetLanguage,
            glossary=payload.glossary,
            glossary_entries=[
                GlossaryEntryInput(
                    source_term=entry.sourceTerm,
                    preferred_term=entry.preferredTerm,
                    do_not_translate=entry.doNotTranslate,
                    case_sensitive=entry.caseSensitive,
                    context=entry.context,
                )
                for entry in payload.glossaryEntries
            ],
            segments=[
                TranslationSegmentInput(
                    source_transcript_segment_id=seg.sourceTranscriptSegmentId,
                    segment_index=seg.segmentIndex,
                    text=seg.text,
                    start_time=seg.startTime,
                    end_time=seg.endTime,
                )
                for seg in payload.segments
            ],
        )

        result = service.translate(
            req,
            on_stage=lambda stage, done, failed: translation_job_store.update(
                job_id,
                status="RUNNING",
                stage=stage,
                completed_segments=done,
                failed_segments=failed,
            ),
            cancel_event=job.cancel_event,
        )

        serialized = _serialize_translation_response(result)
        translation_job_store.update(
            job_id,
            status="COMPLETED",
            stage="COMPLETED",
            completed_segments=result.completed_segments,
            failed_segments=result.failed_segments,
            result=serialized,
            error_code=None,
            error_message=None,
        )
        logger.info(
            "[%s] Completed translation job=%s provider=%s model=%s completed=%d failed=%d",
            job.request_id,
            job.job_id,
            result.provider,
            result.model,
            result.completed_segments,
            result.failed_segments,
        )
    except TranslationCancelledError:
        translation_job_store.update(
            job_id,
            status="CANCELLED",
            stage="CANCELLED",
            error_code="TRANSLATION_CANCELLED",
            error_message="Translation job cancelled.",
            retryable=False,
        )
    except TranslationProviderError as exc:
        logger.error(
            "[%s] Translation job=%s failed (%s): %s",
            job.request_id,
            job.job_id,
            exc.error_code,
            exc.message,
        )
        translation_job_store.update(
            job_id,
            status="FAILED",
            stage="FAILED",
            error_code=exc.error_code,
            error_message=exc.message,
            retryable=exc.retryable,
        )
    except Exception as exc:
        logger.exception("[%s] Unexpected failure in translation job=%s", job.request_id, job.job_id)
        translation_job_store.update(
            job_id,
            status="FAILED",
            stage="FAILED",
            error_code="UNEXPECTED_TRANSLATION_ERROR",
            error_message=str(exc)[:500],
            retryable=True,
        )
    finally:
        request_id_ctx.reset(ctx_token)


@router.post("/jobs", status_code=status.HTTP_202_ACCEPTED)
def create_translation_job(
    payload: CreateTranslationJobRequest,
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    request_id = x_request_id or f"req_{uuid4()}"

    try:
        validate_language_pair(payload.sourceLanguage, payload.targetLanguage)
        TranslationProviderFactory.create(
            settings,
            provider_override=payload.provider,
            model_override=payload.model,
        )
    except TranslationProviderError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "errorCode": exc.error_code,
                "message": exc.message,
                "requestId": request_id,
            },
        ) from exc

    existing = translation_job_store.get(payload.jobId)
    if existing and existing.status in ("QUEUED", "RUNNING", "COMPLETED"):
        return {
            "jobId": existing.job_id,
            "status": existing.status,
            "stage": existing.stage,
            "requestId": existing.request_id,
            "duplicate": True,
        }

    job = TranslationJobState(
        job_id=payload.jobId,
        organization_id=payload.organizationId,
        source_transcript_id=payload.sourceTranscriptId,
        source_language=payload.sourceLanguage,
        target_language=payload.targetLanguage,
        request_id=request_id,
        total_segments=len(payload.segments),
    )
    translation_job_store.put(job)
    _translation_executor.submit(_execute_translation_job, job.job_id, payload, settings)

    return {
        "jobId": job.job_id,
        "status": job.status,
        "stage": job.stage,
        "requestId": request_id,
        "duplicate": False,
    }


@router.get("/jobs/{job_id}")
def get_translation_job_status(job_id: str) -> dict[str, Any]:
    job = translation_job_store.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "errorCode": "TRANSLATION_JOB_NOT_FOUND",
                "message": f"Translation job '{job_id}' was not found.",
            },
        )

    return {
        "jobId": job.job_id,
        "organizationId": job.organization_id,
        "sourceTranscriptId": job.source_transcript_id,
        "sourceLanguage": job.source_language,
        "targetLanguage": job.target_language,
        "status": job.status,
        "stage": job.stage,
        "totalSegments": job.total_segments,
        "completedSegments": job.completed_segments,
        "failedSegments": job.failed_segments,
        "errorCode": job.error_code,
        "errorMessage": job.error_message,
        "retryable": job.retryable,
        "requestId": job.request_id,
        "createdAt": job.created_at,
        "updatedAt": job.updated_at,
    }


@router.get("/jobs/{job_id}/result")
def get_translation_job_result(job_id: str) -> dict[str, Any]:
    job = translation_job_store.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "errorCode": "TRANSLATION_JOB_NOT_FOUND",
                "message": f"Translation job '{job_id}' was not found.",
            },
        )

    if job.status == "CANCELLED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "errorCode": "TRANSLATION_CANCELLED",
                "message": "Translation job was cancelled.",
            },
        )

    if job.status == "FAILED":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "errorCode": job.error_code or "TRANSLATION_FAILED",
                "message": job.error_message or "Translation failed.",
                "retryable": job.retryable,
            },
        )

    if job.status != "COMPLETED" or job.result is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "errorCode": "TRANSLATION_NOT_READY",
                "message": f"Translation job is currently '{job.status}' ({job.stage}).",
            },
        )

    return {
        "jobId": job.job_id,
        "organizationId": job.organization_id,
        "sourceTranscriptId": job.source_transcript_id,
        "requestId": job.request_id,
        **job.result,
    }


@router.post("/jobs/{job_id}/cancel")
def cancel_translation_job(job_id: str) -> dict[str, Any]:
    job = translation_job_store.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "errorCode": "TRANSLATION_JOB_NOT_FOUND",
                "message": f"Translation job '{job_id}' was not found.",
            },
        )

    job.cancel_event.set()
    if job.status == "QUEUED":
        translation_job_store.update(job_id, status="CANCELLED", stage="CANCELLED")

    return {
        "jobId": job.job_id,
        "status": "CANCELLED" if job.status in ("QUEUED", "CANCELLED") else job.status,
        "cancellationRequested": True,
    }
