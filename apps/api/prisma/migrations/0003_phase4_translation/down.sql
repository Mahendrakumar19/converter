-- Rollback SQL for 0003_phase4_translation
DROP TABLE IF EXISTS "translation_segments";
DROP TABLE IF EXISTS "translations";
DROP TYPE IF EXISTS "TranslationSegmentStatus";
DROP TYPE IF EXISTS "TranslationStatus";
