export const MEDIA_INGESTION_QUEUE = 'media-ingestion';
export const MEDIA_INGESTION_JOB_NAME = 'process-media-ingestion';

export interface MediaIngestionJobPayload {
  workflowId: string;
  mediaAssetId: string;
  organizationId: string;
  projectId: string;
  correlationId: string;
}

export const WORKFLOW_TASK_TYPES = [
  'MEDIA_VALIDATION',
  'VIDEO_METADATA_EXTRACTION',
  'AUDIO_EXTRACTION',
  'AUDIO_STORAGE',
  'MEDIA_INGESTION_COMPLETED',
] as const;

export const TRANSCRIPTION_QUEUE = 'transcription';
export const TRANSCRIPTION_JOB_NAME = 'process-transcription';

export interface TranscriptionJobPayload {
  workflowId: string;
  mediaAssetId: string;
  organizationId: string;
  projectId: string;
  language?: string | null;
  correlationId: string;
}

export const TRANSCRIPTION_TASK_TYPES = [
  'TRANSCRIPTION_REQUESTED',
  'LOAD_AUDIO_FROM_MINIO',
  'AUDIO_VALIDATION',
  'LOAD_FASTER_WHISPER_MODEL',
  'LANGUAGE_DETECTION',
  'SPEECH_RECOGNITION',
  'SEGMENT_TIMESTAMP_GENERATION',
  'WORD_TIMESTAMP_GENERATION',
  'TRANSCRIPT_PERSISTENCE',
  'TRANSCRIPTION_COMPLETED',
] as const;

export const TRANSLATION_QUEUE = 'translation';
export const TRANSLATION_JOB_NAME = 'process-translation';

export interface TranslationJobPayload {
  workflowId: string;
  translationId: string;
  transcriptId: string;
  organizationId: string;
  projectId: string;
  retryFailedOnly?: boolean;
  correlationId: string;
}

export const TRANSLATION_TASK_TYPES = [
  'QUEUED',
  'LOADING_TRANSCRIPT',
  'PREPARING_CONTEXT',
  'TRANSLATING',
  'VALIDATING_TRANSLATION',
  'SAVING_TRANSLATION',
  'COMPLETED',
] as const;
