from uuid import uuid4
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from app.core.config import Settings, get_settings
from app.core.security import verify_internal_token
from app.services.audio_extractor import (
    MediaProcessingError,
    extract_audio_from_remote_media,
    validate_remote_media,
)
from app.services.job_tracker import InternalMediaJob, job_tracker
from app.services.media_probe import MediaValidationError
from app.services.storage_client import S3StorageClient, StorageError

router = APIRouter(
    prefix="/internal/media",
    tags=["Internal Media"],
    dependencies=[Depends(verify_internal_token)],
)


class ValidateMediaRequest(BaseModel):
    media_asset_id: str = Field(..., min_length=1)
    bucket: str = Field(..., min_length=1)
    object_key: str = Field(..., min_length=1)
    expected_size_bytes: int | None = Field(default=None, gt=0)


class ExtractAudioRequest(BaseModel):
    media_asset_id: str = Field(..., min_length=1)
    bucket: str = Field(..., min_length=1)
    source_object_key: str = Field(..., min_length=1)
    target_audio_key: str = Field(..., min_length=1)
    sample_rate: int = Field(default=16000, ge=8000, le=48000)
    channels: int = Field(default=1, ge=1, le=2)


def get_storage_client(settings: Settings = Depends(get_settings)) -> S3StorageClient:
    return S3StorageClient(settings)


@router.post("/validate")
def validate_media(
    payload: ValidateMediaRequest,
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
    settings: Settings = Depends(get_settings),
    storage_client: S3StorageClient = Depends(get_storage_client),
) -> dict:
    request_id = x_request_id or f"req_{uuid4()}"
    job_id = f"validate_{payload.media_asset_id}_{request_id}"
    job_tracker.record(
        InternalMediaJob(
            job_id=job_id,
            media_asset_id=payload.media_asset_id,
            operation="VALIDATE",
            status="RUNNING",
            request_id=request_id,
        )
    )

    try:
        meta = validate_remote_media(
            bucket=payload.bucket,
            object_key=payload.object_key,
            expected_size_bytes=payload.expected_size_bytes,
            settings=settings,
            storage_client=storage_client,
        )
    except MediaValidationError as exc:
        job_tracker.record(
            InternalMediaJob(
                job_id=job_id,
                media_asset_id=payload.media_asset_id,
                operation="VALIDATE",
                status="FAILED",
                request_id=request_id,
                error_code=exc.error_code,
                error_message=exc.message,
            )
        )
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "errorCode": exc.error_code,
                "message": exc.message,
                "requestId": request_id,
            },
        ) from exc
    except StorageError as exc:
        code = (
            status.HTTP_404_NOT_FOUND
            if not exc.retryable
            else status.HTTP_502_BAD_GATEWAY
        )
        job_tracker.record(
            InternalMediaJob(
                job_id=job_id,
                media_asset_id=payload.media_asset_id,
                operation="VALIDATE",
                status="FAILED",
                request_id=request_id,
                error_code=exc.error_code,
                error_message=exc.message,
            )
        )
        raise HTTPException(
            status_code=code,
            detail={
                "errorCode": exc.error_code,
                "message": exc.message,
                "requestId": request_id,
            },
        ) from exc

    response_payload = {
        "valid": True,
        "durationSeconds": meta.duration_seconds,
        "width": meta.width,
        "height": meta.height,
        "frameRate": meta.frame_rate,
        "videoCodec": meta.video_codec,
        "audioCodec": meta.audio_codec,
        "hasAudioStream": meta.has_audio_stream,
        "containerFormat": meta.container_format,
        "fileSizeBytes": meta.file_size_bytes,
        "metadata": meta.raw_metadata,
        "requestId": request_id,
        "jobId": job_id,
    }

    job_tracker.record(
        InternalMediaJob(
            job_id=job_id,
            media_asset_id=payload.media_asset_id,
            operation="VALIDATE",
            status="COMPLETED",
            request_id=request_id,
            result=response_payload,
        )
    )
    return response_payload


@router.post("/extract-audio")
def extract_audio(
    payload: ExtractAudioRequest,
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
    settings: Settings = Depends(get_settings),
    storage_client: S3StorageClient = Depends(get_storage_client),
) -> dict:
    request_id = x_request_id or f"req_{uuid4()}"
    job_id = f"extract_{payload.media_asset_id}_{request_id}"
    job_tracker.record(
        InternalMediaJob(
            job_id=job_id,
            media_asset_id=payload.media_asset_id,
            operation="EXTRACT_AUDIO",
            status="RUNNING",
            request_id=request_id,
        )
    )

    try:
        result = extract_audio_from_remote_media(
            bucket=payload.bucket,
            source_object_key=payload.source_object_key,
            target_audio_key=payload.target_audio_key,
            sample_rate=payload.sample_rate,
            channels=payload.channels,
            settings=settings,
            storage_client=storage_client,
        )
    except (MediaValidationError, MediaProcessingError) as exc:
        job_tracker.record(
            InternalMediaJob(
                job_id=job_id,
                media_asset_id=payload.media_asset_id,
                operation="EXTRACT_AUDIO",
                status="FAILED",
                request_id=request_id,
                error_code=exc.error_code,
                error_message=exc.message,
            )
        )
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "errorCode": exc.error_code,
                "message": exc.message,
                "requestId": request_id,
            },
        ) from exc
    except StorageError as exc:
        code = (
            status.HTTP_404_NOT_FOUND
            if not exc.retryable
            else status.HTTP_502_BAD_GATEWAY
        )
        job_tracker.record(
            InternalMediaJob(
                job_id=job_id,
                media_asset_id=payload.media_asset_id,
                operation="EXTRACT_AUDIO",
                status="FAILED",
                request_id=request_id,
                error_code=exc.error_code,
                error_message=exc.message,
            )
        )
        raise HTTPException(
            status_code=code,
            detail={
                "errorCode": exc.error_code,
                "message": exc.message,
                "requestId": request_id,
            },
        ) from exc

    response_payload = {
        "bucket": result.bucket,
        "extractedAudioKey": result.extracted_audio_key,
        "sampleRate": result.sample_rate,
        "channels": result.channels,
        "codec": result.codec,
        "durationSeconds": result.duration_seconds,
        "fileSizeBytes": result.file_size_bytes,
        "requestId": request_id,
        "jobId": job_id,
    }

    job_tracker.record(
        InternalMediaJob(
            job_id=job_id,
            media_asset_id=payload.media_asset_id,
            operation="EXTRACT_AUDIO",
            status="COMPLETED",
            request_id=request_id,
            result=response_payload,
        )
    )
    return response_payload


@router.get("/jobs/{job_id}")
def get_media_job(job_id: str) -> dict:
    job = job_tracker.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "errorCode": "INTERNAL_JOB_NOT_FOUND",
                "message": f"Internal media job '{job_id}' was not found.",
            },
        )
    return {
        "jobId": job.job_id,
        "mediaAssetId": job.media_asset_id,
        "operation": job.operation,
        "status": job.status,
        "requestId": job.request_id,
        "errorCode": job.error_code,
        "errorMessage": job.error_message,
        "result": job.result,
        "updatedAt": job.updated_at,
    }
