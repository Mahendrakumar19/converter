import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, WorkflowStatus } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { UsageService } from '../usage/usage.service';
import {
  TRANSCRIPTION_QUEUE,
  TranscriptionJobPayload,
} from './workflows.constants';

interface AiTranscriptionJobStatus {
  jobId: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  stage: string;
  decodedPercent?: number;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
}

interface AiWordItem {
  word: string;
  start: number;
  end: number;
  probability: number | null;
}

interface AiSegmentItem {
  segmentIndex: number;
  startTime: number;
  endTime: number;
  text: string;
  confidence: number | null;
  words: AiWordItem[];
}

interface AiTranscriptionResult {
  jobId: string;
  mediaAssetId: string;
  organizationId: string;
  detectedLanguage: string;
  languageName: string;
  languageConfidence: number | null;
  languageWarning: string | null;
  modelName: string;
  modelVersion: string;
  durationSeconds: number;
  processingDurationMs: number;
  fullText: string;
  wordCount: number;
  segments: AiSegmentItem[];
}

class NonRetryableTranscriptionError extends UnrecoverableError {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
  }
}

@Processor(TRANSCRIPTION_QUEUE, { concurrency: 1 })
export class TranscriptionProcessor extends WorkerHost {
  private readonly logger = new Logger(TranscriptionProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly usageService?: UsageService,
  ) {
    super();
  }

  async process(job: Job<TranscriptionJobPayload>): Promise<void> {
    const {
      workflowId,
      mediaAssetId,
      organizationId,
      projectId,
      language,
      correlationId,
    } = job.data;
    const attempt = job.attemptsMade + 1;

    this.logger.log(
      `[${correlationId}] Starting transcription workflow=${workflowId} asset=${mediaAssetId} attempt=${attempt}`,
    );

    const mediaAsset = await this.prisma.mediaAsset.findFirst({
      where: { id: mediaAssetId, organizationId },
    });

    if (!mediaAsset || !mediaAsset.extractedAudioStorageKey) {
      throw new NonRetryableTranscriptionError(
        'EXTRACTED_AUDIO_MISSING',
        'Media asset or extracted WAV audio reference not found.',
      );
    }

    const existingTranscript = await this.prisma.transcript.findUnique({
      where: { workflowId },
    });
    if (existingTranscript && existingTranscript.status === 'COMPLETED') {
      this.logger.log(
        `[${correlationId}] Transcript for workflow=${workflowId} already completed; skipping idempotently.`,
      );
      return;
    }

    await this.prisma.workflow.update({
      where: { id: workflowId },
      data: {
        status: 'DOWNLOADING_AUDIO',
        progressPercentage: 15,
        startedAt: new Date(),
        errorCode: null,
        errorMessage: null,
      },
    });

    // Submit internal transcription job to AI Engine
    await this.requestAiEngine(
      '/internal/transcription/jobs',
      {
        method: 'POST',
        body: JSON.stringify({
          jobId: workflowId,
          mediaAssetId,
          audioStorageKey: mediaAsset.extractedAudioStorageKey,
          bucket: mediaAsset.storageBucket,
          language: language ?? null,
          organizationId,
        }),
      },
      correlationId,
    );

    // Poll AI Engine job status cleanly until terminal state
    const timeoutMs = this.configService.get<number>(
      'aiEngine.transcriptionTimeoutMs',
      1800000,
    );
    const deadline = Date.now() + timeoutMs;
    let lastStage = '';
    let decodingProgress = 75;

    while (Date.now() < deadline) {
      const statusPayload = await this.requestAiEngine<AiTranscriptionJobStatus>(
        `/internal/transcription/jobs/${workflowId}`,
        { method: 'GET' },
        correlationId,
      );

      if (statusPayload.stage !== lastStage) {
        lastStage = statusPayload.stage;
        await this.syncStageProgress(workflowId, statusPayload.stage, attempt);
      }
      if (statusPayload.stage === 'TRANSCRIBING') {
        const progress = 75 + Math.floor(14 * Math.min(100, statusPayload.decodedPercent ?? 0) / 100);
        if (progress > decodingProgress) {
          await this.prisma.workflow.update({
            where: { id: workflowId },
            data: { progressPercentage: progress },
          });
          decodingProgress = progress;
        }
      }

      if (statusPayload.status === 'COMPLETED') {
        break;
      }

      if (statusPayload.status === 'FAILED') {
        const errCode = statusPayload.errorCode ?? 'TRANSCRIPTION_FAILED';
        const errMsg =
          statusPayload.errorMessage ?? 'AI Engine failed transcription.';
        if (!statusPayload.retryable) {
          throw new NonRetryableTranscriptionError(errCode, errMsg);
        }
        throw new Error(`${errCode}: ${errMsg}`);
      }

      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    if (Date.now() >= deadline) {
      throw new Error('TRANSCRIPTION_TIMEOUT: AI Engine transcription timed out.');
    }

    const result = await this.requestAiEngine<AiTranscriptionResult>(
      `/internal/transcription/jobs/${workflowId}/result`,
      { method: 'GET' },
      correlationId,
    );

    await this.prisma.workflow.update({
      where: { id: workflowId },
      data: {
        status: 'SAVING_TRANSCRIPT',
        progressPercentage: 90,
      },
    });

    const completedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.transcript.findUnique({
        where: { workflowId },
      });
      if (existing) {
        await tx.transcript.delete({ where: { id: existing.id } });
      }

      const transcript = await tx.transcript.create({
        data: {
          organizationId,
          projectId,
          mediaAssetId,
          workflowId,
          languageCode: result.detectedLanguage,
          detectedLanguage: result.detectedLanguage,
          languageName: result.languageName,
          languageConfidence: result.languageConfidence,
          languageWarning: result.languageWarning,
          modelName: result.modelName,
          modelVersion: result.modelVersion,
          status: 'COMPLETED',
          fullText: result.fullText,
          wordCount: result.wordCount,
          durationSeconds: result.durationSeconds,
          processingDurationMs: result.processingDurationMs,
        },
      });

      if (result.segments.length > 0) {
        await tx.transcriptSegment.createMany({
          data: result.segments.map((seg) => ({
            organizationId,
            transcriptId: transcript.id,
            segmentIndex: seg.segmentIndex,
            startTime: seg.startTime,
            endTime: seg.endTime,
            text: seg.text,
            confidence: seg.confidence,
            wordsJson: seg.words as unknown as Prisma.InputJsonValue,
          })),
        });
      }

      await tx.workflowTask.updateMany({
        where: { workflowId },
        data: {
          status: 'COMPLETED',
          completedAt,
        },
      });

      await tx.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'COMPLETED',
          progressPercentage: 100,
          completedAt,
          errorCode: null,
          errorMessage: null,
        },
      });
    });

    if (this.usageService) {
      await this.usageService.recordIdempotent({
        organizationId,
        projectId,
        workflowId,
        resourceType: 'TRANSCRIPTION_MINUTES',
        operationType: 'TRANSCRIPTION',
        quantity: Number(((result.durationSeconds || 0) / 60).toFixed(6)),
        unit: 'MINUTES',
        provider: 'faster-whisper',
        model: result.modelName,
        processingDurationMs: result.processingDurationMs,
        idempotencyKey: `usage:transcription_minutes:${workflowId}`,
        metadata: {
          mediaAssetId,
          detectedLanguage: result.detectedLanguage,
          wordCount: result.wordCount,
        },
      });
    }

    this.logger.log(
      `[${correlationId}] Completed transcription workflow=${workflowId} language=${result.detectedLanguage} segments=${result.segments.length}`,
    );
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<TranscriptionJobPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { workflowId, correlationId } = job.data;
    const maxAttempts = job.opts.attempts ?? 3;
    const isUnrecoverable =
      error instanceof UnrecoverableError ||
      error.name === 'UnrecoverableError' ||
      error.name === 'NonRetryableTranscriptionError';
    const isFinalFailure = isUnrecoverable || job.attemptsMade >= maxAttempts;

    const errorCode =
      error instanceof NonRetryableTranscriptionError
        ? error.errorCode
        : 'TRANSCRIPTION_ERROR';
    const sanitizedMessage = error.message.slice(0, 500);

    this.logger.error(
      `[${correlationId}] Transcription workflow=${workflowId} failed (attempt ${job.attemptsMade}/${maxAttempts}, final=${isFinalFailure}): ${sanitizedMessage}`,
    );

    const nextStatus: WorkflowStatus = isFinalFailure ? 'FAILED' : 'RETRYING';

    await this.prisma.$transaction([
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: nextStatus,
          errorCode,
          errorMessage: sanitizedMessage,
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: { workflowId, status: 'RUNNING' },
        data: {
          status: isFinalFailure ? 'FAILED' : 'RETRYING',
          errorMessage: sanitizedMessage,
        },
      }),
    ]);
  }

  private async syncStageProgress(
    workflowId: string,
    stage: string,
    attempt: number,
  ): Promise<void> {
    const stageConfig: Record<
      string,
      { status: WorkflowStatus; progress: number; taskTypes: string[] }
    > = {
      LOADING_AUDIO: {
        status: 'DOWNLOADING_AUDIO',
        progress: 20,
        taskTypes: ['LOAD_AUDIO_FROM_MINIO'],
      },
      VALIDATING_AUDIO: {
        status: 'DOWNLOADING_AUDIO',
        progress: 30,
        taskTypes: ['AUDIO_VALIDATION'],
      },
      LOADING_MODEL: {
        status: 'DETECTING_LANGUAGE',
        progress: 40,
        taskTypes: ['LOAD_FASTER_WHISPER_MODEL'],
      },
      DETECTING_LANGUAGE: {
        status: 'DETECTING_LANGUAGE',
        progress: 55,
        taskTypes: ['LANGUAGE_DETECTION'],
      },
      TRANSCRIBING: {
        status: 'TRANSCRIBING',
        progress: 75,
        taskTypes: [
          'SPEECH_RECOGNITION',
          'SEGMENT_TIMESTAMP_GENERATION',
          'WORD_TIMESTAMP_GENERATION',
        ],
      },
    };

    const match = stageConfig[stage];
    if (!match) return;

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: match.status,
          progressPercentage: match.progress,
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: { workflowId, taskType: { in: match.taskTypes } },
        data: { status: 'RUNNING', attempts: attempt, startedAt: now },
      }),
    ]);
  }

  private async requestAiEngine<T>(
    path: string,
    init: RequestInit,
    correlationId: string,
  ): Promise<T> {
    const baseUrl = this.configService.get<string>(
      'aiEngine.url',
      'http://localhost:8000',
    );
    const token = this.configService.get<string>('aiEngine.internalToken', '');

    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': token,
        'X-Request-ID': correlationId,
        ...(init.headers ?? {}),
      },
    });

    const payload = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    if (!response.ok) {
      const detail =
        (payload.detail as Record<string, unknown> | undefined) ?? payload;
      const errorCode =
        typeof detail.errorCode === 'string'
          ? detail.errorCode
          : `AI_ENGINE_HTTP_${response.status}`;
      const message =
        typeof detail.message === 'string'
          ? detail.message
          : `AI Engine request failed with HTTP ${response.status}`;

      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      ) {
        throw new NonRetryableTranscriptionError(errorCode, message);
      }

      throw new Error(`${errorCode}: ${message}`);
    }

    return payload as T;
  }
}
