import hmac
from fastapi import Header, HTTPException, status
from app.core.config import get_settings


def verify_internal_token(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> None:
    """
    Enforces constant-time shared internal token authentication for worker-to-AI-engine calls.
    Fails closed unless APP_ENV is explicitly 'test' with no token configured.
    """
    settings = get_settings()
    expected = (settings.ai_engine_internal_token or "").strip()

    if not expected:
        if settings.app_env.strip().lower() == "test":
            return
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "errorCode": "INTERNAL_AUTH_NOT_CONFIGURED",
                "message": "AI Engine internal service token is not configured.",
            },
        )

    provided = (x_internal_token or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "errorCode": "INVALID_INTERNAL_TOKEN",
                "message": "Invalid or missing internal service token.",
            },
        )
