import contextvars
from datetime import datetime, timezone
import json
import logging
import re

request_id_ctx: contextvars.ContextVar[str] = contextvars.ContextVar(
    "request_id", default="-"
)

SECRET_PATTERN = re.compile(
    r"(Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{20,}|X-Amz-Signature=[A-Za-z0-9]+)",
    re.IGNORECASE,
)


def redact_secrets(text: str) -> str:
    return SECRET_PATTERN.sub("[REDACTED]", text)


class JsonLogFormatter(logging.Formatter):
    """Structured JSON log formatter with request correlation ID and secret redaction."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "service": "ai-engine",
            "logger": record.name,
            "requestId": request_id_ctx.get(),
            "message": redact_secrets(record.getMessage()),
        }
        if record.exc_info:
            payload["exception"] = redact_secrets(self.formatException(record.exc_info))
        return json.dumps(payload, ensure_ascii=False)


def configure_structured_logging(level: str = "info") -> None:
    root = logging.getLogger()
    numeric_level = getattr(logging, level.upper(), logging.INFO)
    root.setLevel(numeric_level)
    handler = logging.StreamHandler()
    handler.setFormatter(JsonLogFormatter())
    root.handlers = [handler]
