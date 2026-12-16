from dataclasses import dataclass, field
from datetime import datetime, timezone
from threading import Lock
from typing import Any


@dataclass
class InternalMediaJob:
    job_id: str
    media_asset_id: str
    operation: str
    status: str
    request_id: str
    error_code: str | None = None
    error_message: str | None = None
    result: dict[str, Any] | None = None
    updated_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


class InMemoryJobTracker:
    """Thread-safe tracker for internal media processing job inspection."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._jobs: dict[str, InternalMediaJob] = {}

    def record(self, job: InternalMediaJob) -> None:
        with self._lock:
            job.updated_at = datetime.now(timezone.utc).isoformat()
            self._jobs[job.job_id] = job

    def get(self, job_id: str) -> InternalMediaJob | None:
        with self._lock:
            return self._jobs.get(job_id)


job_tracker = InMemoryJobTracker()
