import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface RecordUsageInput {
  organizationId: string;
  projectId?: string | null;
  userId?: string | null;
  workflowId?: string | null;
  resourceType:
    | 'STORAGE_BYTES'
    | 'VIDEO_DURATION_SECONDS'
    | 'AUDIO_DURATION_SECONDS'
    | 'TRANSCRIPTION_MINUTES'
    | 'TRANSLATION_CHARACTERS'
    | 'TRANSLATION_INPUT_TOKENS'
    | 'TRANSLATION_OUTPUT_TOKENS';
  operationType:
    | 'UPLOAD'
    | 'AUDIO_EXTRACTION'
    | 'TRANSCRIPTION'
    | 'TRANSLATION'
    | 'STORAGE_DELETE';
  quantity: number;
  unit: 'BYTES' | 'SECONDS' | 'MINUTES' | 'CHARACTERS' | 'TOKENS';
  provider?: string | null;
  model?: string | null;
  processingDurationMs?: number | null;
  estimatedCostUsd?: number | null;
  actualCostUsd?: number | null;
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService) {}

  async recordIdempotent(input: RecordUsageInput): Promise<void> {
    await this.prisma.usageRecord.upsert({
      where: { idempotencyKey: input.idempotencyKey },
      update: {},
      create: {
        organizationId: input.organizationId,
        projectId: input.projectId ?? null,
        userId: input.userId ?? null,
        workflowId: input.workflowId ?? null,
        resourceType: input.resourceType,
        operationType: input.operationType,
        quantity: new Prisma.Decimal(Number(input.quantity || 0).toFixed(6)),
        unit: input.unit,
        provider: input.provider ?? null,
        model: input.model ?? null,
        processingDurationMs: input.processingDurationMs ?? null,
        estimatedCostUsd:
          input.estimatedCostUsd !== undefined && input.estimatedCostUsd !== null
            ? new Prisma.Decimal(input.estimatedCostUsd.toFixed(6))
            : null,
        actualCostUsd:
          input.actualCostUsd !== undefined && input.actualCostUsd !== null
            ? new Prisma.Decimal(input.actualCostUsd.toFixed(6))
            : null,
        idempotencyKey: input.idempotencyKey,
        metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
      },
    });
  }

  async listRecords(
    organizationId: string,
    query: {
      projectId?: string;
      resourceType?: string;
      operationType?: string;
      from?: string;
      to?: string;
      page?: string;
      limit?: string;
    },
  ) {
    const page = Math.max(1, parseInt(query.page ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit ?? '25', 10) || 25));
    const skip = (page - 1) * limit;

    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (query.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }

    const where: Prisma.UsageRecordWhereInput = {
      organizationId,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.resourceType ? { resourceType: query.resourceType } : {}),
      ...(query.operationType ? { operationType: query.operationType } : {}),
      ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.usageRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          project: { select: { id: true, name: true } },
        },
      }),
      this.prisma.usageRecord.count({ where }),
    ]);

    return {
      data: rows.map((r) => ({
        ...r,
        quantity: Number(r.quantity),
        estimatedCostUsd: r.estimatedCostUsd ? Number(r.estimatedCostUsd) : null,
        actualCostUsd: r.actualCostUsd ? Number(r.actualCostUsd) : null,
      })),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getSummary(
    organizationId: string,
    query?: { from?: string; to?: string; projectId?: string },
  ) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query?.from) {
      const d = new Date(query.from);
      if (!Number.isNaN(d.getTime())) createdAt.gte = d;
    }
    if (query?.to) {
      const d = new Date(query.to);
      if (!Number.isNaN(d.getTime())) createdAt.lte = d;
    }

    const where: Prisma.UsageRecordWhereInput = {
      organizationId,
      ...(query?.projectId ? { projectId: query.projectId } : {}),
      ...(Object.keys(createdAt).length > 0 ? { createdAt } : {}),
    };

    const grouped = await this.prisma.usageRecord.groupBy({
      by: ['resourceType', 'operationType', 'unit', 'provider', 'model'],
      where,
      _sum: {
        quantity: true,
        processingDurationMs: true,
        estimatedCostUsd: true,
        actualCostUsd: true,
      },
      _count: { _all: true },
    });

    const totalsByResource: Record<string, { quantity: number; unit: string; events: number }> = {};
    for (const row of grouped) {
      const qty = Number(row._sum.quantity ?? 0);
      if (!totalsByResource[row.resourceType]) {
        totalsByResource[row.resourceType] = {
          quantity: 0,
          unit: row.unit,
          events: 0,
        };
      }
      totalsByResource[row.resourceType].quantity += qty;
      totalsByResource[row.resourceType].events += row._count._all;
    }

    return {
      organizationId,
      pricingPolicy:
        'Metering tracks actual verified resource quantities; cost estimates are null unless provider pricing rates or billing invoices are explicitly configured.',
      totalsByResource,
      breakdown: grouped.map((g) => ({
        resourceType: g.resourceType,
        operationType: g.operationType,
        unit: g.unit,
        provider: g.provider,
        model: g.model,
        quantity: Number(g._sum.quantity ?? 0),
        processingDurationMs: g._sum.processingDurationMs ?? 0,
        estimatedCostUsd: g._sum.estimatedCostUsd
          ? Number(g._sum.estimatedCostUsd)
          : null,
        actualCostUsd: g._sum.actualCostUsd ? Number(g._sum.actualCostUsd) : null,
        events: g._count._all,
      })),
    };
  }
}
