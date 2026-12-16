import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  ListTranscriptSegmentsQueryDto,
  StartTranscriptionDto,
} from './dto/transcription.dto';

@Injectable()
export class TranscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowsService: WorkflowsService,
    private readonly auditService: AuditService,
  ) {}

  async startForVideo(
    organizationId: string,
    userId: string,
    videoId: string,
    dto: StartTranscriptionDto,
    ipAddress?: string,
  ) {
    const mediaAsset = await this.prisma.mediaAsset.findFirst({
      where: { id: videoId, organizationId },
    });

    if (!mediaAsset) {
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Media asset not found in your organization.',
      });
    }

    const { workflow, duplicate } =
      await this.workflowsService.enqueueTranscription(
        mediaAsset,
        dto.language,
      );

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSCRIPTION_REQUESTED',
      resourceType: 'workflow',
      resourceId: workflow.id,
      ipAddress,
      metadata: {
        mediaAssetId: mediaAsset.id,
        languageOverride: dto.language ?? 'auto',
        duplicate,
      },
    });

    return {
      workflow,
      duplicate,
    };
  }

  async getForVideo(organizationId: string, videoId: string) {
    const mediaAsset = await this.prisma.mediaAsset.findFirst({
      where: { id: videoId, organizationId },
    });

    if (!mediaAsset) {
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Media asset not found in your organization.',
      });
    }

    const [latestWorkflow, latestTranscript] = await this.prisma.$transaction([
      this.prisma.workflow.findFirst({
        where: {
          organizationId,
          sourceMediaAssetId: videoId,
          workflowType: 'TRANSCRIPTION',
        },
        orderBy: { createdAt: 'desc' },
        include: { tasks: { orderBy: { createdAt: 'asc' } } },
      }),
      this.prisma.transcript.findFirst({
        where: { organizationId, mediaAssetId: videoId },
        orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { segments: true } },
        },
      }),
    ]);

    return {
      mediaAssetId: videoId,
      workflow: latestWorkflow,
      transcript: latestTranscript
        ? {
            id: latestTranscript.id,
            organizationId: latestTranscript.organizationId,
            projectId: latestTranscript.projectId,
            mediaAssetId: latestTranscript.mediaAssetId,
            workflowId: latestTranscript.workflowId,
            languageCode: latestTranscript.languageCode,
            detectedLanguage: latestTranscript.detectedLanguage,
            languageName: latestTranscript.languageName,
            languageConfidence: latestTranscript.languageConfidence,
            languageWarning: latestTranscript.languageWarning,
            modelName: latestTranscript.modelName,
            modelVersion: latestTranscript.modelVersion,
            status: latestTranscript.status,
            fullText: latestTranscript.fullText,
            wordCount: latestTranscript.wordCount,
            durationSeconds: latestTranscript.durationSeconds,
            processingDurationMs: latestTranscript.processingDurationMs,
            segmentCount: latestTranscript._count.segments,
            createdAt: latestTranscript.createdAt,
            updatedAt: latestTranscript.updatedAt,
          }
        : null,
    };
  }

  async getTranscript(organizationId: string, transcriptId: string) {
    const transcript = await this.prisma.transcript.findFirst({
      where: { id: transcriptId, organizationId },
      include: {
        _count: { select: { segments: true } },
      },
    });

    if (!transcript) {
      throw new NotFoundException({
        errorCode: 'TRANSCRIPT_NOT_FOUND',
        message: 'Transcript not found in your organization.',
      });
    }

    return {
      id: transcript.id,
      organizationId: transcript.organizationId,
      projectId: transcript.projectId,
      mediaAssetId: transcript.mediaAssetId,
      workflowId: transcript.workflowId,
      languageCode: transcript.languageCode,
      detectedLanguage: transcript.detectedLanguage,
      languageName: transcript.languageName,
      languageConfidence: transcript.languageConfidence,
      languageWarning: transcript.languageWarning,
      modelName: transcript.modelName,
      modelVersion: transcript.modelVersion,
      status: transcript.status,
      fullText: transcript.fullText,
      wordCount: transcript.wordCount,
      durationSeconds: transcript.durationSeconds,
      processingDurationMs: transcript.processingDurationMs,
      segmentCount: transcript._count.segments,
      createdAt: transcript.createdAt,
      updatedAt: transcript.updatedAt,
    };
  }

  async getTranscriptSegments(
    organizationId: string,
    transcriptId: string,
    query: ListTranscriptSegmentsQueryDto,
  ) {
    const transcript = await this.prisma.transcript.findFirst({
      where: { id: transcriptId, organizationId },
      select: { id: true },
    });

    if (!transcript) {
      throw new NotFoundException({
        errorCode: 'TRANSCRIPT_NOT_FOUND',
        message: 'Transcript not found in your organization.',
      });
    }

    const page = Math.max(1, parseInt(query.page ?? '1', 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, parseInt(query.limit ?? '50', 10) || 50),
    );
    const skip = (page - 1) * limit;

    const where: Prisma.TranscriptSegmentWhereInput = {
      organizationId,
      transcriptId,
      ...(query.q && query.q.trim().length > 0
        ? {
            text: {
              contains: query.q.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
    };

    const [segments, total] = await this.prisma.$transaction([
      this.prisma.transcriptSegment.findMany({
        where,
        orderBy: { segmentIndex: 'asc' },
        skip,
        take: limit,
      }),
      this.prisma.transcriptSegment.count({ where }),
    ]);

    return {
      data: segments,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }
}
