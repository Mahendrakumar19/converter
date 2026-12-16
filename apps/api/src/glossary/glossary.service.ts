import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateGlossaryEntryDto,
  ImportGlossaryCsvDto,
  UpdateGlossaryEntryDto,
} from './dto/glossary.dto';

function escapeCsvCell(value: string | boolean | null | undefined): string {
  const str = String(value ?? '');
  // Neutralize formula injection in spreadsheet tools
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function parseCsvLines(raw: string): string[][] {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  });
}

@Injectable()
export class GlossaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(
    organizationId: string,
    query: {
      projectId?: string;
      sourceLanguage?: string;
      targetLanguage?: string;
      q?: string;
      isActive?: string;
      page?: string;
      limit?: string;
    },
  ) {
    const page = Math.max(1, parseInt(query.page ?? '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit ?? '50', 10) || 50));
    const skip = (page - 1) * limit;

    const search = query.q?.trim();
    const where: Prisma.GlossaryEntryWhereInput = {
      organizationId,
      ...(query.projectId ? { projectId: query.projectId } : {}),
      ...(query.sourceLanguage
        ? { sourceLanguage: query.sourceLanguage.trim().toLowerCase() }
        : {}),
      ...(query.targetLanguage
        ? { targetLanguage: query.targetLanguage.trim().toLowerCase() }
        : {}),
      ...(query.isActive === 'true'
        ? { isActive: true }
        : query.isActive === 'false'
          ? { isActive: false }
          : {}),
      ...(search
        ? {
            OR: [
              { sourceTerm: { contains: search, mode: 'insensitive' } },
              { preferredTerm: { contains: search, mode: 'insensitive' } },
              { category: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [entries, total] = await this.prisma.$transaction([
      this.prisma.glossaryEntry.findMany({
        where,
        orderBy: [{ sourceTerm: 'asc' }, { updatedAt: 'desc' }],
        skip,
        take: limit,
        include: {
          project: { select: { id: true, name: true } },
        },
      }),
      this.prisma.glossaryEntry.count({ where }),
    ]);

    return {
      data: entries,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async create(
    organizationId: string,
    userId: string,
    dto: CreateGlossaryEntryDto,
    ipAddress?: string,
  ) {
    if (dto.projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: dto.projectId, organizationId },
        select: { id: true },
      });
      if (!proj) {
        throw new NotFoundException({
          errorCode: 'PROJECT_NOT_FOUND',
          message: 'Project not found in your organization.',
        });
      }
    }

    const srcLang = dto.sourceLanguage.trim().toLowerCase();
    const tgtLang = dto.targetLanguage.trim().toLowerCase();
    const sourceTerm = dto.sourceTerm.trim();

    const duplicate = await this.prisma.glossaryEntry.findFirst({
      where: {
        organizationId,
        projectId: dto.projectId ?? null,
        sourceLanguage: srcLang,
        targetLanguage: tgtLang,
        sourceTerm: { equals: sourceTerm, mode: 'insensitive' },
      },
    });

    if (duplicate) {
      throw new ConflictException({
        errorCode: 'GLOSSARY_TERM_EXISTS',
        message: `Glossary term '${sourceTerm}' already exists for ${srcLang} -> ${tgtLang}.`,
      });
    }

    const entry = await this.prisma.glossaryEntry.create({
      data: {
        organizationId,
        projectId: dto.projectId ?? null,
        sourceTerm,
        preferredTerm: dto.preferredTerm.trim(),
        sourceLanguage: srcLang,
        targetLanguage: tgtLang,
        description: dto.description?.trim() || null,
        context: dto.context?.trim() || null,
        category: dto.category?.trim() || null,
        doNotTranslate: Boolean(dto.doNotTranslate),
        caseSensitive: Boolean(dto.caseSensitive),
        isActive: dto.isActive ?? true,
        createdBy: userId,
      },
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'GLOSSARY_ENTRY_CREATED',
      resourceType: 'glossary_entry',
      resourceId: entry.id,
      ipAddress,
      metadata: {
        sourceTerm: entry.sourceTerm,
        preferredTerm: entry.preferredTerm,
        sourceLanguage: entry.sourceLanguage,
        targetLanguage: entry.targetLanguage,
        projectId: entry.projectId,
      },
    });

    return entry;
  }

  async update(
    organizationId: string,
    userId: string,
    entryId: string,
    dto: UpdateGlossaryEntryDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.glossaryEntry.findFirst({
      where: { id: entryId, organizationId },
    });

    if (!existing) {
      throw new NotFoundException({
        errorCode: 'GLOSSARY_ENTRY_NOT_FOUND',
        message: 'Glossary entry not found in your organization.',
      });
    }

    const updated = await this.prisma.glossaryEntry.update({
      where: { id: existing.id },
      data: {
        ...(dto.sourceTerm !== undefined ? { sourceTerm: dto.sourceTerm.trim() } : {}),
        ...(dto.preferredTerm !== undefined
          ? { preferredTerm: dto.preferredTerm.trim() }
          : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() || null }
          : {}),
        ...(dto.context !== undefined ? { context: dto.context.trim() || null } : {}),
        ...(dto.category !== undefined ? { category: dto.category.trim() || null } : {}),
        ...(dto.doNotTranslate !== undefined
          ? { doNotTranslate: dto.doNotTranslate }
          : {}),
        ...(dto.caseSensitive !== undefined ? { caseSensitive: dto.caseSensitive } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        version: existing.version + 1,
      },
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'GLOSSARY_ENTRY_UPDATED',
      resourceType: 'glossary_entry',
      resourceId: updated.id,
      ipAddress,
      metadata: { version: updated.version },
    });

    return updated;
  }

  async remove(
    organizationId: string,
    userId: string,
    entryId: string,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.glossaryEntry.findFirst({
      where: { id: entryId, organizationId },
    });

    if (!existing) {
      throw new NotFoundException({
        errorCode: 'GLOSSARY_ENTRY_NOT_FOUND',
        message: 'Glossary entry not found in your organization.',
      });
    }

    await this.prisma.glossaryEntry.delete({ where: { id: existing.id } });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'GLOSSARY_ENTRY_DELETED',
      resourceType: 'glossary_entry',
      resourceId: existing.id,
      ipAddress,
      metadata: { sourceTerm: existing.sourceTerm },
    });

    return { deleted: true, id: existing.id };
  }

  async importCsv(
    organizationId: string,
    userId: string,
    dto: ImportGlossaryCsvDto,
    ipAddress?: string,
  ) {
    if (dto.projectId) {
      const proj = await this.prisma.project.findFirst({
        where: { id: dto.projectId, organizationId },
        select: { id: true },
      });
      if (!proj) {
        throw new NotFoundException({
          errorCode: 'PROJECT_NOT_FOUND',
          message: 'Project not found in your organization.',
        });
      }
    }

    const rows = parseCsvLines(dto.csvContent);
    if (rows.length === 0) {
      throw new BadRequestException({
        errorCode: 'EMPTY_CSV',
        message: 'CSV payload is empty.',
      });
    }

    let startIdx = 0;
    const firstCol = (rows[0][0] ?? '').toLowerCase();
    if (firstCol === 'sourceterm' || firstCol === 'source_term') {
      startIdx = 1;
    }

    let created = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (let i = startIdx; i < rows.length; i += 1) {
      const cols = rows[i];
      const sourceTerm = (cols[0] ?? '').trim();
      const preferredTerm = (cols[1] ?? '').trim();
      const sourceLanguage = (cols[2] ?? 'en').trim().toLowerCase();
      const targetLanguage = (cols[3] ?? 'hi').trim().toLowerCase();
      const doNotTranslate = ['true', '1', 'yes'].includes(
        (cols[4] ?? '').trim().toLowerCase(),
      );
      const caseSensitive = ['true', '1', 'yes'].includes(
        (cols[5] ?? '').trim().toLowerCase(),
      );
      const category = (cols[6] ?? '').trim() || null;
      const context = (cols[7] ?? '').trim() || null;
      const description = (cols[8] ?? '').trim() || null;

      if (!sourceTerm || !preferredTerm) {
        errors.push(`Row ${i + 1}: sourceTerm and preferredTerm are required.`);
        continue;
      }

      const duplicate = await this.prisma.glossaryEntry.findFirst({
        where: {
          organizationId,
          projectId: dto.projectId ?? null,
          sourceLanguage,
          targetLanguage,
          sourceTerm: { equals: sourceTerm, mode: 'insensitive' },
        },
      });

      if (duplicate) {
        skipped += 1;
        continue;
      }

      await this.prisma.glossaryEntry.create({
        data: {
          organizationId,
          projectId: dto.projectId ?? null,
          sourceTerm,
          preferredTerm,
          sourceLanguage,
          targetLanguage,
          doNotTranslate,
          caseSensitive,
          category,
          context,
          description,
          createdBy: userId,
        },
      });
      created += 1;
    }

    await this.auditService.record({
      organizationId,
      userId,
      action: 'GLOSSARY_CSV_IMPORTED',
      resourceType: 'glossary_entry',
      ipAddress,
      metadata: { created, skipped, errorCount: errors.length },
    });

    return { created, skipped, errors };
  }

  async exportCsv(
    organizationId: string,
    query: { projectId?: string; sourceLanguage?: string; targetLanguage?: string },
  ): Promise<string> {
    const entries = await this.prisma.glossaryEntry.findMany({
      where: {
        organizationId,
        ...(query.projectId ? { projectId: query.projectId } : {}),
        ...(query.sourceLanguage
          ? { sourceLanguage: query.sourceLanguage.trim().toLowerCase() }
          : {}),
        ...(query.targetLanguage
          ? { targetLanguage: query.targetLanguage.trim().toLowerCase() }
          : {}),
      },
      orderBy: [{ sourceTerm: 'asc' }],
    });

    const header =
      'sourceTerm,preferredTerm,sourceLanguage,targetLanguage,doNotTranslate,caseSensitive,category,context,description';
    const body = entries.map((e) =>
      [
        escapeCsvCell(e.sourceTerm),
        escapeCsvCell(e.preferredTerm),
        escapeCsvCell(e.sourceLanguage),
        escapeCsvCell(e.targetLanguage),
        escapeCsvCell(e.doNotTranslate),
        escapeCsvCell(e.caseSensitive),
        escapeCsvCell(e.category),
        escapeCsvCell(e.context),
        escapeCsvCell(e.description),
      ].join(','),
    );

    return [header, ...body].join('\n');
  }

  /**
   * Resolves effective active glossary entries for a translation job.
   * Project-level entries override organization-level defaults cleanly.
   */
  async resolveEffectiveEntries(
    organizationId: string,
    projectId: string,
    sourceLanguage: string,
    targetLanguage: string,
  ): Promise<{
    glossaryMap: Record<string, string>;
    glossaryEntries: Array<{
      sourceTerm: string;
      preferredTerm: string;
      doNotTranslate: boolean;
      caseSensitive: boolean;
      context?: string;
    }>;
  }> {
    const rows = await this.prisma.glossaryEntry.findMany({
      where: {
        organizationId,
        sourceLanguage: sourceLanguage.trim().toLowerCase(),
        targetLanguage: targetLanguage.trim().toLowerCase(),
        isActive: true,
        OR: [{ projectId: null }, { projectId }],
      },
      orderBy: [{ projectId: 'asc' }, { updatedAt: 'desc' }],
    });

    // Org rows (projectId === null) first, then project overrides replace matching terms
    const merged = new Map<
      string,
      {
        sourceTerm: string;
        preferredTerm: string;
        doNotTranslate: boolean;
        caseSensitive: boolean;
        context?: string;
      }
    >();

    for (const row of rows) {
      if (row.projectId !== null) continue;
      merged.set(row.sourceTerm.toLowerCase(), {
        sourceTerm: row.sourceTerm,
        preferredTerm: row.preferredTerm,
        doNotTranslate: row.doNotTranslate,
        caseSensitive: row.caseSensitive,
        context: row.context ?? undefined,
      });
    }

    for (const row of rows) {
      if (row.projectId === null) continue;
      merged.set(row.sourceTerm.toLowerCase(), {
        sourceTerm: row.sourceTerm,
        preferredTerm: row.preferredTerm,
        doNotTranslate: row.doNotTranslate,
        caseSensitive: row.caseSensitive,
        context: row.context ?? undefined,
      });
    }

    const glossaryMap: Record<string, string> = {};
    const glossaryEntries = Array.from(merged.values());
    for (const entry of glossaryEntries) {
      glossaryMap[entry.sourceTerm] = entry.doNotTranslate
        ? entry.sourceTerm
        : entry.preferredTerm;
    }

    return { glossaryMap, glossaryEntries };
  }
}
