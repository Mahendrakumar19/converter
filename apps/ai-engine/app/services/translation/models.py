from dataclasses import dataclass, field
from typing import Any


@dataclass
class GlossaryEntryInput:
    source_term: str
    preferred_term: str
    do_not_translate: bool = False
    case_sensitive: bool = False
    context: str | None = None


@dataclass
class TranslationConfiguration:
    provider: str
    model: str
    timeout_seconds: int = 120
    max_retries: int = 3
    batch_size: int = 5
    context_window: int = 2
    max_chars_per_request: int = 12000
    max_length_ratio: float = 3.5


@dataclass
class TranslationSegmentInput:
    source_transcript_segment_id: str
    segment_index: int
    text: str
    start_time: float
    end_time: float


@dataclass
class TranslationRequest:
    job_id: str
    organization_id: str
    source_language: str
    target_language: str
    segments: list[TranslationSegmentInput]
    glossary: dict[str, str] = field(default_factory=dict)
    glossary_entries: list[GlossaryEntryInput] = field(default_factory=list)


@dataclass
class QualityIssueOutput:
    severity: str  # ERROR | WARNING | INFO
    code: str
    message: str


@dataclass
class TranslationSegmentOutput:
    source_transcript_segment_id: str
    segment_index: int
    source_text: str
    translated_text: str
    start_time: float
    end_time: float
    status: str  # COMPLETED | FLAGGED | FAILED
    warnings: list[str] = field(default_factory=list)
    validation_issues: list[QualityIssueOutput] = field(default_factory=list)
    error_message: str | None = None


@dataclass
class ProviderBatchResult:
    translations: dict[int, str]
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: int = 0


@dataclass
class TranslationResponse:
    provider: str
    model: str
    source_language: str
    target_language: str
    total_segments: int
    completed_segments: int
    failed_segments: int
    segments: list[TranslationSegmentOutput]
    usage_metadata: dict[str, Any] = field(default_factory=dict)
    validation_summary: dict[str, Any] = field(default_factory=dict)
    evaluator_model: str | None = None
    evaluated_at: str | None = None
