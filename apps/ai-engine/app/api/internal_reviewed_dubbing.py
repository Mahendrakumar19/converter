import base64
import logging
import math
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4
import wave
from urllib.parse import urlsplit
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Depends, HTTPException
import httpx

from app.services.sarvam_keys import sarvam_keys, sarvam_post
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.core.security import verify_internal_token
from app.services.storage_client import S3StorageClient

router = APIRouter(
    prefix="/internal/reviewed-dubbing",
    dependencies=[Depends(verify_internal_token)],
)
RATE = 16000
MAX_DUB_SPEEDUP = 1.15
MIN_CUE_PAUSE = 0.1
LANGUAGES = {
    f"{code}-IN" for code in ("as", "bn", "en", "gu", "hi", "kn", "ml", "mr", "od", "pa", "ta", "te")
}
logger = logging.getLogger(__name__)


class Cue(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    max_end: float | None = Field(default=None, gt=0)
    text: str = Field(min_length=1, max_length=1000)


class RenderRequest(BaseModel):
    bucket: str
    video_key: str
    audio_key: str
    target_prefix: str
    language: str
    duration: float = Field(gt=0)
    cues: list[Cue] = Field(min_length=1)


class AutomaticMuxRequest(BaseModel):
    bucket: str
    video_key: str
    audio_url: str
    output_key: str


def _download_dub_audio(url: str, destination: Path) -> None:
    address = urlsplit(url)
    host = address.hostname or ""
    if (
        address.scheme != "https"
        or not (host in {"saas-prod-studio-app.s3.amazonaws.com", "api.sarvam.ai"}
                or host.endswith(".blob.core.windows.net"))
        or address.username or address.password or address.port not in (None, 443)
    ):
        raise HTTPException(400, "Unexpected Sarvam export address.")

    with httpx.Client(timeout=15, follow_redirects=False, trust_env=False) as client:
        with client.stream("GET", url, headers={"Range": "bytes=0-0"}) as first:
            first.raise_for_status()
            if first.status_code == 200:
                with destination.open("wb") as output:
                    for data in first.iter_bytes():
                        output.write(data)
                return
            size = int(first.headers["content-range"].rsplit("/", 1)[1])
            first.read()

        chunk = 256 * 1024

        def fetch_range(start: int) -> bytes:
            end = min(start + chunk, size) - 1
            for attempt in range(3):
                try:
                    response = client.get(url, headers={"Range": f"bytes={start}-{end}"})
                    response.raise_for_status()
                    if response.headers.get("content-range") != f"bytes {start}-{end}/{size}" or len(response.content) != end - start + 1:
                        raise ValueError("Invalid Sarvam audio range.")
                    return response.content
                except (httpx.HTTPError, ValueError):
                    if attempt == 2:
                        raise
            raise RuntimeError("Unreachable range retry state.")

        with destination.open("wb") as output, ThreadPoolExecutor(max_workers=8) as pool:
            starts = range(0, size, chunk)
            for index in range(0, len(starts), 8):
                for data in pool.map(fetch_range, starts[index:index + 8]):
                    output.write(data)


@router.post("/mux-automatic")
def mux_automatic(payload: AutomaticMuxRequest, settings: Settings = Depends(get_settings)) -> dict:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(503, "FFmpeg is unavailable for dubbing.")
    settings.temp_path.mkdir(parents=True, exist_ok=True)
    storage = S3StorageClient(settings)
    try:
        with TemporaryDirectory(prefix="automatic-dub-", dir=settings.temp_path) as temp:
            original, audio, video = (Path(temp) / name for name in ("original", "dub.wav", "dub.mp4"))
            storage.download_to_file(payload.bucket, payload.video_key, original)
            _download_dub_audio(payload.audio_url, audio)
            subprocess.run(
                [ffmpeg, "-nostdin", "-loglevel", "error", "-y", "-i", str(original), "-i", str(audio),
                 "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                 "-movflags", "+faststart", str(video)],
                check=True, capture_output=True, timeout=settings.ffmpeg_timeout_seconds,
            )
            storage.upload_file(video, payload.bucket, payload.output_key, "video/mp4")
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("Automatic dub assembly failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Could not assemble the dubbed video from its audio export.") from exc
    return {"status": "completed"}
    elevenlabs_api_key: str | None = None
    sarvam_api_key: str | None = None
    indicf5_api_url: str | None = None
    reviewed_dubbing_provider: str | None = None


def _timestamp(seconds: float) -> str:
    millis = round(seconds * 1000)
    return f"{millis // 3600000:02}:{millis // 60000 % 60:02}:{millis // 1000 % 60:02},{millis % 1000:03}"


def _fit_cue(cue: Cue, frames: int, previous_end: int, next_start: float) -> tuple[int, int, float]:
    original_start = round(cue.start * RATE)
    after_previous = previous_end + round(MIN_CUE_PAUSE * RATE) if previous_end else 0
    start = max(original_start, after_previous)
    preferred_end = round(cue.end * RATE)
    pause_end = max(preferred_end, round((next_start - MIN_CUE_PAUSE) * RATE))
    available_end = round(cue.max_end * RATE) if cue.max_end is not None else pause_end
    natural_length = min(frames, available_end - start)
    length = max(preferred_end - start, natural_length, math.ceil(frames / MAX_DUB_SPEEDUP))
    return start, start + length, max(1.0, frames / length)


def _resolve_providers(settings: Settings) -> list[str]:
    mode = (settings.reviewed_dubbing_provider or "auto").strip().lower()
    has_elevenlabs = bool(settings.elevenlabs_api_key.strip())
    has_sarvam = bool(sarvam_keys(settings.sarvam_api_key))
    if mode == "elevenlabs":
        return ["elevenlabs"] if has_elevenlabs else []
    if mode == "sarvam":
        return ["sarvam"] if has_sarvam else []
    providers: list[str] = []
    if has_elevenlabs:
        providers.append("elevenlabs")
    if has_sarvam:
        providers.append("sarvam")
    return providers


def _synthesize_elevenlabs(
    cues: list[Cue],
    language: str,
    reference_bytes: bytes,
    settings: Settings,
) -> list[bytes]:
    lang_code = language.split("-", 1)[0].lower()
    lang_code = "or" if lang_code == "od" else lang_code
    headers = {"xi-api-key": settings.elevenlabs_api_key.strip()}
    with httpx.Client(timeout=120, headers=headers) as client:
        clone_resp = client.post(
            "https://api.elevenlabs.io/v1/voices/add",
            data={"name": f"dub-{uuid4().hex[:8]}"},
            files={"files": ("reference.wav", reference_bytes, "audio/wav")},
        )
        if not clone_resp.is_success:
            if clone_resp.status_code in (401, 403):
                raise HTTPException(
                    502, "ElevenLabs denied voice cloning. Check Voices write access and the account plan."
                )
            raise HTTPException(
                502,
                f"ElevenLabs rejected voice cloning (HTTP {clone_resp.status_code}).",
            )
        clone = clone_resp.json()
        voice_id = clone.get("voice_id") if isinstance(clone, dict) else None
        if not isinstance(voice_id, str) or not voice_id:
            raise HTTPException(502, "ElevenLabs returned no voice_id.")
        try:
            if clone.get("requires_verification"):
                raise HTTPException(502, "ElevenLabs requires verification for this voice clone.")
            segments: list[bytes] = []
            for index, cue in enumerate(cues, 1):
                tts_resp = client.post(
                    f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}",
                    json={
                        "text": cue.text,
                        "model_id": settings.elevenlabs_model_id,
                        "language_code": lang_code,
                    },
                )
                if not tts_resp.is_success or not tts_resp.content:
                    if tts_resp.status_code in (401, 403):
                        raise HTTPException(
                            502, "ElevenLabs denied synthesis. Check Text to Speech access and the account plan."
                        )
                    raise HTTPException(
                        502,
                        f"ElevenLabs rejected speech generation for segment {index} (HTTP {tts_resp.status_code}).",
                    )
                segments.append(tts_resp.content)
            return segments
        finally:
            try:
                client.delete(f"https://api.elevenlabs.io/v1/voices/{voice_id}").raise_for_status()
            except httpx.HTTPError:
                logger.warning("Failed to delete temporary ElevenLabs voice %s", voice_id)


def _synthesize_sarvam(
    cues: list[Cue],
    language: str,
    reference_bytes: bytes,
    settings: Settings,
) -> list[bytes]:
    keys = sarvam_keys(settings.sarvam_api_key)
    segments: list[bytes] = []
    with httpx.Client(timeout=120) as client:
        for index, cue in enumerate(cues, 1):
            response = sarvam_post(
                client, keys, "https://api.sarvam.ai/voices/clone",
                data={"text": cue.text, "language_code": language},
                files={"ref_audio": ("reference.wav", reference_bytes, "audio/wav")},
            )
            if not response.is_success:
                raise HTTPException(
                    502,
                    f"Sarvam rejected speech generation for segment {index} (HTTP {response.status_code}).",
                )
            data = response.json()
            data = data.get("data", data)
            encoded = data.get("audio_b64") or data.get("audio")
            if not isinstance(encoded, str):
                raise HTTPException(502, "Sarvam returned no audio.")
            segments.append(base64.b64decode(encoded, validate=True))
    return segments


def _synthesize_with_fallback(
    cues: list[Cue],
    language: str,
    reference_bytes: bytes,
    settings: Settings,
) -> list[bytes]:
    providers = _resolve_providers(settings)
    if not providers:
        raise HTTPException(
            503,
            "No configured reviewed dubbing provider supports this language.",
        )
    failures = []
    for provider in providers:
        try:
            if provider == "elevenlabs":
                return _synthesize_elevenlabs(cues, language, reference_bytes, settings)
            return _synthesize_sarvam(cues, language, reference_bytes, settings)
        except (HTTPException, httpx.HTTPError, ValueError) as err:
            reason = err.detail if isinstance(err, HTTPException) else f"{provider} response or connection failed."
            failures.append(reason)
            logger.warning("Reviewed dubbing provider %s failed: %s", provider, reason)
    raise HTTPException(502, " ".join(failures))


def _render(payload: RenderRequest, settings: Settings, folder: Path) -> None:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(503, "FFmpeg is unavailable for reviewed dubbing.")
    storage = S3StorageClient(settings)

    def convert(*args: str) -> None:
        subprocess.run(
            [ffmpeg, "-nostdin", "-loglevel", "error", "-y", *args],
            check=True, capture_output=True, timeout=settings.ffmpeg_timeout_seconds,
        )

    original = folder / "original-media"
    source_audio = folder / "original.wav"
    reference = folder / "reference.wav"
    storage.download_to_file(payload.bucket, payload.video_key, original)
    storage.download_to_file(payload.bucket, payload.audio_key, source_audio)
    pcm_options = ("-ac", "1", "-ar", str(RATE), "-c:a", "pcm_s16le")
    convert("-ss", f"{payload.cues[0].start:.3f}", "-i", str(source_audio),
            "-t", "15", *pcm_options, str(reference))
    reference_bytes = reference.read_bytes()

    synthesized_segments = _synthesize_with_fallback(
        payload.cues, payload.language, reference_bytes, settings
    )
    audio = folder / "audio.wav"
    natural = folder / "natural.wav"
    subtitles = folder / "subtitles.srt"
    video = folder / "dub.mp4"
    subtitle_ranges = []

    with (
        wave.open(str(audio), "wb") as matched,
        wave.open(str(natural), "wb") as uncut,
    ):
        for output in (matched, uncut):
            output.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        next_frame = 0
        for index, (cue, raw_bytes) in enumerate(zip(payload.cues, synthesized_segments, strict=True), 1):
            raw = folder / "generated-media"
            raw.write_bytes(raw_bytes)
            normalized = folder / "segment.wav"
            convert("-i", str(raw), *pcm_options, str(normalized))
            with wave.open(str(normalized), "rb") as segment:
                frames = segment.getnframes()
                if not frames:
                    raise HTTPException(502, "TTS provider returned an empty segment.")
                uncut.writeframesraw(segment.readframes(frames))
            next_start = payload.cues[index].start if index < len(payload.cues) else payload.duration
            start, end, speed = _fit_cue(cue, frames, next_frame, next_start)
            fit = folder / "fitted.wav"
            if speed > 1:
                convert("-i", str(normalized), "-af", f"atempo={speed:.9f}", *pcm_options, str(fit))
            else:
                fit = normalized
            with wave.open(str(fit), "rb") as segment:
                pcm = segment.readframes(segment.getnframes())
            end = max(end, start + len(pcm) // 2)
            subtitle_ranges.append((start / RATE, end / RATE))
            matched.writeframesraw(bytes((start - next_frame) * 2))
            matched.writeframesraw(pcm)
            matched.writeframesraw(bytes((end - start) * 2 - len(pcm)))
            next_frame = end
        output_frames = max(round(payload.duration * RATE), next_frame)
        matched.writeframesraw(bytes((output_frames - next_frame) * 2))

    subtitles.write_text("\n".join(
        f"{index}\n{_timestamp(start)} --> {_timestamp(end)}\n{cue.text.strip()}\n"
        for index, (cue, (start, end)) in enumerate(zip(payload.cues, subtitle_ranges, strict=True), 1)
    ), encoding="utf-8")
    convert("-i", str(original), "-i", str(audio), "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p", "-c:a", "aac",
            "-vf", f"tpad=stop_mode=clone:stop_duration={output_frames / RATE:.6f}",
            "-t", f"{output_frames / RATE:.6f}", "-movflags", "+faststart", str(video))
    for file, content_type in ((video, "video/mp4"), (audio, "audio/wav"),
                               (natural, "audio/wav"), (subtitles, "application/x-subrip")):
        storage.upload_file(file, payload.bucket, f"{payload.target_prefix}/{file.name}", content_type)


@router.post("/render")
def render(payload: RenderRequest, settings: Settings = Depends(get_settings)) -> dict:
    overrides = {
        k: v.strip()
        for k, v in {
            "elevenlabs_api_key": payload.elevenlabs_api_key,
            "sarvam_api_key": payload.sarvam_api_key,
            "indicf5_api_url": payload.indicf5_api_url,
            "reviewed_dubbing_provider": payload.reviewed_dubbing_provider,
        }.items()
        if isinstance(v, str) and v.strip()
    }
    if overrides:
        settings = settings.model_copy(update=overrides)
    if payload.language not in LANGUAGES:
        raise HTTPException(400, "Unsupported reviewed dubbing language.")
    if not _resolve_providers(settings):
        raise HTTPException(503, "No configured reviewed dubbing provider supports this language.")
    previous_end = 0
    for cue in payload.cues:
        start, end = round(cue.start * RATE), round(cue.end * RATE)
        if start < previous_end or end <= start or end > round(payload.duration * RATE) or not cue.text.strip():
            raise HTTPException(400, "Reviewed segments must be ordered, non-overlapping, and within the video.")
        max_end = round(cue.max_end * RATE) if cue.max_end is not None else end
        if max_end < end or max_end > round(payload.duration * RATE):
            raise HTTPException(400, "A reviewed segment cannot extend beyond the video.")
        previous_end = max_end
    settings.temp_path.mkdir(parents=True, exist_ok=True)
    try:
        with TemporaryDirectory(prefix="reviewed-dub-", dir=settings.temp_path) as name:
            _render(payload, settings, Path(name))
    except HTTPException:
        raise
    except (httpx.HTTPError, subprocess.SubprocessError, OSError, ValueError, wave.Error) as err:
        raise HTTPException(502, "Could not synthesize or render the reviewed audio.") from err
    return {"status": "completed"}
