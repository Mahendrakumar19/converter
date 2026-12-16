from pathlib import Path
import boto3
from botocore.client import Config as BotoConfig
from botocore.exceptions import ClientError
from app.core.config import Settings


class StorageError(Exception):
    """Raised when S3/MinIO object operations fail."""

    def __init__(self, error_code: str, message: str, retryable: bool = True) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.retryable = retryable


class S3StorageClient:
    """Streaming S3/MinIO client for downloading source media and uploading audio artifacts."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            config=BotoConfig(
                s3={"addressing_style": "path" if settings.s3_force_path_style else "virtual"},
                signature_version="s3v4",
            ),
        )

    def head_object(self, bucket: str, object_key: str) -> int:
        try:
            response = self._client.head_object(Bucket=bucket, Key=object_key)
            return int(response.get("ContentLength", 0))
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code in ("404", "NoSuchKey", "NotFound"):
                raise StorageError(
                    "SOURCE_OBJECT_NOT_FOUND",
                    f"Source object '{object_key}' not found in bucket '{bucket}'.",
                    retryable=False,
                ) from exc
            raise StorageError(
                "STORAGE_HEAD_FAILED",
                f"Failed to inspect object '{object_key}': {exc}",
                retryable=True,
            ) from exc

    def download_to_file(self, bucket: str, object_key: str, destination: Path) -> None:
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            self._client.download_file(bucket, object_key, str(destination))
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code in ("404", "NoSuchKey", "NotFound"):
                raise StorageError(
                    "SOURCE_OBJECT_NOT_FOUND",
                    f"Source object '{object_key}' not found in bucket '{bucket}'.",
                    retryable=False,
                ) from exc
            raise StorageError(
                "STORAGE_DOWNLOAD_FAILED",
                f"Failed downloading '{object_key}': {exc}",
                retryable=True,
            ) from exc

    def upload_file(
        self,
        source_path: Path,
        bucket: str,
        object_key: str,
        content_type: str = "audio/wav",
    ) -> None:
        try:
            self._client.upload_file(
                str(source_path),
                bucket,
                object_key,
                ExtraArgs={"ContentType": content_type},
            )
        except ClientError as exc:
            raise StorageError(
                "STORAGE_UPLOAD_FAILED",
                f"Failed uploading artifact '{object_key}': {exc}",
                retryable=True,
            ) from exc
