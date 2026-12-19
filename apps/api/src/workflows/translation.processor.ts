import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, OnApplicationShutdown, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  TranslationSegmentStatus,
  TranslationStatus,
  WorkflowStatus,
} from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import { GlossaryService } from '../glossary/glossary.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsageService } from '../usage/usage.service';
import {
  TRANSLATION_QUEUE,
  TranslationJobPayload,
} from './workflows.constants';

interface AiTranslationJobStatus {
  jobId: string;
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  stage: string;
  totalSegments: number;
  completedSegments: number;
  failedSegments: number;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
}

interface AiTranslatedSegmentResult {
  sourceTranscriptSegmentId: string;
  segmentIndex: number;
  sourceText: string;
  translatedText: string;
  startTime: number;
  endTime: number;
  status: 'COMPLETED' | 'FLAGGED' | 'FAILED';
  warnings: string[];
  validationIssues?: Array<{ severity: string; code: string; message: string }>;
  errorMessage: string | null;
}

interface AiTranslationResult {
  jobId: string;
  provider: string;
  model: string;
  sourceLanguage: string;
  targetLanguage: string;
  totalSegments: number;
  completedSegments: number;
  failedSegments: number;
  usageMetadata: Record<string, unknown>;
  validationSummary?: Record<string, unknown>;
  evaluatorModel?: string | null;
  evaluatedAt?: string | null;
  segments: AiTranslatedSegmentResult[];
}

class NonRetryableTranslationError extends UnrecoverableError {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
  }
}

@Processor(TRANSLATION_QUEUE, {
  concurrency: parseInt(process.env.TRANSLATION_WORKER_CONCURRENCY ?? '2', 10) || 2,
})
export class TranslationProcessor
  extends WorkerHost
  implements OnApplicationShutdown
{
  private readonly logger = new Logger(TranslationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly glossaryService?: GlossaryService,
    @Optional() private readonly usageService?: UsageService,
  ) {
    super();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
    }
  }

  async process(job: Job<TranslationJobPayload>): Promise<void> {
    const {
      workflowId,
      translationId,
      transcriptId,
      organizationId,
      retryFailedOnly,
      correlationId,
    } = job.data;
    const attempt = job.attemptsMade + 1;

    this.logger.log(
      `[${correlationId}] Starting translation=${translationId} workflow=${workflowId} attempt=${attempt}`,
    );

    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
    });

    if (!translation) {
      throw new NonRetryableTranslationError(
        'TRANSLATION_NOT_FOUND',
        'Translation record not found.',
      );
    }

    if (translation.status === 'CANCELLED') {
      this.logger.log(
        `[${correlationId}] Translation=${translationId} already cancelled; skipping.`,
      );
      return;
    }

    if (
      translation.status === 'COMPLETED' &&
      translation.failedSegments === 0 &&
      !retryFailedOnly
    ) {
      this.logger.log(
        `[${correlationId}] Translation=${translationId} already completed; skipping idempotently.`,
      );
      return;
    }

    await this.prisma.$transaction([
      this.prisma.translation.update({
        where: { id: translationId },
        data: { status: 'LOADING_TRANSCRIPT', errorCode: null, errorMessage: null },
      }),
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'LOADING_TRANSCRIPT',
          progressPercentage: 15,
          startedAt: new Date(),
          errorCode: null,
          errorMessage: null,
        },
      }),
      this.prisma.workflowTask.updateMany({
        where: { workflowId, taskType: 'LOADING_TRANSCRIPT' },
        data: { status: 'RUNNING', attempts: attempt, startedAt: new Date() },
      }),
    ]);

    const sourceTranscript = await this.prisma.transcript.findFirst({
      where: { id: transcriptId, organizationId, status: 'COMPLETED' },
      include: {
        project: { select: { glossary: true } },
        segments: { orderBy: { segmentIndex: 'asc' } },
      },
    });

    if (!sourceTranscript || sourceTranscript.segments.length === 0) {
      throw new NonRetryableTranslationError(
        'SOURCE_TRANSCRIPT_UNAVAILABLE',
        'Completed source transcript with segments was not found.',
      );
    }

    let segmentsToTranslate = sourceTranscript.segments;
    if (retryFailedOnly) {
      const existingFailed = await this.prisma.translationSegment.findMany({
        where: { translationId, organizationId, status: 'FAILED' },
        select: { segmentIndex: true },
      });
      const failedSet = new Set(existingFailed.map((s) => s.segmentIndex));
      if (failedSet.size > 0) {
        segmentsToTranslate = sourceTranscript.segments.filter((s) =>
          failedSet.has(s.segmentIndex),
        );
      }
    }

    const rawGlossary = sourceTranscript.project?.glossary;
    const glossary: Record<string, string> = {};
    if (rawGlossary && typeof rawGlossary === 'object' && !Array.isArray(rawGlossary)) {
      for (const [k, v] of Object.entries(rawGlossary)) {
        if (typeof v === 'string' && v.trim()) {
          glossary[k] = v.trim();
        }
      }
    }

    let glossaryEntries: Array<{
      sourceTerm: string;
      preferredTerm: string;
      doNotTranslate: boolean;
      caseSensitive: boolean;
      context?: string;
    }> = [];

    if (this.glossaryService) {
      const resolved = await this.glossaryService.resolveEffectiveEntries(
        organizationId,
        translation.projectId,
        translation.sourceLanguage,
        translation.targetLanguage,
      );
      Object.assign(glossary, resolved.glossaryMap);
      glossaryEntries = resolved.glossaryEntries;
    }

    await this.prisma.workflowTask.updateMany({
      where: { workflowId, taskType: 'LOADING_TRANSCRIPT' },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });

    const aiJobId = retryFailedOnly
      ? `${translationId}_retry_${attempt}`
      : translationId;

    await this.requestAiEngine(
      '/internal/translation/jobs',
      {
        method: 'POST',
        body: JSON.stringify({
          jobId: aiJobId,
          organizationId,
          sourceTranscriptId: transcriptId,
          sourceLanguage: translation.sourceLanguage,
          targetLanguage: translation.targetLanguage,
          ...(translation.sourceLanguage === 'hinglish'
            ? { provider: translation.provider, model: translation.model }
            : {}),
          glossary,
          glossaryEntries,
          segments: segmentsToTranslate.map((seg) => ({
            sourceTranscriptSegmentId: seg.id,
            segmentIndex: seg.segmentIndex,
            text: seg.text,
            startTime: seg.startTime,
            endTime: seg.endTime,
          })),
        }),
      },
      correlationId,
    );

    const timeoutMs = this.configService.get<number>(
      'aiEngine.translationTimeoutMs',
      900000,
    );
    const deadline = Date.now() + timeoutMs;
    let lastStage = '';

    while (Date.now() < deadline) {
      const currentTranslation = await this.prisma.translation.findUnique({
        where: { id: translationId },
        select: { status: true },
      });
      if (currentTranslation?.status === 'CANCELLED') {
        await this.requestAiEngine(
          `/internal/translation/jobs/${aiJobId}/cancel`,
          { method: 'POST' },
          correlationId,
        ).catch(() => undefined);
        return;
      }

      const statusPayload = await this.requestAiEngine<AiTranslationJobStatus>(
        `/internal/translation/jobs/${aiJobId}`,
        { method: 'GET' },
        correlationId,
      );

      if (
        statusPayload.stage !== lastStage ||
        statusPayload.completedSegments > 0
      ) {
        lastStage = statusPayload.stage;
        await this.syncStageProgress(
          workflowId,
          translationId,
          statusPayload,
          attempt,
        );
      }

      if (statusPayload.status === 'COMPLETED') {
        break;
      }

      if (statusPayload.status === 'CANCELLED') {
        return;
      }

      if (statusPayload.status === 'FAILED') {
        const code = statusPayload.errorCode ?? 'TRANSLATION_FAILED';
        const msg =
          statusPayload.errorMessage ?? 'AI Engine translation job failed.';
        if (!statusPayload.retryable) {
          throw new NonRetryableTranslationError(code, msg);
        }
        throw new Error(`${code}: ${msg}`);
      }

      await new Promise((resolve) => setTimeout(resolve, 1200));
    }

    if (Date.now() >= deadline) {
      throw new Error('TRANSLATION_TIMEOUT: AI Engine translation timed out.');
    }

    const result = await this.requestAiEngine<AiTranslationResult>(
      `/internal/translation/jobs/${aiJobId}/result`,
      { method: 'GET' },
      correlationId,
    );

    await this.prisma.$transaction([
      this.prisma.translation.update({
        where: { id: translationId },
        data: { status: 'SAVING_TRANSLATION' },
      }),
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: { status: 'SAVING_TRANSLATION', progressPercentage: 90 },
      }),
      this.prisma.workflowTask.updateMany({
        where: { workflowId, taskType: 'SAVING_TRANSLATION' },
        data: { status: 'RUNNING', attempts: attempt, startedAt: new Date() },
      }),
    ]);

    const sourceSegByIndex = new Map(
      sourceTranscript.segments.map((s) => [s.segmentIndex, s]),
    );

    const completedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const seg of result.segments) {
        const authoritativeSource = sourceSegByIndex.get(seg.segmentIndex);
        if (!authoritativeSource) {
          continue;
        }

        await tx.translationSegment.upsert({
          where: {
            translationId_segmentIndex: {
              translationId,
              segmentIndex: seg.segmentIndex,
            },
          },
          update: {
            aiTranslatedText: seg.translatedText,
            translatedText: seg.translatedText,
            status: seg.status as TranslationSegmentStatus,
            reviewStatus: seg.status === 'FAILED' ? 'NEEDS_REVISION' : 'PENDING_REVIEW',
            warningsJson: seg.warnings as Prisma.InputJsonValue,
            validationIssuesJson: (seg.validationIssues ?? []) as Prisma.InputJsonValue,
            errorMessage: seg.errorMessage,
          },
          create: {
            organizationId,
            translationId,
            sourceTranscriptSegmentId: authoritativeSource.id,
            segmentIndex: authoritativeSource.segmentIndex,
            sourceText: authoritativeSource.text,
            aiTranslatedText: seg.translatedText,
            translatedText: seg.translatedText,
            startTime: authoritativeSource.startTime,
            endTime: authoritativeSource.endTime,
            status: seg.status as TranslationSegmentStatus,
            reviewStatus: seg.status === 'FAILED' ? 'NEEDS_REVISION' : 'PENDING_REVIEW',
            warningsJson: seg.warnings as Prisma.InputJsonValue,
            validationIssuesJson: (seg.validationIssues ?? []) as Prisma.InputJsonValue,
            errorMessage: seg.errorMessage,
          },
        });
      }

      const [completedCount, failedCount, totalCount] = await Promise.all([
        tx.translationSegment.count({
          where: { translationId, status: { in: ['COMPLETED', 'FLAGGED'] } },
        }),
        tx.translationSegment.count({
          where: { translationId, status: 'FAILED' },
        }),
        tx.translationSegment.count({ where: { translationId } }),
      ]);

      const terminalStatus: TranslationStatus =
        completedCount === 0 && failedCount > 0 ? 'FAILED' : 'COMPLETED';
      const terminalWorkflowStatus: WorkflowStatus =
        terminalStatus === 'FAILED' ? 'FAILED' : 'COMPLETED';

      await tx.translation.update({
        where: { id: translationId },
        data: {
          provider: result.provider,
          model: result.model,
          status: terminalStatus,
          totalSegments: totalCount,
          completedSegments: completedCount,
          failedSegments: failedCount,
          usageMetadata: result.usageMetadata as Prisma.InputJsonValue,
          validationSummary: (result.validationSummary ?? {}) as Prisma.InputJsonValue,
          evaluatorModel: result.evaluatorModel ?? null,
          evaluatedAt: result.evaluatedAt ? new Date(result.evaluatedAt) : null,
          completedAt: terminalStatus === 'COMPLETED' ? completedAt : null,
          errorCode:
            terminalStatus === 'FAILED' ? 'ALL_SEGMENTS_FAILED' : null,
          errorMessage:
            terminalStatus === 'FAILED'
              ? 'All translation segments failed.'
              : null,
        },
      });

      await tx.workflowTask.updateMany({
        where: { workflowId },
        data: {
          status: terminalStatus === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
          completedAt,
        },
      });

      await tx.workflow.update({
        where: { id: workflowId },
        data: {
          status: terminalWorkflowStatus,
          progressPercentage: terminalStatus === 'COMPLETED' ? 100 : 90,
          completedAt: terminalStatus === 'COMPLETED' ? completedAt : null,
          errorCode:
            terminalStatus === 'FAILED' ? 'ALL_SEGMENTS_FAILED' : null,
          errorMessage:
            terminalStatus === 'FAILED'
              ? 'All translation segments failed.'
              : null,
        },
      });
    });

    if (this.usageService) {
      const meta = result.usageMetadata ?? {};
      const sourceChars = Number(meta.sourceCharacters ?? 0);
      const inputTokens = Number(meta.inputTokens ?? 0);
      const outputTokens = Number(meta.outputTokens ?? 0);
      const latencyMs = Number(meta.providerLatencyMs ?? 0) || null;

      await this.usageService.recordIdempotent({
        organizationId,
        projectId: translation.projectId,
        userId: translation.createdBy ?? null,
        workflowId,
        resourceType: 'TRANSLATION_CHARACTERS',
        operationType: 'TRANSLATION',
        quantity: sourceChars,
        unit: 'CHARACTERS',
        provider: result.provider,
        model: result.model,
        processingDurationMs: latencyMs,
        idempotencyKey: `usage:tx_chars:${translationId}`,
        metadata: {
          targetLanguage: translation.targetLanguage,
          totalSegments: result.totalSegments,
        },
      });

      if (inputTokens > 0) {
        await this.usageService.recordIdempotent({
          organizationId,
          projectId: translation.projectId,
          userId: translation.createdBy ?? null,
          workflowId,
          resourceType: 'TRANSLATION_INPUT_TOKENS',
          operationType: 'TRANSLATION',
          quantity: inputTokens,
          unit: 'TOKENS',
          provider: result.provider,
          model: result.model,
          idempotencyKey: `usage:tx_in_tokens:${translationId}`,
        });
      }

      if (outputTokens > 0) {
        await this.usageService.recordIdempotent({
          organizationId,
          projectId: translation.projectId,
          userId: translation.createdBy ?? null,
          workflowId,
          resourceType: 'TRANSLATION_OUTPUT_TOKENS',
          operationType: 'TRANSLATION',
          quantity: outputTokens,
          unit: 'TOKENS',
          provider: result.provider,
          model: result.model,
          idempotencyKey: `usage:tx_out_tokens:${translationId}`,
        });
      }
    }

    this.logger.log(
      `[${correlationId}] Completed translation=${translationId} provider=${result.provider} model=${result.model}`,
    );
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<TranslationJobPayload> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { workflowId, translationId, correlationId } = job.data;
    const maxAttempts = job.opts.attempts ?? 3;
    const isUnrecoverable =
      error instanceof UnrecoverableError ||
      error.name === 'UnrecoverableError' ||
      error.name === 'NonRetryableTranslationError';
    const isFinalFailure = isUnrecoverable || job.attemptsMade >= maxAttempts;

    const errorCode =
      error instanceof NonRetryableTranslationError
        ? error.errorCode
        : 'TRANSLATION_PROCESSING_ERROR';
    const sanitizedMessage = error.message.slice(0, 500);

    this.logger.error(
      `[${correlationId}] Translation=${translationId} failed (attempt ${job.attemptsMade}/${maxAttempts}, final=${isFinalFailure}): ${sanitizedMessage}`,
    );

    const nextWorkflowStatus: WorkflowStatus = isFinalFailure
      ? 'FAILED'
      : 'RETRYING';

    await this.prisma.$transaction([
      this.prisma.translation.update({
        where: { id: translationId },
        data: {
          status: isFinalFailure ? 'FAILED' : 'TRANSLATING',
          errorCode,
          errorMessage: sanitizedMessage,
        },
      }),
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: nextWorkflowStatus,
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
    translationId: string,
    statusPayload: AiTranslationJobStatus,
    attempt: number,
  ): Promise<void> {
    let wfStatus: WorkflowStatus = 'TRANSLATING';
    let tlStatus: TranslationStatus = 'TRANSLATING';
    let progress = 45;
    let activeTask = 'TRANSLATING';

    if (statusPayload.stage === 'PREPARING_CONTEXT') {
      wfStatus = 'PREPARING_CONTEXT';
      tlStatus = 'PREPARING_CONTEXT';
      progress = 30;
      activeTask = 'PREPARING_CONTEXT';
    } else if (statusPayload.stage === 'TRANSLATING') {
      wfStatus = 'TRANSLATING';
      tlStatus = 'TRANSLATING';
      const ratio =
        statusPayload.totalSegments > 0
          ? statusPayload.completedSegments / statusPayload.totalSegments
          : 0;
      progress = Math.min(80, 40 + Math.round(ratio * 40));
      activeTask = 'TRANSLATING';
    } else if (statusPayload.stage === 'VALIDATING_TRANSLATION') {
      wfStatus = 'VALIDATING_TRANSLATION';
      tlStatus = 'VALIDATING_TRANSLATION';
      progress = 85;
      activeTask = 'VALIDATING_TRANSLATION';
    }

    await this.prisma.$transaction([
      this.prisma.translation.update({
        where: { id: translationId },
        data: {
          status: tlStatus,
          completedSegments: statusPayload.completedSegments,
          failedSegments: statusPayload.failedSegments,
        },
      }),
      this.prisma.workflow.update({
        where: { id: workflowId },
        data: { status: wfStatus, progressPercentage: progress },
      }),
      this.prisma.workflowTask.updateMany({
        where: { workflowId, taskType: activeTask },
        data: { status: 'RUNNING', attempts: attempt, startedAt: new Date() },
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
        throw new NonRetryableTranslationError(errorCode, message);
      }

      throw new Error(`${errorCode}: ${message}`);
    }

    return payload as T;
  }
}
