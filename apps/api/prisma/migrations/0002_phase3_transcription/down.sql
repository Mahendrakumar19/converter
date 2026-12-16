-- Rollback SQL for 0002_phase3_transcription
DROP TABLE IF EXISTS "transcript_segments";
DROP TABLE IF EXISTS "transcripts";
DROP TYPE IF EXISTS "TranscriptStatus";
