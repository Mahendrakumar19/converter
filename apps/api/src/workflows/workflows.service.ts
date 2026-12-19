import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MediaAsset,
  Prisma,
  Transcript,
  Translation,
  Workflow,
  WorkflowTask,
} from '@prisma/client';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  MEDIA_INGESTION_JOB_NAME,
  MEDIA_INGESTION_QUEUE,
  MediaIngestionJobPayload,
  TRANSCRIPTION_JOB_NAME,
  TRANSCRIPTION_QUEUE,
  TRANSCRIPTION_TASK_TYPES,
  TranscriptionJobPayload,
  TRANSLATION_JOB_NAME,
  TRANSLATION_QUEUE,
  TRANSLATION_TASK_TYPES,
  TranslationJobPayload,
  WORKFLOW_TASK_TYPES,
} from './workflows.constants';

export type WorkflowWithTasks = Workflow & { tasks: WorkflowTask[] };

const SARVAM_LANGUAGES = new Set([
  'en',
  'hi',
  'as',
  'bn',
  'brx',
  'doi',
  'gu',
  'kn',
  'ks',
  'kok',
  'mai',
  'ml',
  'mni',
  'mr',
  'ne',
  'or',
  'pa',
  'sa',
  'sat',
  'sd',
  'ta',
  'te',
  'ur',
]);

const SUPPORTED_TRANSLATION_TARGETS = new Set([
  ...SARVAM_LANGUAGES,
  'es',
  'fr',
  'de',
  'ja',
  'ko',
  'ar',
  'pt',
  'zh-cn',
]);

@Injectable()
export class WorkflowsService {
  private readonly logger = new Logger(WorkflowsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @InjectQueue(MEDIA_INGESTION_QUEUE)
    private readonly ingestionQueue: Queue<MediaIngestionJobPayload>,
    @InjectQueue(TRANSCRIPTION_QUEUE)
    private readonly transcriptionQueue: Queue<TranscriptionJobPayload>,
    @InjectQueue(TRANSLATION_QUEUE)
    private readonly translationQueue: Queue<TranslationJobPayload>,
  ) {}

  async enqueueMediaIngestion(
    mediaAsset: MediaAsset,
    correlationId = `wf_${randomUUID()}`,
  ): Promise<WorkflowWithTasks> {
    const idempotencyKey = `media-ingestion:${mediaAsset.id}`;

    const existing = await this.prisma.workflow.findUnique({
      where: { idempotencyKey },
      include: { tasks: { orderBy: { createdAt: 'asc' } } },
    });

    if (existing) {
      this.logger.log(
        `Returning existing media-ingestion workflow ${existing.id} for asset ${mediaAsset.id}`,
      );
      return existing;
    }

    const workflow = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workflow.create({
        data: {
          organizationId: mediaAsset.organizationId,
          projectId: mediaAsset.projectId,
          sourceMediaAssetId: mediaAsset.id,
          workflowType: 'MEDIA_INGESTION',
          status: 'QUEUED',
          progressPercentage: 10,
          idempotencyKey,
        },
      });

      await tx.workflowTask.createMany({
        data: WORKFLOW_TASK_TYPES.map((taskType) => ({
          workflowId: created.id,
          taskType,
          status: 'PENDING',
          maxAttempts: 3,
          inputMetadata: {
            mediaAssetId: mediaAsset.id,
            originalStorageKey: mediaAsset.originalStorageKey,
          } as Prisma.InputJsonValue,
        })),
      });

      return tx.workflow.findUniqueOrThrow({
        where: { id: created.id },
        include: { tasks: { orderBy: { createdAt: 'asc' } } },
      });
    });

    await this.ingestionQueue.add(
      MEDIA_INGESTION_JOB_NAME,
      {
        workflowId: workflow.id,
        mediaAssetId: mediaAsset.id,
        organizationId: mediaAsset.organizationId,
        projectId: mediaAsset.projectId,
        correlationId,
      },
      {
        jobId: workflow.id,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 3000,
        },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );

    this.logger.log(
      `Enqueued media-ingestion workflow ${workflow.id} for asset ${mediaAsset.id}`,
    );

    return workflow;
  }

  async enqueueTranscription(
    mediaAsset: MediaAsset,
    language?: string | null,
    correlationId = `tr_${randomUUID()}`,
  ): Promise<{ workflow: WorkflowWithTasks; duplicate: boolean }> {
    if (
      mediaAsset.status !== 'COMPLETED' ||
      !mediaAsset.extractedAudioStorageKey
    ) {
      throw new BadRequestException({
        errorCode: 'MEDIA_INGESTION_INCOMPLETE',
        message:
          'Media ingestion and WAV audio extraction must complete before transcription can start.',
      });
    }

    const normalizedLanguage =
      language &&
      language.trim().length > 0 &&
      language.trim().toLowerCase() !== 'auto'
        ? language.trim().toLowerCase()
        : null;
    const idempotencyKey = `transcription:${mediaAsset.id}:${normalizedLanguage ?? 'auto'}`;

    const existing = await this.prisma.workflow.findUnique({
      where: { idempotencyKey },
      include: { tasks: { orderBy: { createdAt: 'asc' } } },
    });

    if (
      existing &&
      existing.status !== 'FAILED' &&
      existing.status !== 'CANCELED'
    ) {
      this.logger.log(
        `Returning existing transcription workflow ${existing.id} for asset ${mediaAsset.id}`,
      );
      return { workflow: existing, duplicate: true };
    }

    const workflow = await this.prisma.$transaction(async (tx) => {
      if (
        existing &&
        (existing.status === 'FAILED' || existing.status === 'CANCELED')
      ) {
        await tx.workflow.delete({ where: { id: existing.id } });
      }

      const created = await tx.workflow.create({
        data: {
          organizationId: mediaAsset.organizationId,
          projectId: mediaAsset.projectId,
          sourceMediaAssetId: mediaAsset.id,
          workflowType: 'TRANSCRIPTION',
          status: 'QUEUED',
          progressPercentage: 5,
          idempotencyKey,
        },
      });

      await tx.workflowTask.createMany({
        data: TRANSCRIPTION_TASK_TYPES.map((taskType) => ({
          workflowId: created.id,
          taskType,
          status:
            taskType === 'TRANSCRIPTION_REQUESTED' ? 'COMPLETED' : 'PENDING',
          completedAt:
            taskType === 'TRANSCRIPTION_REQUESTED' ? new Date() : null,
          maxAttempts: 3,
          inputMetadata: {
            mediaAssetId: mediaAsset.id,
            audioStorageKey: mediaAsset.extractedAudioStorageKey,
            language: normalizedLanguage,
          } as Prisma.InputJsonValue,
        })),
      });

      return tx.workflow.findUniqueOrThrow({
        where: { id: created.id },
        include: { tasks: { orderBy: { createdAt: 'asc' } } },
      });
    });

    await this.transcriptionQueue.add(
      TRANSCRIPTION_JOB_NAME,
      {
        workflowId: workflow.id,
        mediaAssetId: mediaAsset.id,
        organizationId: mediaAsset.organizationId,
        projectId: mediaAsset.projectId,
        language: normalizedLanguage,
        correlationId,
      },
      {
        jobId: workflow.id,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );

    this.logger.log(
      `Enqueued transcription workflow ${workflow.id} for asset ${mediaAsset.id}`,
    );

    return { workflow, duplicate: false };
  }

  async enqueueTranslation(params: {
    transcript: Transcript;
    targetLanguage: string;
    forceNewVersion?: boolean;
    createdBy?: string;
    correlationId?: string;
  }): Promise<{
    translation: Translation;
    workflow: WorkflowWithTasks | null;
    duplicate: boolean;
  }> {
    const { transcript, forceNewVersion = false, createdBy } = params;
    const correlationId = params.correlationId ?? `tl_${randomUUID()}`;
    const targetLang = params.targetLanguage.trim().toLowerCase();

    if (transcript.status !== 'COMPLETED') {
      throw new BadRequestException({
        errorCode: 'SOURCE_TRANSCRIPT_INCOMPLETE',
        message:
          'Source transcript must be completed before translation can start.',
      });
    }

    if (!SUPPORTED_TRANSLATION_TARGETS.has(targetLang)) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_TARGET_LANGUAGE',
        message: `Target language '${params.targetLanguage}' is not supported. Supported: ${Array.from(SUPPORTED_TRANSLATION_TARGETS).join(', ')}.`,
      });
    }

    const sourceLang = transcript.detectedLanguage.trim().toLowerCase();
    if (sourceLang === targetLang) {
      throw new BadRequestException({
        errorCode: 'SAME_SOURCE_AND_TARGET_LANGUAGE',
        message: `Source and target language cannot both be '${targetLang}'.`,
      });
    }

    const latestExisting = await this.prisma.translation.findFirst({
      where: {
        organizationId: transcript.organizationId,
        sourceTranscriptId: transcript.id,
        targetLanguage: targetLang,
      },
      orderBy: { version: 'desc' },
      include: {
        workflow: {
          include: { tasks: { orderBy: { createdAt: 'asc' } } },
        },
      },
    });

    if (
      latestExisting &&
      !forceNewVersion &&
      latestExisting.status !== 'FAILED' &&
      latestExisting.status !== 'CANCELLED'
    ) {
      this.logger.log(
        `Returning existing translation ${latestExisting.id} (v${latestExisting.version}) for transcript ${transcript.id} -> ${targetLang}`,
      );
      return {
        translation: latestExisting,
        workflow: latestExisting.workflow,
        duplicate: true,
      };
    }

    const nextVersion = latestExisting ? latestExisting.version + 1 : 1;
    const idempotencyKey = `translation:${transcript.id}:${targetLang}:v${nextVersion}`;
    const defaultProvider = this.configService.get<string>(
      'translation.provider',
      'ollama',
    );
    const mixedSarvam = sourceLang === 'hinglish' && SARVAM_LANGUAGES.has(targetLang);
    const configuredProvider = mixedSarvam ? 'sarvam' : defaultProvider;
    const configuredModel = mixedSarvam
      ? targetLang === 'hi' ? 'mayura:v1' : 'sarvam-translate:v1'
      : this.configService.get<string>('translation.model', 'qwen2.5:3b');
    if (
      configuredProvider === 'sarvam' &&
      ((!SARVAM_LANGUAGES.has(sourceLang) && sourceLang !== 'hinglish') ||
        !SARVAM_LANGUAGES.has(targetLang))
    ) {
      throw new BadRequestException({
        errorCode: 'UNSUPPORTED_LANGUAGE_PAIR',
        message: 'Sarvam Translate supports English and the 22 scheduled Indian languages.',
      });
    }

    const segmentCount = await this.prisma.transcriptSegment.count({
      where: {
        organizationId: transcript.organizationId,
        transcriptId: transcript.id,
      },
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.create({
        data: {
          organizationId: transcript.organizationId,
          projectId: transcript.projectId,
          sourceMediaAssetId: transcript.mediaAssetId,
          workflowType: 'TRANSLATION',
          status: 'QUEUED',
          progressPercentage: 5,
          idempotencyKey,
        },
      });

      await tx.workflowTask.createMany({
        data: TRANSLATION_TASK_TYPES.map((taskType) => ({
          workflowId: workflow.id,
          taskType,
          status: taskType === 'QUEUED' ? 'COMPLETED' : 'PENDING',
          completedAt: taskType === 'QUEUED' ? new Date() : null,
          maxAttempts: 3,
          inputMetadata: {
            transcriptId: transcript.id,
            sourceLanguage: sourceLang,
            targetLanguage: targetLang,
            version: nextVersion,
          } as Prisma.InputJsonValue,
        })),
      });

      const translation = await tx.translation.create({
        data: {
          organizationId: transcript.organizationId,
          projectId: transcript.projectId,
          sourceTranscriptId: transcript.id,
          workflowId: workflow.id,
          createdBy: createdBy ?? null,
          sourceLanguage: sourceLang,
          targetLanguage: targetLang,
          provider: configuredProvider,
          model: configuredModel,
          version: nextVersion,
          status: 'QUEUED',
          totalSegments: segmentCount,
        },
      });

      const workflowWithTasks = await tx.workflow.findUniqueOrThrow({
        where: { id: workflow.id },
        include: { tasks: { orderBy: { createdAt: 'asc' } } },
      });

      return { translation, workflow: workflowWithTasks };
    });

    await this.translationQueue.add(
      TRANSLATION_JOB_NAME,
      {
        workflowId: created.workflow.id,
        translationId: created.translation.id,
        transcriptId: transcript.id,
        organizationId: transcript.organizationId,
        projectId: transcript.projectId,
        correlationId,
      },
      {
        jobId: `translation_${created.translation.id}_v${nextVersion}`,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );

    this.logger.log(
      `Enqueued translation ${created.translation.id} (${sourceLang}->${targetLang} v${nextVersion})`,
    );

    return {
      translation: created.translation,
      workflow: created.workflow,
      duplicate: false,
    };
  }

  async retryTranslation(
    organizationId: string,
    translationId: string,
    correlationId = `tl_retry_${randomUUID()}`,
  ) {
    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
      include: { workflow: true },
    });

    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    const canRetry =
      translation.status === 'FAILED' ||
      translation.status === 'CANCELLED' ||
      (translation.status === 'COMPLETED' && translation.failedSegments > 0);

    if (!canRetry) {
      throw new ConflictException({
        errorCode: 'TRANSLATION_NOT_RETRYABLE',
        message: `Translation in status '${translation.status}' cannot be retried.`,
      });
    }

    const retryFailedOnly =
      translation.completedSegments > 0 && translation.failedSegments > 0;

    const wfId = translation.workflowId;
    if (!wfId) {
      throw new ConflictException({
        errorCode: 'TRANSLATION_NOT_RETRYABLE',
        message: 'Manual rollback versions cannot be retried as workflow jobs.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextTranslation = await tx.translation.update({
        where: { id: translation.id },
        data: {
          status: 'QUEUED',
          errorCode: null,
          errorMessage: null,
          completedAt: null,
        },
      });

      await tx.workflow.update({
        where: { id: wfId },
        data: {
          status: 'QUEUED',
          progressPercentage: 5,
          errorCode: null,
          errorMessage: null,
          completedAt: null,
        },
      });

      await tx.workflowTask.updateMany({
        where: {
          workflowId: wfId,
          taskType: { not: 'QUEUED' },
        },
        data: {
          status: 'PENDING',
          errorMessage: null,
          completedAt: null,
        },
      });

      const workflow = await tx.workflow.findUniqueOrThrow({
        where: { id: wfId },
        include: { tasks: { orderBy: { createdAt: 'asc' } } },
      });

      return { translation: nextTranslation, workflow };
    });

    await this.translationQueue.add(
      TRANSLATION_JOB_NAME,
      {
        workflowId: updated.workflow.id,
        translationId: updated.translation.id,
        transcriptId: updated.translation.sourceTranscriptId,
        organizationId,
        projectId: updated.translation.projectId,
        retryFailedOnly,
        correlationId,
      },
      {
        jobId: `translation_${updated.translation.id}_retry_${Date.now()}`,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );

    return updated;
  }

  async cancelTranslation(organizationId: string, translationId: string) {
    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
    });

    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    if (
      translation.status === 'COMPLETED' ||
      translation.status === 'CANCELLED'
    ) {
      throw new ConflictException({
        errorCode: 'TRANSLATION_NOT_CANCELLABLE',
        message: `Translation in status '${translation.status}' cannot be cancelled.`,
      });
    }

    const wfId = translation.workflowId;
    if (!wfId) {
      throw new ConflictException({
        errorCode: 'TRANSLATION_NOT_CANCELLABLE',
        message: 'Manual rollback versions cannot be cancelled.',
      });
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const nextTranslation = await tx.translation.update({
        where: { id: translation.id },
        data: {
          status: 'CANCELLED',
          errorCode: 'TRANSLATION_CANCELLED',
          errorMessage: 'Cancelled by user.',
        },
      });

      await tx.workflow.update({
        where: { id: wfId },
        data: {
          status: 'CANCELLED',
          errorCode: 'TRANSLATION_CANCELLED',
          errorMessage: 'Cancelled by user.',
        },
      });

      await tx.workflowTask.updateMany({
        where: {
          workflowId: wfId,
          status: { in: ['PENDING', 'RUNNING'] },
        },
        data: { status: 'CANCELED' },
      });

      return nextTranslation;
    });

    // Best-effort cancellation of queued BullMQ job or running AI Engine task
    const queuedJobId = `translation_${translation.id}_v${translation.version}`;
    const job = await this.translationQueue.getJob(queuedJobId).catch(() => null);
    if (job) {
      await job.remove().catch(() => undefined);
    }

    const aiBaseUrl = this.configService.get<string>(
      'aiEngine.url',
      'http://localhost:8000',
    );
    const token = this.configService.get<string>('aiEngine.internalToken', '');
    await fetch(
      `${aiBaseUrl}/internal/translation/jobs/${translation.id}/cancel`,
      {
        method: 'POST',
        headers: { 'X-Internal-Token': token },
      },
    ).catch(() => undefined);

    return cancelled;
  }

  async getQueueStats(): Promise<{
    redisConnected: boolean;
    queues: Record<string, Record<string, number>>;
  }> {
    try {
      const [ingestion, transcription, translation] = await Promise.all([
        this.ingestionQueue.getJobCounts(),
        this.transcriptionQueue.getJobCounts(),
        this.translationQueue.getJobCounts(),
      ]);
      return {
        redisConnected: true,
        queues: {
          [MEDIA_INGESTION_QUEUE]: ingestion,
          [TRANSCRIPTION_QUEUE]: transcription,
          [TRANSLATION_QUEUE]: translation,
        },
      };
    } catch {
      return {
        redisConnected: false,
        queues: {},
      };
    }
  }
}
