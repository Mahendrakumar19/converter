from datetime import datetime, timezone
import logging
import threading
import time
from typing import Callable
from app.services.translation.models import (
    GlossaryEntryInput,
    QualityIssueOutput,
    TranslationConfiguration,
    TranslationRequest,
    TranslationResponse,
    TranslationSegmentInput,
    TranslationSegmentOutput,
)
from app.services.translation.provider import (
    TranslationProvider,
    TranslationProviderError,
)
from app.services.translation.validator import TranslationQualityValidator

logger = logging.getLogger(__name__)

SUPPORTED_LANGUAGES = {"en", "hi", "es", "fr", "de", "ja", "ko", "ar", "pt", "zh-cn"}


class TranslationCancelledError(Exception):
    """Raised when a running translation job is cooperatively cancelled."""


def validate_language_pair(source_language: str, target_language: str) -> tuple[str, str]:
    src = source_language.strip().lower()
    tgt = target_language.strip().lower()

    if tgt not in SUPPORTED_LANGUAGES:
        raise TranslationProviderError(
            "UNSUPPORTED_TARGET_LANGUAGE",
            f"Target language '{target_language}' is not supported. Supported: {', '.join(sorted(SUPPORTED_LANGUAGES))}.",
            status_code=400,
            retryable=False,
        )

    if src == tgt:
        raise TranslationProviderError(
            "SAME_SOURCE_AND_TARGET_LANGUAGE",
            f"Source and target language cannot both be '{tgt}'.",
            status_code=400,
            retryable=False,
        )

    return src, tgt


def validate_translated_segment(
    source_seg: TranslationSegmentInput,
    translated_text: str | None,
    target_language: str,
    source_language: str = "en",
) -> tuple[str, list[str], str | None]:
    """Backwards-compatible wrapper around TranslationQualityValidator."""
    validator = TranslationQualityValidator()
    seg_status, _, warning_strings, err_msg = validator.validate_segment(
        source_seg=source_seg,
        translated_text=translated_text,
        source_language=source_language,
        target_language=target_language,
        seen_translations={},
    )
    return seg_status, warning_strings, err_msg


class TranslationService:
    """Orchestrates context-aware batched translation, validation, retries, and usage tracking."""

    def __init__(
        self,
        provider: TranslationProvider,
        config: TranslationConfiguration,
        evaluator_provider: TranslationProvider | None = None,
    ) -> None:
        self._provider = provider
        self._config = config
        self._evaluator_provider = evaluator_provider
        self._validator = TranslationQualityValidator(
            max_length_ratio=config.max_length_ratio
        )

    def translate(
        self,
        request: TranslationRequest,
        on_stage: Callable[[str, int, int], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> TranslationResponse:
        src_lang, tgt_lang = validate_language_pair(
            request.source_language, request.target_language
        )

        if not request.segments:
            raise TranslationProviderError(
                "EMPTY_SOURCE_TRANSCRIPT",
                "Source transcript contains zero segments to translate.",
                status_code=422,
                retryable=False,
            )

        ordered_segments = sorted(request.segments, key=lambda s: s.segment_index)
        total_segments = len(ordered_segments)

        if on_stage:
            on_stage("PREPARING_CONTEXT", 0, 0)

        batches = self._build_batches(ordered_segments)
        translated_map: dict[int, str] = {}
        segment_errors: dict[int, str] = {}

        total_input_tokens = 0
        total_output_tokens = 0
        total_latency_ms = 0

        for batch_indices in batches:
            if cancel_event and cancel_event.is_set():
                raise TranslationCancelledError("Translation job cancelled by user.")

            batch_segs = [ordered_segments[i] for i in batch_indices]
            first_pos = batch_indices[0]
            last_pos = batch_indices[-1]
            ctx_win = max(0, self._config.context_window)

            preceding = ordered_segments[max(0, first_pos - ctx_win) : first_pos]
            following = ordered_segments[last_pos + 1 : last_pos + 1 + ctx_win]

            if on_stage:
                on_stage("TRANSLATING", len(translated_map), len(segment_errors))

            batch_result = self._translate_with_retry(
                src_lang,
                tgt_lang,
                batch_segs,
                preceding,
                following,
                request.glossary,
                request.glossary_entries,
            )
            total_input_tokens += batch_result.input_tokens
            total_output_tokens += batch_result.output_tokens
            total_latency_ms += batch_result.latency_ms

            for pos in batch_indices:
                seg = ordered_segments[pos]
                val = batch_result.translations.get(seg.segment_index)
                if val and val.strip():
                    translated_map[seg.segment_index] = val.strip()
                else:
                    # Targeted single-segment fallback if batch omitted a segment
                    try:
                        p_ctx = ordered_segments[max(0, pos - ctx_win) : pos]
                        f_ctx = ordered_segments[pos + 1 : pos + 1 + ctx_win]
                        single_res = self._translate_with_retry(
                            src_lang,
                            tgt_lang,
                            [seg],
                            p_ctx,
                            f_ctx,
                            request.glossary,
                            request.glossary_entries,
                        )
                        total_input_tokens += single_res.input_tokens
                        total_output_tokens += single_res.output_tokens
                        total_latency_ms += single_res.latency_ms
                        single_val = single_res.translations.get(seg.segment_index, "").strip()
                        if single_val:
                            translated_map[seg.segment_index] = single_val
                        else:
                            segment_errors[seg.segment_index] = (
                                "Provider omitted segment translation."
                            )
                    except TranslationProviderError as exc:
                        segment_errors[seg.segment_index] = exc.message

        if on_stage:
            on_stage("VALIDATING_TRANSLATION", len(translated_map), len(segment_errors))

        outputs: list[TranslationSegmentOutput] = []
        all_segment_issues: list[list[QualityIssueOutput]] = []
        seen_translations: dict[str, str] = {}
        completed_count = 0
        failed_count = 0

        for seg in ordered_segments:
            raw_translation = translated_map.get(seg.segment_index)
            if seg.segment_index in segment_errors and not raw_translation:
                missing_issue = QualityIssueOutput(
                    severity="ERROR",
                    code="MISSING_SEGMENT_OUTPUT",
                    message=segment_errors[seg.segment_index],
                )
                all_segment_issues.append([missing_issue])
                outputs.append(
                    TranslationSegmentOutput(
                        source_transcript_segment_id=seg.source_transcript_segment_id,
                        segment_index=seg.segment_index,
                        source_text=seg.text,
                        translated_text="",
                        start_time=seg.start_time,
                        end_time=seg.end_time,
                        status="FAILED",
                        warnings=["MISSING_SEGMENT_OUTPUT"],
                        validation_issues=[missing_issue],
                        error_message=segment_errors[seg.segment_index],
                    )
                )
                failed_count += 1
                continue

            seg_status, issues, warnings, err_msg = self._validator.validate_segment(
                source_seg=seg,
                translated_text=raw_translation,
                source_language=src_lang,
                target_language=tgt_lang,
                seen_translations=seen_translations,
            )
            all_segment_issues.append(issues)
            if seg_status == "FAILED":
                failed_count += 1
            else:
                completed_count += 1

            outputs.append(
                TranslationSegmentOutput(
                    source_transcript_segment_id=seg.source_transcript_segment_id,
                    segment_index=seg.segment_index,
                    source_text=seg.text,
                    translated_text=(raw_translation or "").strip(),
                    start_time=seg.start_time,
                    end_time=seg.end_time,
                    status=seg_status,
                    warnings=warnings,
                    validation_issues=issues,
                    error_message=err_msg,
                )
            )

        validation_summary = self._validator.build_summary(all_segment_issues)
        validation_summary["validator"] = "deterministic-validator-v1"
        evaluator_model: str | None = None
        evaluated_at: str | None = None
        if self._evaluator_provider is not None:
            evaluator_model = (
                f"{self._evaluator_provider.provider_name}:{self._evaluator_provider.model_name}"
            )
            evaluated_at = datetime.now(timezone.utc).isoformat()
            validation_summary["evaluatorProvider"] = self._evaluator_provider.provider_name

        return TranslationResponse(
            provider=self._provider.provider_name,
            model=self._provider.model_name,
            source_language=src_lang,
            target_language=tgt_lang,
            total_segments=total_segments,
            completed_segments=completed_count,
            failed_segments=failed_count,
            segments=outputs,
            usage_metadata={
                "provider": self._provider.provider_name,
                "model": self._provider.model_name,
                "inputTokens": total_input_tokens,
                "outputTokens": total_output_tokens,
                "providerLatencyMs": total_latency_ms,
                "sourceCharacters": sum(len(s.text) for s in ordered_segments),
                "targetCharacters": sum(len(o.translated_text) for o in outputs),
            },
            validation_summary=validation_summary,
            evaluator_model=evaluator_model,
            evaluated_at=evaluated_at,
        )

    def _build_batches(self, segments: list[TranslationSegmentInput]) -> list[list[int]]:
        batches: list[list[int]] = []
        current_batch: list[int] = []
        current_chars = 0
        max_batch = max(1, self._config.batch_size)
        max_chars = max(200, self._config.max_chars_per_request)

        for idx, seg in enumerate(segments):
            seg_len = len(seg.text)
            if current_batch and (
                len(current_batch) >= max_batch or current_chars + seg_len > max_chars
            ):
                batches.append(current_batch)
                current_batch = []
                current_chars = 0
            current_batch.append(idx)
            current_chars += seg_len

        if current_batch:
            batches.append(current_batch)
        return batches

    def _translate_with_retry(
        self,
        source_language: str,
        target_language: str,
        target_segments: list[TranslationSegmentInput],
        preceding_context: list[TranslationSegmentInput],
        following_context: list[TranslationSegmentInput],
        glossary: dict[str, str] | None,
        glossary_entries: list[GlossaryEntryInput] | None = None,
    ):
        max_attempts = max(1, self._config.max_retries)
        last_error: TranslationProviderError | None = None

        extra_kwargs = (
            {"glossary_entries": glossary_entries} if glossary_entries else {}
        )

        for attempt in range(1, max_attempts + 1):
            try:
                return self._provider.translate_batch(
                    source_language=source_language,
                    target_language=target_language,
                    target_segments=target_segments,
                    preceding_context=preceding_context,
                    following_context=following_context,
                    glossary=glossary,
                    **extra_kwargs,
                )
            except TranslationProviderError as exc:
                last_error = exc
                if not exc.retryable or attempt >= max_attempts:
                    raise
                backoff = min(8.0, 0.5 * (2 ** (attempt - 1)))
                logger.warning(
                    "Retryable translation provider error (%s), attempt %d/%d, sleeping %.1fs",
                    exc.error_code,
                    attempt,
                    max_attempts,
                    backoff,
                )
                time.sleep(backoff)

        assert last_error is not None
        raise last_error
