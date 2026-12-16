from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_endpoint_returns_ok() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "ai-engine"
    assert "pythonVersion" in payload


def test_ready_endpoint_reports_dependency_checks() -> None:
    response = client.get("/ready")
    assert response.status_code in (200, 503)
    payload = response.json()
    assert payload["service"] == "ai-engine"
    assert "checks" in payload
    assert "ffmpeg" in payload["checks"]
    assert "ffprobe" in payload["checks"]
    assert "storage" in payload["checks"]
