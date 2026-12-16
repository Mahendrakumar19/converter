import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ReviewStatus, TranslationSegmentStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  CreateTranslationCommentDto,
  CreateTranslationDto,
  EditTranslationSegmentDto,
  ListTranslationSegmentsQueryDto,
  ReviewTranslationDto,
  ReviewTranslationSegmentDto,
} from './dto/translation.dto';

@Injectable()
export class TranslationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowsService: WorkflowsService,
    private readonly auditService: AuditService,
  ) {}

  async createForTranscript(
    organizationId: string,
    userId: string,
    transcriptId: string,
    dto: CreateTranslationDto,
    ipAddress?: string,
  ) {
    const transcript = await this.prisma.transcript.findFirst({
      where: { id: transcriptId, organizationId },
    });

    if (!transcript) {
      throw new NotFoundException({
        errorCode: 'TRANSCRIPT_NOT_FOUND',
        message: 'Transcript not found in your organization.',
      });
    }

    const { translation, workflow, duplicate } =
      await this.workflowsService.enqueueTranslation({
        transcript,
        targetLanguage: dto.targetLanguage,
        forceNewVersion: dto.forceNewVersion,
        createdBy: userId,
      });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSLATION_REQUESTED',
      resourceType: 'translation',
      resourceId: translation.id,
      ipAddress,
      metadata: {
        transcriptId: transcript.id,
        targetLanguage: translation.targetLanguage,
        version: translation.version,
        duplicate,
      },
    });

    return {
      translation,
      workflow,
      duplicate,
    };
  }

  async listForTranscript(organizationId: string, transcriptId: string) {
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

    const translations = await this.prisma.translation.findMany({
      where: { organizationId, sourceTranscriptId: transcriptId },
      orderBy: [{ version: 'desc' }, { createdAt: 'desc' }],
      include: {
        workflow: {
          include: { tasks: { orderBy: { createdAt: 'asc' } } },
        },
        reviewer: { select: { id: true, fullName: true, email: true } },
        creator: { select: { id: true, fullName: true, email: true } },
      },
    });

    return {
      data: translations,
      meta: { total: translations.length },
    };
  }

  async getTranslation(organizationId: string, translationId: string) {
    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
      include: {
        workflow: {
          include: { tasks: { orderBy: { createdAt: 'asc' } } },
        },
        reviewer: { select: { id: true, fullName: true, email: true } },
        creator: { select: { id: true, fullName: true, email: true } },
      },
    });

    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    return translation;
  }

  async getSegments(
    organizationId: string,
    translationId: string,
    query: ListTranslationSegmentsQueryDto,
  ) {
    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
      select: { id: true },
    });

    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    const page = Math.max(1, parseInt(query.page ?? '1', 10) || 1);
    const limit = Math.min(
      200,
      Math.max(1, parseInt(query.limit ?? '50', 10) || 50),
    );
    const skip = (page - 1) * limit;

    const search = query.q?.trim();
    const where: Prisma.TranslationSegmentWhereInput = {
      organizationId,
      translationId,
      ...(query.status
        ? { status: query.status as TranslationSegmentStatus }
        : {}),
      ...(search
        ? {
            OR: [
              { sourceText: { contains: search, mode: 'insensitive' } },
              { translatedText: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [segments, total] = await this.prisma.$transaction([
      this.prisma.translationSegment.findMany({
        where,
        orderBy: { segmentIndex: 'asc' },
        skip,
        take: limit,
        include: {
          reviewer: { select: { id: true, fullName: true, email: true } },
          _count: { select: { revisions: true, comments: true } },
        },
      }),
      this.prisma.translationSegment.count({ where }),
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

  async editSegment(
    organizationId: string,
    userId: string,
    translationId: string,
    segmentId: string,
    dto: EditTranslationSegmentDto,
    ipAddress?: string,
  ) {
    const segment = await this.prisma.translationSegment.findFirst({
      where: { id: segmentId, translationId, organizationId },
      include: { translation: true },
    });

    if (!segment) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_SEGMENT_NOT_FOUND',
        message: 'Translation segment not found in your organization.',
      });
    }

    if (segment.translation.reviewStatus === 'APPROVED') {
      throw new ConflictException({
        errorCode: 'TRANSLATION_ALREADY_APPROVED',
        message:
          'Approved translations are locked. Create a new version or roll back to edit.',
      });
    }

    const nextText = dto.translatedText.trim();
    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.translationSegmentRevision.create({
        data: {
          organizationId,
          translationSegmentId: segment.id,
          previousText: segment.translatedText,
          newText: nextText,
          editedBy: userId,
          comment: dto.comment?.trim() || null,
        },
      });

      const nextSegment = await tx.translationSegment.update({
        where: { id: segment.id },
        data: {
          translatedText: nextText,
          status: 'COMPLETED',
          reviewStatus: 'IN_REVIEW',
          flaggedReason: null,
          errorMessage: null,
          reviewedBy: userId,
          reviewedAt: now,
        },
        include: {
          reviewer: { select: { id: true, fullName: true, email: true } },
          _count: { select: { revisions: true, comments: true } },
        },
      });

      if (dto.comment?.trim()) {
        await tx.translationComment.create({
          data: {
            organizationId,
            translationId,
            translationSegmentId: segment.id,
            authorId: userId,
            body: dto.comment.trim(),
          },
        });
      }

      if (segment.translation.reviewStatus === 'PENDING_REVIEW') {
        await tx.translation.update({
          where: { id: translationId },
          data: { reviewStatus: 'IN_REVIEW' },
        });
      }

      const [completedCount, failedCount] = await Promise.all([
        tx.translationSegment.count({
          where: { translationId, status: { in: ['COMPLETED', 'FLAGGED'] } },
        }),
        tx.translationSegment.count({
          where: { translationId, status: 'FAILED' },
        }),
      ]);

      await tx.translation.update({
        where: { id: translationId },
        data: {
          completedSegments: completedCount,
          failedSegments: failedCount,
        },
      });

      return nextSegment;
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSLATION_SEGMENT_EDITED',
      resourceType: 'translation_segment',
      resourceId: segment.id,
      ipAddress,
      metadata: {
        translationId,
        segmentIndex: segment.segmentIndex,
      },
    });

    return updated;
  }

  async getSegmentRevisions(
    organizationId: string,
    translationId: string,
    segmentId: string,
  ) {
    const seg = await this.prisma.translationSegment.findFirst({
      where: { id: segmentId, translationId, organizationId },
      select: {
        id: true,
        segmentIndex: true,
        aiTranslatedText: true,
        translatedText: true,
      },
    });

    if (!seg) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_SEGMENT_NOT_FOUND',
        message: 'Translation segment not found in your organization.',
      });
    }

    const revisions = await this.prisma.translationSegmentRevision.findMany({
      where: { organizationId, translationSegmentId: segmentId },
      orderBy: { createdAt: 'desc' },
      include: {
        editor: { select: { id: true, fullName: true, email: true } },
      },
    });

    return {
      segment: seg,
      revisions,
    };
  }

  async reviewSegment(
    organizationId: string,
    user: AuthenticatedUser,
    translationId: string,
    segmentId: string,
    dto: ReviewTranslationSegmentDto,
    ipAddress?: string,
  ) {
    if (
      (dto.reviewStatus === 'APPROVED' || dto.reviewStatus === 'REJECTED') &&
      !user.isSuperAdmin &&
      !user.permissions.includes('translations:approve')
    ) {
      throw new ForbiddenException({
        errorCode: 'APPROVAL_PERMISSION_REQUIRED',
        message: 'You do not have translations:approve permission.',
      });
    }

    const segment = await this.prisma.translationSegment.findFirst({
      where: { id: segmentId, translationId, organizationId },
    });

    if (!segment) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_SEGMENT_NOT_FOUND',
        message: 'Translation segment not found in your organization.',
      });
    }

    if (dto.reviewStatus === 'APPROVED' && segment.status === 'FAILED') {
      throw new ConflictException({
        errorCode: 'CANNOT_APPROVE_FAILED_SEGMENT',
        message: 'Failed segments must be fixed before approval.',
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const seg = await tx.translationSegment.update({
        where: { id: segment.id },
        data: {
          reviewStatus: dto.reviewStatus as ReviewStatus,
          flaggedReason: dto.flaggedReason?.trim() || null,
          reviewedBy: user.userId,
          reviewedAt: new Date(),
        },
        include: {
          reviewer: { select: { id: true, fullName: true, email: true } },
          _count: { select: { revisions: true, comments: true } },
        },
      });

      if (dto.comment?.trim()) {
        await tx.translationComment.create({
          data: {
            organizationId,
            translationId,
            translationSegmentId: segment.id,
            authorId: user.userId,
            body: dto.comment.trim(),
          },
        });
      }

      return seg;
    });

    await this.auditService.record({
      organizationId,
      userId: user.userId,
      action: 'TRANSLATION_SEGMENT_REVIEWED',
      resourceType: 'translation_segment',
      resourceId: segment.id,
      ipAddress,
      metadata: {
        translationId,
        reviewStatus: dto.reviewStatus,
      },
    });

    return updated;
  }

  async reviewTranslation(
    organizationId: string,
    user: AuthenticatedUser,
    translationId: string,
    dto: ReviewTranslationDto,
    ipAddress?: string,
  ) {
    if (
      (dto.reviewStatus === 'APPROVED' || dto.reviewStatus === 'REJECTED') &&
      !user.isSuperAdmin &&
      !user.permissions.includes('translations:approve')
    ) {
      throw new ForbiddenException({
        errorCode: 'APPROVAL_PERMISSION_REQUIRED',
        message: 'You do not have translations:approve permission.',
      });
    }

    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
    });

    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    if (dto.reviewStatus === 'APPROVED') {
      if (translation.status !== 'COMPLETED') {
        throw new ConflictException({
          errorCode: 'TRANSLATION_NOT_COMPLETED',
          message: 'Only completed translations can be approved.',
        });
      }

      const failedSegmentCount = await this.prisma.translationSegment.count({
        where: { translationId, organizationId, status: 'FAILED' },
      });
      if (failedSegmentCount > 0) {
        throw new ConflictException({
          errorCode: 'FAILED_SEGMENTS_UNRESOLVED',
          message: `${failedSegmentCount} failed segment(s) must be edited/fixed before approving.`,
        });
      }
    }

    const updated = await this.prisma.translation.update({
      where: { id: translation.id },
      data: {
        reviewStatus: dto.reviewStatus as ReviewStatus,
        reviewedBy: user.userId,
        reviewedAt: new Date(),
        reviewNotes: dto.reviewNotes?.trim() || null,
      },
      include: {
        reviewer: { select: { id: true, fullName: true, email: true } },
        creator: { select: { id: true, fullName: true, email: true } },
      },
    });

    await this.auditService.record({
      organizationId,
      userId: user.userId,
      action: `TRANSLATION_REVIEW_${dto.reviewStatus}`,
      resourceType: 'translation',
      resourceId: translation.id,
      ipAddress,
      metadata: {
        reviewStatus: dto.reviewStatus,
        version: translation.version,
      },
    });

    return updated;
  }

  async listComments(organizationId: string, translationId: string) {
    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
      select: { id: true },
    });
    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    const comments = await this.prisma.translationComment.findMany({
      where: { organizationId, translationId },
      orderBy: { createdAt: 'desc' },
      include: {
        author: { select: { id: true, fullName: true, email: true } },
        segment: { select: { id: true, segmentIndex: true } },
      },
    });

    return { data: comments };
  }

  async addComment(
    organizationId: string,
    userId: string,
    translationId: string,
    dto: CreateTranslationCommentDto,
    ipAddress?: string,
  ) {
    const translation = await this.prisma.translation.findFirst({
      where: { id: translationId, organizationId },
      select: { id: true },
    });
    if (!translation) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    if (dto.translationSegmentId) {
      const seg = await this.prisma.translationSegment.findFirst({
        where: {
          id: dto.translationSegmentId,
          translationId,
          organizationId,
        },
        select: { id: true },
      });
      if (!seg) {
        throw new NotFoundException({
          errorCode: 'TRANSLATION_SEGMENT_NOT_FOUND',
          message: 'Segment does not belong to this translation.',
        });
      }
    }

    const comment = await this.prisma.translationComment.create({
      data: {
        organizationId,
        translationId,
        translationSegmentId: dto.translationSegmentId ?? null,
        authorId: userId,
        body: dto.body.trim(),
      },
      include: {
        author: { select: { id: true, fullName: true, email: true } },
        segment: { select: { id: true, segmentIndex: true } },
      },
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSLATION_COMMENT_ADDED',
      resourceType: 'translation',
      resourceId: translationId,
      ipAddress,
      metadata: { commentId: comment.id },
    });

    return comment;
  }

  async compareVersions(
    organizationId: string,
    translationIdA: string,
    translationIdB: string,
  ) {
    const [a, b] = await Promise.all([
      this.prisma.translation.findFirst({
        where: { id: translationIdA, organizationId },
        include: { segments: { orderBy: { segmentIndex: 'asc' } } },
      }),
      this.prisma.translation.findFirst({
        where: { id: translationIdB, organizationId },
        include: { segments: { orderBy: { segmentIndex: 'asc' } } },
      }),
    ]);

    if (!a || !b) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'One or both translations were not found in your organization.',
      });
    }

    if (
      a.sourceTranscriptId !== b.sourceTranscriptId ||
      a.targetLanguage !== b.targetLanguage
    ) {
      throw new BadRequestException({
        errorCode: 'INCOMPATIBLE_TRANSLATION_VERSIONS',
        message: 'Versions must share the same source transcript and target language.',
      });
    }

    const bMap = new Map(b.segments.map((s) => [s.segmentIndex, s]));
    const rows = a.segments.map((segA) => {
      const segB = bMap.get(segA.segmentIndex);
      return {
        segmentIndex: segA.segmentIndex,
        startTime: segA.startTime,
        endTime: segA.endTime,
        sourceText: segA.sourceText,
        versionAText: segA.translatedText,
        versionAAiText: segA.aiTranslatedText,
        versionBText: segB?.translatedText ?? '',
        versionBAiText: segB?.aiTranslatedText ?? '',
        differs: segA.translatedText !== (segB?.translatedText ?? ''),
      };
    });

    return {
      versionA: {
        id: a.id,
        version: a.version,
        provider: a.provider,
        model: a.model,
        reviewStatus: a.reviewStatus,
      },
      versionB: {
        id: b.id,
        version: b.version,
        provider: b.provider,
        model: b.model,
        reviewStatus: b.reviewStatus,
      },
      changedSegmentsCount: rows.filter((r) => r.differs).length,
      segments: rows,
    };
  }

  async rollbackToVersion(
    organizationId: string,
    userId: string,
    targetTranslationId: string,
    ipAddress?: string,
  ) {
    const source = await this.prisma.translation.findFirst({
      where: { id: targetTranslationId, organizationId },
      include: { segments: { orderBy: { segmentIndex: 'asc' } } },
    });

    if (!source) {
      throw new NotFoundException({
        errorCode: 'TRANSLATION_NOT_FOUND',
        message: 'Translation not found in your organization.',
      });
    }

    if (source.status !== 'COMPLETED') {
      throw new ConflictException({
        errorCode: 'CANNOT_ROLLBACK_INCOMPLETE_VERSION',
        message: 'Can only roll back to a completed translation version.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const latest = await tx.translation.findFirst({
        where: {
          organizationId,
          sourceTranscriptId: source.sourceTranscriptId,
          targetLanguage: source.targetLanguage,
        },
        orderBy: { version: 'desc' },
        select: { version: true },
      });

      const nextVersion = (latest?.version ?? source.version) + 1;

      const nextTranslation = await tx.translation.create({
        data: {
          organizationId,
          projectId: source.projectId,
          sourceTranscriptId: source.sourceTranscriptId,
          workflowId: null,
          createdBy: userId,
          parentTranslationId: source.id,
          sourceLanguage: source.sourceLanguage,
          targetLanguage: source.targetLanguage,
          provider: source.provider,
          model: source.model,
          version: nextVersion,
          status: 'COMPLETED',
          reviewStatus: 'PENDING_REVIEW',
          totalSegments: source.segments.length,
          completedSegments: source.segments.filter(
            (s) => s.status === 'COMPLETED' || s.status === 'FLAGGED',
          ).length,
          failedSegments: source.segments.filter((s) => s.status === 'FAILED')
            .length,
          usageMetadata: source.usageMetadata as Prisma.InputJsonValue,
          validationSummary: source.validationSummary as Prisma.InputJsonValue,
          evaluatorModel: source.evaluatorModel,
          evaluatedAt: source.evaluatedAt,
          completedAt: new Date(),
        },
      });

      if (source.segments.length > 0) {
        await tx.translationSegment.createMany({
          data: source.segments.map((seg) => ({
            organizationId,
            translationId: nextTranslation.id,
            sourceTranscriptSegmentId: seg.sourceTranscriptSegmentId,
            segmentIndex: seg.segmentIndex,
            sourceText: seg.sourceText,
            aiTranslatedText: seg.aiTranslatedText,
            translatedText: seg.translatedText,
            startTime: seg.startTime,
            endTime: seg.endTime,
            status: seg.status,
            reviewStatus: 'PENDING_REVIEW',
            warningsJson: seg.warningsJson as Prisma.InputJsonValue,
            validationIssuesJson:
              seg.validationIssuesJson as Prisma.InputJsonValue,
            errorMessage: seg.errorMessage,
          })),
        });
      }

      return nextTranslation;
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSLATION_ROLLED_BACK',
      resourceType: 'translation',
      resourceId: created.id,
      ipAddress,
      metadata: {
        parentTranslationId: source.id,
        restoredFromVersion: source.version,
        newVersion: created.version,
      },
    });

    return {
      translation: created,
      restoredFromTranslationId: source.id,
      restoredFromVersion: source.version,
    };
  }

  async retry(
    organizationId: string,
    userId: string,
    translationId: string,
    ipAddress?: string,
  ) {
    const result = await this.workflowsService.retryTranslation(
      organizationId,
      translationId,
    );

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSLATION_RETRIED',
      resourceType: 'translation',
      resourceId: translationId,
      ipAddress,
    });

    return result;
  }

  async cancel(
    organizationId: string,
    userId: string,
    translationId: string,
    ipAddress?: string,
  ) {
    const translation = await this.workflowsService.cancelTranslation(
      organizationId,
      translationId,
    );

    await this.auditService.record({
      organizationId,
      userId,
      action: 'TRANSLATION_CANCELLED',
      resourceType: 'translation',
      resourceId: translationId,
      ipAddress,
    });

    return translation;
  }
}
