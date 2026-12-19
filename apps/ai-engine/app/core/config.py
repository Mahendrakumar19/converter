from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Configuration for the AI Processing Engine loaded from environment variables."""

    app_name: str = "Enterprise AI Localization Engine"
    app_env: str = "development"
    log_level: str = "info"
    ai_engine_internal_token: str = ""
    local_storage_root: str = "./storage"
    temp_work_dir: str = "./tmp/ai-engine-media"

    # S3 / MinIO Object Storage
    s3_endpoint: str = "http://localhost:9000"
    s3_region: str = "us-east-1"
    s3_bucket: str = "localization-media"
    s3_access_key: str = "minioadmin"
    s3_secret_key: str = "minioadmin_change_me"
    s3_force_path_style: bool = True

    # Media Limits & Processing Timeouts
    max_upload_size_mb: int = 2048
    max_video_duration_seconds: float = 7200.0
    ffprobe_timeout_seconds: int = 30
    ffmpeg_timeout_seconds: int = 600
    min_free_disk_mb: int = 512

    # Phase 3: faster-whisper Speech Recognition Configuration
    whisper_model_size: str = "small"
    whisper_device: str = "cpu"
    whisper_compute_type: str = "int8"
    whisper_beam_size: int = 5
    whisper_vad_filter: bool = True
    whisper_word_timestamps: bool = True
    whisper_batch_size: int = 1
    whisper_model_cache_dir: str = "./models/whisper"
    whisper_low_confidence_threshold: float = 0.6
    max_transcription_audio_duration_seconds: float = 7200.0
    transcription_timeout_seconds: int = 1800

    # Phase 4: Translation Engine Configuration
    translation_provider: str = "ollama"
    translation_model: str = "qwen2.5:3b"
    translation_timeout_seconds: int = 120
    translation_max_retries: int = 3
    translation_batch_size: int = 5
    translation_context_window: int = 2
    translation_max_chars_per_request: int = 12000
    translation_max_length_ratio: float = 3.5
    translation_evaluator_provider: str = ""
    translation_evaluator_model: str = ""
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_api_key: str = ""
    gemini_api_key: str = ""
    sarvam_api_key: str = ""
    elevenlabs_api_key: str = ""
    elevenlabs_model_id: str = "eleven_v4"
    reviewed_dubbing_provider: str = "auto"

    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def storage_path(self) -> Path:
        return Path(self.local_storage_root).resolve()

    @property
    def temp_path(self) -> Path:
        return Path(self.temp_work_dir).resolve()

    @property
    def whisper_cache_path(self) -> Path:
        return Path(self.whisper_model_cache_dir).resolve()

    @property
    def max_upload_size_bytes(self) -> int:
        return self.max_upload_size_mb * 1024 * 1024


@lru_cache
def get_settings() -> Settings:
    return Settings()
