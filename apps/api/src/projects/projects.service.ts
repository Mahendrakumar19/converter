import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AddProjectMemberDto, CreateProjectDto } from './dto/project.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    organizationId: string,
    userId: string,
    dto: CreateProjectDto,
    ipAddress?: string,
  ) {
    const project = await this.prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          organizationId,
          createdBy: userId,
          name: dto.name.trim(),
          description: dto.description?.trim(),
          defaultSourceLanguage: dto.defaultSourceLanguage?.trim() || 'en',
        },
      });
      await tx.projectMember.create({
        data: {
          organizationId,
          projectId: created.id,
          userId,
          role: 'PROJECT_MANAGER',
        },
      });
      return created;
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'PROJECT_CREATED',
      resourceType: 'project',
      resourceId: project.id,
      ipAddress,
      metadata: { name: project.name },
    });

    return project;
  }

  async findAll(organizationId: string, page = 1, limit = 20) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await this.prisma.$transaction([
      this.prisma.project.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
        include: {
          _count: {
            select: { mediaAssets: true, members: true },
          },
        },
      }),
      this.prisma.project.count({ where: { organizationId } }),
    ]);

    return {
      data: items.map((item) => ({
        id: item.id,
        organizationId: item.organizationId,
        name: item.name,
        description: item.description,
        defaultSourceLanguage: item.defaultSourceLanguage,
        status: item.status,
        videoCount: item._count.mediaAssets,
        memberCount: item._count.members,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })),
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    };
  }

  async findOneOrThrow(organizationId: string, projectId: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, organizationId },
    });
    if (!project) {
      throw new NotFoundException({
        errorCode: 'PROJECT_NOT_FOUND',
        message: 'Project not found in your organization.',
      });
    }
    return project;
  }

  async listMembers(organizationId: string, projectId: string) {
    await this.findOneOrThrow(organizationId, projectId);
    const members = await this.prisma.projectMember.findMany({
      where: { organizationId, projectId },
      include: {
        user: { select: { id: true, email: true, fullName: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return { data: members };
  }

  async addOrUpdateMember(
    organizationId: string,
    actorUserId: string,
    projectId: string,
    dto: AddProjectMemberDto,
    ipAddress?: string,
  ) {
    await this.findOneOrThrow(organizationId, projectId);

    const orgMembership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: dto.userId },
      },
    });

    if (!orgMembership) {
      throw new NotFoundException({
        errorCode: 'ORG_MEMBER_NOT_FOUND',
        message: 'User must belong to this organization before being assigned to a project.',
      });
    }

    const member = await this.prisma.projectMember.upsert({
      where: { projectId_userId: { projectId, userId: dto.userId } },
      update: { role: dto.role },
      create: {
        organizationId,
        projectId,
        userId: dto.userId,
        role: dto.role,
      },
      include: {
        user: { select: { id: true, email: true, fullName: true } },
      },
    });

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'PROJECT_MEMBER_ASSIGNED',
      resourceType: 'project',
      resourceId: projectId,
      ipAddress,
      metadata: { targetUserId: dto.userId, role: dto.role },
    });

    return member;
  }

  async removeMember(
    organizationId: string,
    actorUserId: string,
    projectId: string,
    targetUserId: string,
    ipAddress?: string,
  ) {
    await this.findOneOrThrow(organizationId, projectId);

    const existing = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });

    if (!existing || existing.organizationId !== organizationId) {
      throw new NotFoundException({
        errorCode: 'PROJECT_MEMBER_NOT_FOUND',
        message: 'Project member not found.',
      });
    }

    await this.prisma.projectMember.delete({ where: { id: existing.id } });

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'PROJECT_MEMBER_REMOVED',
      resourceType: 'project',
      resourceId: projectId,
      ipAddress,
      metadata: { targetUserId },
    });

    return { removed: true };
  }
}
