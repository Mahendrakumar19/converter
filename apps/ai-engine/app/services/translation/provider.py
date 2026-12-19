from abc import ABC, abstractmethod
import json
import re
from typing import Any
from app.services.translation.models import (
    GlossaryEntryInput,
    ProviderBatchResult,
    TranslationSegmentInput,
)

INDIAN_LANGUAGE_NAMES: dict[str, str] = {
    "hi": "Hindi",
    "as": "Assamese",
    "bn": "Bengali",
    "brx": "Bodo",
    "doi": "Dogri",
    "gu": "Gujarati",
    "kn": "Kannada",
    "ks": "Kashmiri",
    "kok": "Konkani",
    "mai": "Maithili",
    "ml": "Malayalam",
    "mni": "Manipuri (Meitei)",
    "mr": "Marathi",
    "ne": "Nepali",
    "or": "Odia",
    "pa": "Punjabi",
    "sa": "Sanskrit",
    "sat": "Santali",
    "sd": "Sindhi",
    "ta": "Tamil",
    "te": "Telugu",
    "ur": "Urdu",
}

LANGUAGE_DISPLAY_NAMES: dict[str, str] = {
    "en": "English",
    **INDIAN_LANGUAGE_NAMES,
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "ja": "Japanese",
    "ko": "Korean",
    "ar": "Arabic",
    "pt": "Portuguese",
    "zh-cn": "Chinese (Simplified)",
}


class TranslationProviderError(Exception):
    """Structured provider-independent error for translation failures."""

    def __init__(
        self,
        error_code: str,
        message: str,
        status_code: int = 502,
        retryable: bool = True,
    ) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


class TranslationProvider(ABC):
    """Abstract base interface decoupling business logic from LLM/NMT vendors."""

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """Short identifier of the translation provider (e.g., openai, gemini, ollama)."""

    @property
    @abstractmethod
    def model_name(self) -> str:
        """Configured model identifier used for translation."""

    @abstractmethod
    def translate_batch(
        self,
        source_language: str,
        target_language: str,
        target_segments: list[TranslationSegmentInput],
        preceding_context: list[TranslationSegmentInput],
        following_context: list[TranslationSegmentInput],
        glossary: dict[str, str] | None = None,
        glossary_entries: list[GlossaryEntryInput] | None = None,
    ) -> ProviderBatchResult:
        """Translates target_segments using surrounding context without returning context lines."""


def build_translation_prompts(
    source_language: str,
    target_language: str,
    target_segments: list[TranslationSegmentInput],
    preceding_context: list[TranslationSegmentInput],
    following_context: list[TranslationSegmentInput],
    glossary: dict[str, str] | None = None,
    glossary_entries: list[GlossaryEntryInput] | None = None,
) -> tuple[str, str]:
    src_name = LANGUAGE_DISPLAY_NAMES.get(source_language.lower(), source_language)
    tgt_name = LANGUAGE_DISPLAY_NAMES.get(target_language.lower(), target_language)
    mixed_guidance = ""
    if source_language.lower() == "hinglish":
        src_name = "Hinglish (mixed Hindi and English)"
        mixed_guidance = (
            "- Interpret Hindi and English together, including switches within a clause, "
            "Hindi written in Roman script, and English words written in Devanagari. "
            "Localize the complete utterance into the target language, keeping names, "
            "figures, negation, and established technical terms accurate. "
            "Use natural phrasing for spoken subtitles and dubbing.\n"
        )

    hindi_guidance = ""
    if target_language.lower() == "hi":
        hindi_guidance = (
            "- Use natural, conversational spoken Hindi in Devanagari script (never insert Korean Hangul, Chinese, or Cyrillic characters).\n"
            "- Preserve which clause is negated and which is affirmative. In English contrasts "
            "such as 'ask not X, ask Y', the second instruction is affirmative even when "
            "the source omits 'instead'. Translate the repeated verb in both clauses. "
            "Use a complete Hindi imperative in each clause (e.g., 'यह मत पूछिए ... इसके बजाय पूछिए ...').\n"
            "- Preserve greetings and direct addresses to the audience, even before the main clause. "
            "Render spoken transitions naturally (e.g., 'And so' at the start of an address can be 'तो'). "
            "Use idiomatic forms of address (e.g., 'my fellow Americans' is 'मेरे साथी अमेरिकी नागरिकों'). "
            "Use natural Hindi words and agreement (e.g., 'your country' is 'आपका देश'; "
            "'for your own country' is 'अपने देश के लिए').\n"
            "- Example: 'My fellow citizens, ask not what your city can do for you, ask what you can do for your city.' "
            "→ 'मेरे साथी नागरिकों, यह मत पूछिए कि आपका शहर आपके लिए क्या कर सकता है। "
            "इसके बजाय पूछिए कि आप अपने शहर के लिए क्या कर सकते हैं।'\n"
            "- Keep English technical terms and brand names (e.g., PostgreSQL, Next.js, NestJS, FastAPI, FFmpeg) cleanly readable without inventing garbled words.\n"
        )

    glossary_lines: list[str] = []
    if glossary_entries:
        for entry in glossary_entries:
            rule = (
                f"KEEP EXACTLY AS '{entry.source_term}' (do not translate)"
                if entry.do_not_translate
                else f"prefer '{entry.preferred_term}'"
            )
            ctx = f" [{entry.context}]" if entry.context else ""
            glossary_lines.append(f"  - {entry.source_term} => {rule}{ctx}")
    elif glossary:
        for k, v in glossary.items():
            glossary_lines.append(f"  - {k} => {v}")

    glossary_block = ""
    if glossary_lines:
        glossary_block = (
            "\nPreferred Terminology (apply naturally without breaking sentence grammar):\n"
            + "\n".join(glossary_lines)
            + "\n"
        )

    system_prompt = (
        f"You are an expert enterprise video localization translator translating {src_name} ({source_language}) "
        f"dialogue and narration into {tgt_name} ({target_language}).\n"
        "Rules:\n"
        "- Preserve exact meaning, conversational flow, and speaker intent.\n"
        "- Use surrounding context segments to resolve pronouns and incomplete clauses split across timestamps, "
        "but ONLY output translations for the numbered target segments.\n"
        "- Preserve brand names, product names, numbers, and technical names (e.g., Next.js, NestJS, FastAPI, PostgreSQL, FFmpeg, FFprobe, faster-whisper) accurately.\n"
        "- Never add facts not present in the source and never skip any target segment.\n"
        f"{hindi_guidance}"
        f"{mixed_guidance}"
        f"{glossary_block}"
        'Return ONLY valid JSON matching: {"translations": [{"segmentIndex": <int>, "translatedText": "<string>"}]}'
    )

    payload: dict[str, Any] = {
        "precedingContext": [
            {"segmentIndex": s.segment_index, "text": s.text}
            for s in preceding_context
        ],
        "targetSegmentsToTranslate": [
            {"segmentIndex": s.segment_index, "text": s.text}
            for s in target_segments
        ],
        "followingContext": [
            {"segmentIndex": s.segment_index, "text": s.text}
            for s in following_context
        ],
    }

    user_prompt = (
        f"Translate every item in targetSegmentsToTranslate from {src_name} to {tgt_name}. "
        f"Return a JSON object with a 'translations' array containing one object per target segmentIndex.\n\n"
        f"{json.dumps(payload, ensure_ascii=False)}"
    )
    return system_prompt, user_prompt


def parse_batch_translation_json(raw_text: str) -> dict[int, str]:
    """Parses structured JSON returned by an LLM translation provider."""
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned)

    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if not match:
            raise TranslationProviderError(
                "MALFORMED_PROVIDER_RESPONSE",
                f"Translation provider returned invalid JSON: {exc}",
                status_code=502,
                retryable=True,
            ) from exc
        try:
            parsed = json.loads(match.group(0))
        except json.JSONDecodeError as exc2:
            raise TranslationProviderError(
                "MALFORMED_PROVIDER_RESPONSE",
                f"Translation provider returned unparseable JSON: {exc2}",
                status_code=502,
                retryable=True,
            ) from exc2

    items = parsed.get("translations") if isinstance(parsed, dict) else parsed
    if not isinstance(items, list):
        raise TranslationProviderError(
            "MALFORMED_PROVIDER_RESPONSE",
            "Translation response JSON must contain a 'translations' list.",
            status_code=502,
            retryable=True,
        )

    result: dict[int, str] = {}
    for entry in items:
        if not isinstance(entry, dict):
            continue
        idx = entry.get("segmentIndex")
        if idx is None:
            idx = entry.get("segment_index")
        text = entry.get("translatedText")
        if text is None:
            text = entry.get("translated_text")
        if idx is not None and isinstance(text, str):
            try:
                result[int(idx)] = text.strip()
            except (TypeError, ValueError):
                continue

    return result
