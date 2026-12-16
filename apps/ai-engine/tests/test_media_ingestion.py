import json
import subprocess
from pathlib import Path
from unittest.mock import MagicMock, patch
import pytest
from fastapi.testclient import TestClient
from app.core.config import Settings, get_settings
from app.main import app
from app.services.audio_extractor import extract_audio_from_remote_media
from app.services.media_probe import MediaValidationError, probe_and_validate_media


def _make_settings(tmp_path: Path) -> Settings:
    return Settings(
        ai_engine_internal_token="test-internal-secret",
        temp_work_dir=str(tmp_path / "tmp"),
        max_upload_size_mb=100,
        max_video_duration_seconds=3600.0,
        min_free_disk_mb=1,
    )


def test_internal_endpoints_require_valid_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AI_ENGINE_INTERNAL_TOKEN", "secret-token")
    get_settings.cache_clear()
    client = TestClient(app)

    res = client.post(
        "/internal/media/validate",
        json={
            "media_asset_id": "m1",
            "bucket": "b1",
            "object_key": "k1",
        },
    )
    assert res.status_code == 401
    get_settings.cache_clear()


def test_ffprobe_validates_valid_mp4_metadata(tmp_path: Path) -> None:
    video_file = tmp_path / "sample.mp4"
    video_file.write_bytes(b"\x00\x00\x00\x20ftypisom" + b"0" * 512)
    settings = _make_settings(tmp_path)

    ffprobe_json = {
        "format": {"format_name": "mov,mp4,m4a,3gp,3g2,mj2", "duration": "61.25", "bit_rate": "1200000"},
        "streams": [
            {
                "codec_type": "video",
                "codec_name": "h264",
                "width": 1920,
                "height": 1080,
                "avg_frame_rate": "30000/1001",
            },
            {
                "codec_type": "audio",
                "codec_name": "aac",
                "sample_rate": "48000",
                "channels": 2,
            },
        ],
    }

    with (
        patch("shutil.which", return_value="/usr/bin/ffprobe"),
        patch(
            "subprocess.run",
            return_value=subprocess.CompletedProcess(
                args=[], returncode=0, stdout=json.dumps(ffprobe_json), stderr=""
            ),
        ),
    ):
        meta = probe_and_validate_media(video_file, settings)

    assert meta.duration_seconds == 61.25
    assert meta.width == 1920
    assert meta.height == 1080
    assert meta.frame_rate == 29.97
    assert meta.video_codec == "h264"
    assert meta.audio_codec == "aac"
    assert meta.has_audio_stream is True


def test_ffprobe_rejects_corrupted_file(tmp_path: Path) -> None:
    corrupt_file = tmp_path / "corrupt.mp4"
    corrupt_file.write_bytes(b"not-a-real-mp4")
    settings = _make_settings(tmp_path)

    with (
        patch("shutil.which", return_value="/usr/bin/ffprobe"),
        patch(
            "subprocess.run",
            return_value=subprocess.CompletedProcess(
                args=[], returncode=1, stdout="", stderr="moov atom not found"
            ),
        ),
    ):
        with pytest.raises(MediaValidationError) as exc:
            probe_and_validate_media(corrupt_file, settings)

    assert exc.value.error_code == "CORRUPTED_MEDIA_FILE"


def test_ffprobe_rejects_missing_audio_stream(tmp_path: Path) -> None:
    video_file = tmp_path / "silent.mp4"
    video_file.write_bytes(b"\x00\x00\x00\x20ftypisom" + b"0" * 256)
    settings = _make_settings(tmp_path)

    ffprobe_json = {
        "format": {"format_name": "mp4", "duration": "15.0"},
        "streams": [
            {
                "codec_type": "video",
                "codec_name": "h264",
                "width": 1280,
                "height": 720,
                "avg_frame_rate": "30/1",
            }
        ],
    }

    with (
        patch("shutil.which", return_value="/usr/bin/ffprobe"),
        patch(
            "subprocess.run",
            return_value=subprocess.CompletedProcess(
                args=[], returncode=0, stdout=json.dumps(ffprobe_json), stderr=""
            ),
        ),
    ):
        with pytest.raises(MediaValidationError) as exc:
            probe_and_validate_media(video_file, settings)

    assert exc.value.error_code == "MISSING_AUDIO_STREAM"


def test_ffmpeg_extracts_audio_and_cleans_temp_directory(tmp_path: Path) -> None:
    settings = _make_settings(tmp_path)
    storage_mock = MagicMock()

    def fake_download(_bucket: str, _key: str, dest: Path) -> None:
        dest.write_bytes(b"\x00\x00\x00\x20ftypisom" + b"0" * 512)

    storage_mock.download_to_file.side_effect = fake_download

    ffprobe_json = {
        "format": {"format_name": "mp4", "duration": "10.0"},
        "streams": [
            {"codec_type": "video", "codec_name": "h264", "width": 1280, "height": 720, "avg_frame_rate": "30/1"},
            {"codec_type": "audio", "codec_name": "aac", "sample_rate": "44100", "channels": 2},
        ],
    }

    def fake_subprocess_run(cmd: list[str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        if "ffprobe" in cmd[0]:
            return subprocess.CompletedProcess(args=cmd, returncode=0, stdout=json.dumps(ffprobe_json), stderr="")
        output_wav = Path(cmd[-1])
        output_wav.write_bytes(b"RIFF" + b"\x00" * 128)
        return subprocess.CompletedProcess(args=cmd, returncode=0, stdout="", stderr="")

    with (
        patch("shutil.which", side_effect=lambda name: f"/usr/bin/{name}"),
        patch("subprocess.run", side_effect=fake_subprocess_run),
    ):
        result = extract_audio_from_remote_media(
            bucket="localization-media",
            source_object_key="organizations/org1/projects/p1/originals/a.mp4",
            target_audio_key="organizations/org1/projects/p1/extracted-audio/m1-processing.wav",
            sample_rate=16000,
            channels=1,
            settings=settings,
            storage_client=storage_mock,
        )

    assert result.sample_rate == 16000
    assert result.channels == 1
    assert result.codec == "pcm_s16le"
    assert result.file_size_bytes == 132
    storage_mock.upload_file.assert_called_once()
    assert list(settings.temp_path.glob("extract_*")) == []
