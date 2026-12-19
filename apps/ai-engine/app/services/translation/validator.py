from datetime import datetime, timezone
import re
from typing import Any
from app.services.translation.models import (
    QualityIssueOutput,
    TranslationSegmentInput,
)

# Unicode script detectors
HANGUL_RE = re.compile(r"[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
CYRILLIC_RE = re.compile(r"[\u0400-\u04FF]")
ARABIC_RE = re.compile(r"[\u0600-\u06FF]")
CJK_RE = re.compile(r"[\u4E00-\u9FFF]")
KANA_RE = re.compile(r"[\u3040-\u30FF]")
LATIN_WORD_RE = re.compile(r"[A-Za-z]{2,}")

# Integrity detectors
REPLACEMENT_CHAR_RE = re.compile(r"[\uFFFD\x00-\x08\x0B\x0C\x0E-\x1F]")
PLACEHOLDER_RE = re.compile(r"(\{\{[^}]+\}\}|\{[A-Za-z0-9_]+\}|%[sdif])")
NUMBER_RE = re.compile(r"\b\d+(?:[.,]\d+)?\b")
HTML_TAG_RE = re.compile(r"<[a-zA-Z/][^>]*>")


class TranslationQualityValidator:
    """
    Configurable translation quality validator.
    Distinguishes ERROR (cannot be accepted), WARNING (human review recommended),
    and INFO (informational observation). Never rewrites translations.
    """

    def __init__(self, max_length_ratio: float = 3.5) -> None:
        self._max_length_ratio = max(1.5, max_length_ratio)

    def validate_segment(
        self,
        source_seg: TranslationSegmentInput,
        translated_text: str | None,
        source_language: str,
        target_language: str,
        seen_translations: dict[str, str],
    ) -> tuple[str, list[QualityIssueOutput], list[str], str | None]:
        issues: list[QualityIssueOutput] = []
        src = source_seg.text.strip()
        tgt_lang = target_language.strip().lower()
        src_lang = source_language.strip().lower()

        if translated_text is None or not translated_text.strip():
            issues.append(
                QualityIssueOutput(
                    severity="ERROR",
                    code="EMPTY_TRANSLATION",
                    message="Translation output is empty.",
                )
            )
            return (
                "FAILED",
                issues,
                [f"ERROR: {issues[0].code}: {issues[0].message}"],
                issues[0].message,
            )

        text = translated_text.strip()

        # 1. Invalid Unicode / control characters (ERROR)
        if REPLACEMENT_CHAR_RE.search(text):
            issues.append(
                QualityIssueOutput(
                    severity="ERROR",
                    code="INVALID_UNICODE",
                    message="Translation contains invalid Unicode replacement or control characters.",
                )
            )

        # 2. Unexpected script checks (ERROR)
        if tgt_lang != "ko" and HANGUL_RE.search(text):
            issues.append(
                QualityIssueOutput(
                    severity="ERROR",
                    code="UNEXPECTED_SCRIPT_HANGUL",
                    message=f"Unexpected Korean Hangul characters detected in '{tgt_lang}' output.",
                )
            )

        if tgt_lang not in ("ja", "zh-cn") and (CJK_RE.search(text) or KANA_RE.search(text)):
            issues.append(
                QualityIssueOutput(
                    severity="ERROR",
                    code="UNEXPECTED_SCRIPT_CJK",
                    message=f"Unexpected CJK/Kana characters detected in '{tgt_lang}' output.",
                )
            )

        if tgt_lang not in ("ru", "uk") and CYRILLIC_RE.search(text):
            issues.append(
                QualityIssueOutput(
                    severity="ERROR",
                    code="UNEXPECTED_SCRIPT_CYRILLIC",
                    message=f"Unexpected Cyrillic characters detected in '{tgt_lang}' output.",
                )
            )

        if tgt_lang not in ("ar", "ks", "sd", "ur") and ARABIC_RE.search(text):
            issues.append(
                QualityIssueOutput(
                    severity="ERROR",
                    code="UNEXPECTED_SCRIPT_ARABIC",
                    message=f"Unexpected Arabic characters detected in '{tgt_lang}' output.",
                )
            )

        # 3. Broken placeholders (ERROR)
        src_placeholders = sorted(PLACEHOLDER_RE.findall(src))
        if src_placeholders:
            tgt_placeholders = sorted(PLACEHOLDER_RE.findall(text))
            if src_placeholders != tgt_placeholders:
                issues.append(
                    QualityIssueOutput(
                        severity="ERROR",
                        code="BROKEN_PLACEHOLDERS",
                        message=f"Placeholders mismatch: expected {src_placeholders}, got {tgt_placeholders}.",
                    )
                )

        # 4. Target script checks for Hindi without rejecting natural English brand/tech terms
        if tgt_lang == "hi":
            has_devanagari = bool(DEVANAGARI_RE.search(text))
            has_latin = bool(LATIN_WORD_RE.search(text))
            if not has_devanagari:
                issues.append(
                    QualityIssueOutput(
                        severity="WARNING",
                        code="NO_DEVANAGARI_SCRIPT",
                        message="Hindi output contains no Devanagari characters; verify if intentional.",
                    )
                )
            elif has_latin:
                issues.append(
                    QualityIssueOutput(
                        severity="INFO",
                        code="MIXED_HINDI_ENGLISH_TERMS",
                        message="Translation naturally mixes Devanagari Hindi with English brand or technical terms.",
                    )
                )

        # 5. Missing numbers (WARNING)
        src_numbers = NUMBER_RE.findall(src)
        if src_numbers:
            missing_nums = [n for n in src_numbers if n not in text]
            if missing_nums and tgt_lang != "hi":
                issues.append(
                    QualityIssueOutput(
                        severity="WARNING",
                        code="MISSING_NUMBERS",
                        message=f"Numeric values {missing_nums} from source were not found verbatim in translation.",
                    )
                )

        # 6. Untranslated source text (WARNING)
        if (
            src_lang != tgt_lang
            and len(src) >= 25
            and text.lower() == src.lower()
        ):
            issues.append(
                QualityIssueOutput(
                    severity="WARNING",
                    code="UNTRANSLATED_SOURCE",
                    message="Translated text is identical to source text.",
                )
            )

        # 7. Unexpected HTML/markup introduced by LLM (WARNING)
        if HTML_TAG_RE.search(text) and not HTML_TAG_RE.search(src):
            issues.append(
                QualityIssueOutput(
                    severity="WARNING",
                    code="UNEXPECTED_MARKUP",
                    message="Translation introduced HTML/markup tags not present in source.",
                )
            )

        # 8. Unusual length ratio (WARNING)
        max_allowed = max(120, int(max(1, len(src)) * self._max_length_ratio))
        if len(text) > max_allowed:
            issues.append(
                QualityIssueOutput(
                    severity="WARNING",
                    code="UNUSUALLY_LONG_TRANSLATION",
                    message=f"Translation length ({len(text)}) exceeds {self._max_length_ratio}x source length ({len(src)}).",
                )
            )

        # 9. Duplicate segment output for distinct non-trivial source (WARNING)
        normalized_tgt = text.lower()
        if len(src) >= 20 and normalized_tgt in seen_translations:
            prev_src = seen_translations[normalized_tgt]
            if prev_src.lower() != src.lower():
                issues.append(
                    QualityIssueOutput(
                        severity="WARNING",
                        code="DUPLICATE_TRANSLATION_OUTPUT",
                        message="Translation matches an earlier segment whose source text was different.",
                    )
                )
        seen_translations.setdefault(normalized_tgt, src)

        has_error = any(i.severity == "ERROR" for i in issues)
        has_warning = any(i.severity == "WARNING" for i in issues)

        if has_error:
            status = "FAILED"
        elif has_warning:
            status = "FLAGGED"
        else:
            status = "COMPLETED"

        warning_strings = [f"{i.severity}: {i.code}: {i.message}" for i in issues]
        error_msg = "; ".join(i.message for i in issues if i.severity == "ERROR") or None
        return status, issues, warning_strings, error_msg

    @staticmethod
    def build_summary(segments_issues: list[list[QualityIssueOutput]]) -> dict[str, Any]:
        error_count = sum(
            1 for seg in segments_issues for issue in seg if issue.severity == "ERROR"
        )
        warning_count = sum(
            1 for seg in segments_issues for issue in seg if issue.severity == "WARNING"
        )
        info_count = sum(
            1 for seg in segments_issues for issue in seg if issue.severity == "INFO"
        )
        return {
            "errorCount": error_count,
            "warningCount": warning_count,
            "infoCount": info_count,
            "hasErrors": error_count > 0,
            "checkedAt": datetime.now(timezone.utc).isoformat(),
        }
