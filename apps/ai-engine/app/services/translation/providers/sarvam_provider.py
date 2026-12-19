import re
import time

import httpx

from app.services.sarvam_keys import sarvam_keys, sarvam_post

from app.services.translation.models import (
    GlossaryEntryInput,
    ProviderBatchResult,
    TranslationSegmentInput,
)
from app.services.translation.provider import (
    INDIAN_LANGUAGE_NAMES,
    TranslationProvider,
    TranslationProviderError,
)

SARVAM_LANGUAGE_CODES = {
    code: f"{code}-IN" for code in ("en", *INDIAN_LANGUAGE_NAMES)
}
SARVAM_LANGUAGE_CODES["or"] = "od-IN"
MAX_INPUT_CHARS = 2_000
FIRST_PERSON_GENDER = re.compile(
    r"(?:^|[\s,।!?])मैं(?=\s)[^।.!?,]{0,90}?\s+(रहा था|रही थी|रहा हूँ|रही हूँ)(?=[\s,।.!?]|$)"
)
ACRONYM = re.compile(r"\b(?!AM\b|PM\b)[A-Z][A-Z0-9]{1,11}\b")


def _speaker_gender(text: str) -> str | None:
    # Use explicit first-person agreement in the source text.
    forms = FIRST_PERSON_GENDER.findall(text)
    genders = {"Male" if form.startswith("रहा") else "Female" for form in forms}
    return next(iter(genders)) if len(genders) == 1 else None


def _split_input(text: str, max_chars: int = MAX_INPUT_CHARS) -> list[str]:
    chunks = []
    remaining = text.strip()
    while len(remaining) > max_chars:
        window = remaining[:max_chars]
        spaces = list(re.finditer(r"\s+", window))
        end = spaces[-1].start() if spaces else max_chars
        chunks.append(remaining[:end])
        remaining = remaining[end:].lstrip()
    if remaining:
        chunks.append(remaining)
    return chunks


class SarvamTranslationProvider(TranslationProvider):
    """Sarvam Translate's text endpoint processes one input at a time."""

    def __init__(
        self, api_key: str, timeout_seconds: int = 120, model: str = "sarvam-translate:v1"
    ) -> None:
        self._keys = sarvam_keys(api_key)
        self._timeout = timeout_seconds
        self._model = model
        if not self._keys:
            raise TranslationProviderError(
                "MISSING_PROVIDER_API_KEY",
                "SARVAM_API_KEY is required when using the Sarvam translation provider.",
                status_code=503,
                retryable=False,
            )

    @property
    def provider_name(self) -> str:
        return "sarvam"

    @property
    def model_name(self) -> str:
        return self._model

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
        mixed = source_language.strip().lower() == "hinglish"
        source = "hi-IN" if mixed else SARVAM_LANGUAGE_CODES.get(source_language.strip().lower())
        target = SARVAM_LANGUAGE_CODES.get(target_language.strip().lower())
        if source is None or target is None:
            raise TranslationProviderError(
                "UNSUPPORTED_LANGUAGE_PAIR",
                "Sarvam Translate supports English and India's 22 scheduled languages.",
                status_code=400,
                retryable=False,
            )

        # Translate rejects identical language codes. Mayura accepts mixed input
        # with an auto source and can localize its English portions into Hindi.
        localize_hindi = mixed and target == "hi-IN"
        started = time.monotonic()
        translations: dict[int, str] = {}
        try:
            with httpx.Client(
                timeout=self._timeout,
            ) as client:
                for segment in target_segments:
                    translations[segment.segment_index] = " ".join(
                        self._translate_chunk(client, chunk, source, target, localize_hindi, mixed)
                        for chunk in _split_input(segment.text, 1_000 if localize_hindi else MAX_INPUT_CHARS)
                    )
        except httpx.TimeoutException as exc:
            raise TranslationProviderError(
                "PROVIDER_TIMEOUT", "Sarvam translation timed out.", status_code=504
            ) from exc
        except httpx.HTTPError as exc:
            raise TranslationProviderError(
                "PROVIDER_UNAVAILABLE", "Sarvam translation is unreachable.", status_code=503
            ) from exc

        return ProviderBatchResult(
            translations=translations,
            latency_ms=int((time.monotonic() - started) * 1_000),
        )

    def _translate_chunk(
        self,
        client: httpx.Client,
        text: str,
        source: str,
        target: str,
        localize_hindi: bool,
        mixed: bool,
    ) -> str:
        gender = _speaker_gender(text) if mixed else None
        source_code = "auto" if localize_hindi else source
        options = {"mode": "classic-colloquial", "output_script": "fully-native"} if localize_hindi else {}
        if gender:
            options["speaker_gender"] = gender
        payload = {
            "input": text,
            "source_language_code": source_code,
            "target_language_code": target,
            "model": "mayura:v1" if localize_hindi else self.model_name,
            **options,
        }
        if mixed and not localize_hindi and "{{" not in text:
            acronyms = {}

            def mark(match: re.Match[str]) -> str:
                marker = "{{TERM_" + str(len(acronyms) + 1) + "}}"
                acronyms[marker] = match.group()
                return marker

            protected_text = ACRONYM.sub(mark, text)
            if acronyms and len(protected_text) <= MAX_INPUT_CHARS:
                translated = self._translate_text(client, {**payload, "input": protected_text})
                if all(translated.count(marker) == 1 for marker in acronyms):
                    for marker, acronym in acronyms.items():
                        translated = translated.replace(marker, acronym)
                    return translated
        return self._translate_text(client, payload)

    def _translate_text(self, client: httpx.Client, payload: dict[str, str]) -> str:
        response = sarvam_post(
            client, self._keys, "https://api.sarvam.ai/translate",
            json=payload,
        )
        if not response.is_success:
            status = response.status_code
            raise TranslationProviderError(
                "PROVIDER_HTTP_ERROR",
                f"Sarvam translation returned HTTP {status}.",
                status_code=status if status in (400, 422, 429) else 502,
                retryable=status in (408, 429) or status >= 500,
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise TranslationProviderError(
                "INVALID_PROVIDER_RESPONSE", "Sarvam returned invalid JSON."
            ) from exc
        translated_text = payload.get("translated_text") if isinstance(payload, dict) else None
        if not isinstance(translated_text, str) or not translated_text.strip():
            raise TranslationProviderError(
                "INVALID_PROVIDER_RESPONSE", "Sarvam returned an empty translation."
            )
        return translated_text.strip()
