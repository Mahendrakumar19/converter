import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { REVIEWED_DUB_FILES, reviewedDubPrefix } from '../videos/reviewed-dubbing.files';
import {
  AcceptInvitationDto,
  CreateRoleDto,
  InviteMemberDto,
  UpdateOrganizationDto,
  UpdateRolePermissionsDto,
} from './dto/organizations.dto';

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

const PROTECTED_OWNER_ROLE_NAMES = new Set(['ORGANIZATION_OWNER', 'Organization Admin']);

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly storageService: StorageService,
    private readonly configService: ConfigService,
  ) {}

  async getCurrent(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        _count: {
          select: {
            members: true,
            projects: true,
            mediaAssets: true,
            glossaryEntries: true,
          },
        },
      },
    });

    if (!org) {
      throw new NotFoundException({
        errorCode: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }

    const ssoRaw =
      org.ssoConfig && typeof org.ssoConfig === 'object' && !Array.isArray(org.ssoConfig)
        ? (org.ssoConfig as Record<string, unknown>)
        : {};

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      planTier: org.planTier,
      status: org.status,
      retentionDays: org.retentionDays,
      settings: org.settings,
      ssoSummary: {
        enabled: Boolean(ssoRaw.enabled),
        provider: (ssoRaw.provider as string) ?? 'NONE',
        domain: (ssoRaw.domain as string) ?? null,
        scimEnabled: Boolean(ssoRaw.scimEnabled),
      },
      counts: org._count,
      createdAt: org.createdAt,
      updatedAt: org.updatedAt,
    };
  }

  async updateCurrent(
    organizationId: string,
    userId: string,
    dto: UpdateOrganizationDto,
    ipAddress?: string,
  ) {
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.settings !== undefined
          ? { settings: dto.settings as Prisma.InputJsonValue }
          : {}),
      },
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'ORG_PROFILE_UPDATED',
      resourceType: 'organization',
      resourceId: organizationId,
      ipAddress,
    });

    return updated;
  }

  async getRetentionPolicy(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, retentionDays: true, updatedAt: true },
    });

    const cutoff = new Date(Date.now() - org.retentionDays * 86400 * 1000);
    const eligibleExpiredMediaCount = await this.prisma.mediaAsset.count({
      where: {
        organizationId,
        createdAt: { lt: cutoff },
        workflows: {
          none: {
            status: {
              in: [
                'PENDING',
                'QUEUED',
                'VALIDATING',
                'EXTRACTING_AUDIO',
                'DOWNLOADING_AUDIO',
                'DETECTING_LANGUAGE',
                'TRANSCRIBING',
                'SAVING_TRANSCRIPT',
                'LOADING_TRANSCRIPT',
                'PREPARING_CONTEXT',
                'TRANSLATING',
                'VALIDATING_TRANSLATION',
                'SAVING_TRANSLATION',
              ],
            },
          },
        },
      },
    });

    return {
      organizationId,
      retentionDays: org.retentionDays,
      cutoffTimestamp: cutoff.toISOString(),
      eligibleExpiredMediaCount,
      updatedAt: org.updatedAt,
    };
  }

  async updateRetentionPolicy(
    organizationId: string,
    userId: string,
    retentionDays: number,
    ipAddress?: string,
  ) {
    const updated = await this.prisma.organization.update({
      where: { id: organizationId },
      data: { retentionDays },
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'ORG_RETENTION_UPDATED',
      resourceType: 'organization',
      resourceId: organizationId,
      ipAddress,
      metadata: { retentionDays },
    });

    return this.getRetentionPolicy(updated.id);
  }

  async purgeExpiredMedia(
    organizationId: string,
    userId: string,
    ipAddress?: string,
  ) {
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { retentionDays: true },
    });

    const cutoff = new Date(Date.now() - org.retentionDays * 86400 * 1000);
    const candidates = await this.prisma.mediaAsset.findMany({
      where: {
        organizationId,
        createdAt: { lt: cutoff },
        reviewedDubs: { none: { status: { in: ['QUEUED', 'RENDERING'] } } },
        workflows: {
          none: {
            status: {
              in: [
                'PENDING',
                'QUEUED',
                'VALIDATING',
                'EXTRACTING_AUDIO',
                'DOWNLOADING_AUDIO',
                'DETECTING_LANGUAGE',
                'TRANSCRIBING',
                'SAVING_TRANSCRIPT',
                'LOADING_TRANSCRIPT',
                'PREPARING_CONTEXT',
                'TRANSLATING',
                'VALIDATING_TRANSLATION',
                'SAVING_TRANSLATION',
              ],
            },
          },
        },
      },
      include: { reviewedDubs: { select: { id: true } } },
      take: 50,
    });

    let deletedCount = 0;
    for (const asset of candidates) {
      for (const version of asset.reviewedDubs) {
        const prefix = reviewedDubPrefix(organizationId, asset.id, version.id);
        for (const file of Object.values(REVIEWED_DUB_FILES)) {
          await this.storageService.deleteObject(`${prefix}/${file}`);
        }
      }
      if (asset.originalStorageKey) {
        await this.storageService.deleteObject(asset.originalStorageKey).catch(() => undefined);
      }
      if (asset.extractedAudioStorageKey) {
        await this.storageService
          .deleteObject(asset.extractedAudioStorageKey)
          .catch(() => undefined);
      }
      await this.prisma.mediaAsset.delete({ where: { id: asset.id } });
      deletedCount += 1;
    }

    await this.auditService.record({
      organizationId,
      userId,
      action: 'ORG_RETENTION_PURGE_EXECUTED',
      resourceType: 'organization',
      resourceId: organizationId,
      ipAddress,
      metadata: {
        retentionDays: org.retentionDays,
        cutoffTimestamp: cutoff.toISOString(),
        deletedMediaCount: deletedCount,
      },
    });

    return {
      purgedMediaCount: deletedCount,
      cutoffTimestamp: cutoff.toISOString(),
    };
  }

  async listMembers(organizationId: string) {
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            status: true,
            isSuperAdmin: true,
            emailVerifiedAt: true,
            lastLoginAt: true,
            lockedUntil: true,
            createdAt: true,
          },
        },
        role: {
          select: {
            id: true,
            name: true,
            description: true,
            isSystem: true,
          },
        },
      },
      orderBy: { joinedAt: 'asc' },
    });

    return {
      data: members,
      meta: { total: members.length },
    };
  }

  async updateMemberRole(
    organizationId: string,
    actorUserId: string,
    memberId: string,
    roleId: string,
    ipAddress?: string,
  ) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId },
      include: { role: true },
    });

    if (!member) {
      throw new NotFoundException({
        errorCode: 'MEMBER_NOT_FOUND',
        message: 'Organization member not found.',
      });
    }

    const targetRole = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId },
    });

    if (!targetRole) {
      throw new NotFoundException({
        errorCode: 'ROLE_NOT_FOUND',
        message: 'Target role does not belong to this organization.',
      });
    }

    if (
      PROTECTED_OWNER_ROLE_NAMES.has(member.role.name) &&
      !PROTECTED_OWNER_ROLE_NAMES.has(targetRole.name)
    ) {
      const ownerCount = await this.prisma.organizationMember.count({
        where: {
          organizationId,
          role: { name: { in: Array.from(PROTECTED_OWNER_ROLE_NAMES) } },
        },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException({
          errorCode: 'LAST_OWNER_CANNOT_BE_DEMOTED',
          message: 'Cannot demote the last organization owner/admin.',
        });
      }
    }

    const updated = await this.prisma.organizationMember.update({
      where: { id: member.id },
      data: { roleId: targetRole.id },
      include: {
        user: { select: { id: true, email: true, fullName: true } },
        role: true,
      },
    });

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'ORG_MEMBER_ROLE_UPDATED',
      resourceType: 'organization_member',
      resourceId: member.id,
      ipAddress,
      metadata: {
        targetUserId: member.userId,
        previousRole: member.role.name,
        newRole: targetRole.name,
      },
    });

    return updated;
  }

  async removeMember(
    organizationId: string,
    actorUserId: string,
    memberId: string,
    ipAddress?: string,
  ) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId },
      include: { role: true },
    });

    if (!member) {
      throw new NotFoundException({
        errorCode: 'MEMBER_NOT_FOUND',
        message: 'Organization member not found.',
      });
    }

    if (member.userId === actorUserId) {
      throw new BadRequestException({
        errorCode: 'CANNOT_REMOVE_SELF',
        message: 'You cannot remove your own active membership.',
      });
    }

    if (PROTECTED_OWNER_ROLE_NAMES.has(member.role.name)) {
      const ownerCount = await this.prisma.organizationMember.count({
        where: {
          organizationId,
          role: { name: { in: Array.from(PROTECTED_OWNER_ROLE_NAMES) } },
        },
      });
      if (ownerCount <= 1) {
        throw new BadRequestException({
          errorCode: 'CANNOT_REMOVE_LAST_OWNER',
          message: 'Cannot remove the last organization owner/admin.',
        });
      }
    }

    await this.prisma.$transaction([
      this.prisma.organizationMember.delete({ where: { id: member.id } }),
      this.prisma.projectMember.deleteMany({
        where: { organizationId, userId: member.userId },
      }),
      this.prisma.userSession.updateMany({
        where: { userId: member.userId, activeOrgId: organizationId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'ORG_MEMBER_REMOVED',
      resourceType: 'organization_member',
      resourceId: member.id,
      ipAddress,
      metadata: { removedUserId: member.userId },
    });

    return { removed: true, memberId: member.id };
  }

  async listRolesAndPermissions(organizationId: string) {
    const [roles, permissions] = await Promise.all([
      this.prisma.role.findMany({
        where: { organizationId },
        include: {
          permissions: { include: { permission: true } },
          _count: { select: { members: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.permission.findMany({
        orderBy: [{ resource: 'asc' }, { action: 'asc' }],
      }),
    ]);

    return {
      roles: roles.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        isSystem: r.isSystem,
        memberCount: r._count.members,
        permissionCodes: r.permissions.map((rp) => rp.permission.code),
      })),
      availablePermissions: permissions,
    };
  }

  async createCustomRole(
    organizationId: string,
    actorUserId: string,
    dto: CreateRoleDto,
    ipAddress?: string,
  ) {
    const cleanName = dto.name.trim();
    const existing = await this.prisma.role.findFirst({
      where: { organizationId, name: { equals: cleanName, mode: 'insensitive' } },
    });
    if (existing) {
      throw new ConflictException({
        errorCode: 'ROLE_ALREADY_EXISTS',
        message: `Role '${cleanName}' already exists in this organization.`,
      });
    }

    const validPerms = await this.prisma.permission.findMany({
      where: { code: { in: dto.permissionCodes } },
    });
    if (validPerms.length === 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_PERMISSION_CODES',
        message: 'At least one valid permission code must be provided.',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          organizationId,
          name: cleanName,
          description: dto.description?.trim() || null,
          isSystem: false,
        },
      });
      await tx.rolePermission.createMany({
        data: validPerms.map((p) => ({ roleId: role.id, permissionId: p.id })),
      });
      return role;
    });

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'ORG_ROLE_CREATED',
      resourceType: 'role',
      resourceId: created.id,
      ipAddress,
      metadata: { name: created.name, permissions: validPerms.map((p) => p.code) },
    });

    return {
      ...created,
      permissionCodes: validPerms.map((p) => p.code),
    };
  }

  async updateRolePermissions(
    organizationId: string,
    actorUserId: string,
    roleId: string,
    dto: UpdateRolePermissionsDto,
    ipAddress?: string,
  ) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId },
    });

    if (!role) {
      throw new NotFoundException({
        errorCode: 'ROLE_NOT_FOUND',
        message: 'Role not found in your organization.',
      });
    }

    if (
      PROTECTED_OWNER_ROLE_NAMES.has(role.name) &&
      (!dto.permissionCodes.includes('org:roles:manage') ||
        !dto.permissionCodes.includes('org:manage'))
    ) {
      throw new BadRequestException({
        errorCode: 'OWNER_ROLE_PROTECTION',
        message: 'Owner/Admin role must retain org:manage and org:roles:manage permissions.',
      });
    }

    const validPerms = await this.prisma.permission.findMany({
      where: { code: { in: dto.permissionCodes } },
    });

    if (validPerms.length === 0) {
      throw new BadRequestException({
        errorCode: 'INVALID_PERMISSION_CODES',
        message: 'No valid permission codes supplied.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      this.prisma.rolePermission.createMany({
        data: validPerms.map((p) => ({ roleId: role.id, permissionId: p.id })),
      }),
    ]);

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'ORG_ROLE_PERMISSIONS_UPDATED',
      resourceType: 'role',
      resourceId: role.id,
      ipAddress,
      metadata: { roleName: role.name, permissionCodes: validPerms.map((p) => p.code) },
    });

    return {
      id: role.id,
      name: role.name,
      permissionCodes: validPerms.map((p) => p.code),
    };
  }

  async listInvitations(organizationId: string) {
    const invitations = await this.prisma.organizationInvitation.findMany({
      where: { organizationId },
      include: {
        role: { select: { id: true, name: true } },
        inviter: { select: { id: true, email: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    const now = new Date();
    return {
      data: invitations.map((inv) => ({
        id: inv.id,
        email: inv.email,
        role: inv.role,
        inviter: inv.inviter,
        status:
          inv.status === 'PENDING' && inv.expiresAt <= now ? 'EXPIRED' : inv.status,
        expiresAt: inv.expiresAt,
        acceptedAt: inv.acceptedAt,
        createdAt: inv.createdAt,
      })),
    };
  }

  async createInvitation(
    organizationId: string,
    actorUserId: string,
    dto: InviteMemberDto,
    ipAddress?: string,
  ) {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const role = await this.prisma.role.findFirst({
      where: { id: dto.roleId, organizationId },
    });
    if (!role) {
      throw new NotFoundException({
        errorCode: 'ROLE_NOT_FOUND',
        message: 'Role not found in your organization.',
      });
    }

    const existingMember = await this.prisma.organizationMember.findFirst({
      where: {
        organizationId,
        user: { email: normalizedEmail },
      },
    });
    if (existingMember) {
      throw new ConflictException({
        errorCode: 'USER_ALREADY_MEMBER',
        message: 'This user is already a member of the organization.',
      });
    }

    const rawToken = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 86400 * 1000);

    await this.prisma.organizationInvitation.updateMany({
      where: { organizationId, email: normalizedEmail, status: 'PENDING' },
      data: { status: 'REVOKED' },
    });

    const invitation = await this.prisma.organizationInvitation.create({
      data: {
        organizationId,
        email: normalizedEmail,
        roleId: role.id,
        invitedBy: actorUserId,
        tokenHash: hashToken(rawToken),
        status: 'PENDING',
        expiresAt,
      },
      include: {
        role: { select: { id: true, name: true } },
      },
    });

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'ORG_INVITATION_CREATED',
      resourceType: 'organization_invitation',
      resourceId: invitation.id,
      ipAddress,
      metadata: { email: normalizedEmail, roleName: role.name },
    });

    const exposeDevTokens = this.configService.get<boolean>(
      'security.exposeDevTokens',
      false,
    );

    return {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        createdAt: invitation.createdAt,
      },
      ...(exposeDevTokens ? { inviteToken: rawToken } : {}),
    };
  }

  async revokeInvitation(
    organizationId: string,
    actorUserId: string,
    invitationId: string,
    ipAddress?: string,
  ) {
    const invitation = await this.prisma.organizationInvitation.findFirst({
      where: { id: invitationId, organizationId },
    });

    if (!invitation) {
      throw new NotFoundException({
        errorCode: 'INVITATION_NOT_FOUND',
        message: 'Invitation not found in your organization.',
      });
    }

    await this.prisma.organizationInvitation.update({
      where: { id: invitation.id },
      data: { status: 'REVOKED' },
    });

    await this.auditService.record({
      organizationId,
      userId: actorUserId,
      action: 'ORG_INVITATION_REVOKED',
      resourceType: 'organization_invitation',
      resourceId: invitation.id,
      ipAddress,
    });

    return { revoked: true };
  }

  async acceptInvitation(
    dto: AcceptInvitationDto,
    authenticatedUser?: AuthenticatedUser,
    ipAddress?: string,
  ) {
    const tokenHash = hashToken(dto.token.trim());
    const invitation = await this.prisma.organizationInvitation.findUnique({
      where: { tokenHash },
      include: { organization: true, role: true },
    });

    if (!invitation || invitation.status !== 'PENDING') {
      throw new BadRequestException({
        errorCode: 'INVALID_INVITATION_TOKEN',
        message: 'Invitation token is invalid or has already been used.',
      });
    }

    if (invitation.expiresAt <= new Date()) {
      await this.prisma.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
      });
      throw new BadRequestException({
        errorCode: 'INVITATION_EXPIRED',
        message: 'This invitation has expired.',
      });
    }

    let user = await this.prisma.user.findUnique({
      where: { email: invitation.email },
    });

    if (authenticatedUser) {
      if (authenticatedUser.email.toLowerCase() !== invitation.email.toLowerCase()) {
        throw new ForbiddenException({
          errorCode: 'INVITATION_EMAIL_MISMATCH',
          message: 'Signed-in account email does not match the invited email address.',
        });
      }
      if (!user) {
        user = await this.prisma.user.findUnique({
          where: { id: authenticatedUser.userId },
        });
      }
    } else if (user) {
      if (!dto.password) {
        throw new BadRequestException({
          errorCode: 'PASSWORD_REQUIRED_TO_ACCEPT',
          message:
            'An account with this email already exists. Provide your password or sign in first to accept.',
        });
      }
      const pwValid = await bcrypt.compare(dto.password, user.passwordHash);
      if (!pwValid) {
        throw new ForbiddenException({
          errorCode: 'INVALID_CREDENTIALS',
          message: 'Incorrect password for invited user account.',
        });
      }
    } else {
      if (!dto.fullName || !dto.password) {
        throw new BadRequestException({
          errorCode: 'REGISTRATION_FIELDS_REQUIRED',
          message: 'fullName and password are required to accept an invitation as a new user.',
        });
      }
      const passwordHash = await bcrypt.hash(dto.password, 10);
      user = await this.prisma.user.create({
        data: {
          email: invitation.email,
          fullName: dto.fullName.trim(),
          passwordHash,
          emailVerifiedAt: new Date(),
          lastActiveOrgId: invitation.organizationId,
        },
      });
    }

    if (!user) {
      throw new BadRequestException({
        errorCode: 'USER_RESOLUTION_FAILED',
        message: 'Could not resolve user for invitation acceptance.',
      });
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.organizationMember.upsert({
        where: {
          organizationId_userId: {
            organizationId: invitation.organizationId,
            userId: user.id,
          },
        },
        update: { roleId: invitation.roleId },
        create: {
          organizationId: invitation.organizationId,
          userId: user.id,
          roleId: invitation.roleId,
        },
      }),
      this.prisma.organizationInvitation.update({
        where: { id: invitation.id },
        data: { status: 'ACCEPTED', acceptedAt: now },
      }),
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          emailVerifiedAt: user.emailVerifiedAt ?? now,
          lastActiveOrgId: invitation.organizationId,
        },
      }),
    ]);

    await this.auditService.record({
      organizationId: invitation.organizationId,
      userId: user.id,
      action: 'ORG_INVITATION_ACCEPTED',
      resourceType: 'organization_invitation',
      resourceId: invitation.id,
      ipAddress,
      metadata: { roleName: invitation.role.name },
    });

    return {
      accepted: true,
      organizationId: invitation.organizationId,
      organizationName: invitation.organization.name,
      roleName: invitation.role.name,
    };
  }

  async getAiKeys(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = (org?.settings && typeof org.settings === 'object' ? org.settings : {}) as Record<string, unknown>;
    const aiKeys = (settings.aiKeys && typeof settings.aiKeys === 'object' ? settings.aiKeys : {}) as Record<string, string>;
    return {
      elevenlabsConfigured: Boolean(aiKeys.elevenlabsApiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim()),
      sarvamConfigured: Boolean(aiKeys.sarvamApiKey?.trim() || process.env.SARVAM_API_KEY?.trim()),
      openaiConfigured: Boolean(aiKeys.openaiApiKey?.trim() || process.env.OPENAI_API_KEY?.trim()),
      geminiConfigured: Boolean(aiKeys.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim()),
      hfConfigured: Boolean(aiKeys.hfToken?.trim() || process.env.HF_TOKEN?.trim()),
      azureConfigured: Boolean(aiKeys.azureSpeechKey?.trim() || process.env.AZURE_SPEECH_KEY?.trim()),
      azureSpeechRegion: aiKeys.azureSpeechRegion ?? process.env.AZURE_SPEECH_REGION ?? '',
      indicf5ApiUrl: aiKeys.indicf5ApiUrl ?? process.env.INDICF5_API_URL ?? '',
      reviewedDubbingProvider: aiKeys.reviewedDubbingProvider ?? process.env.REVIEWED_DUBBING_PROVIDER ?? 'auto',
    };
  }

  async updateAiKeys(
    organizationId: string,
    dto: {
      elevenlabsApiKey?: string;
      sarvamApiKey?: string;
      openaiApiKey?: string;
      geminiApiKey?: string;
      hfToken?: string;
      azureSpeechKey?: string;
      azureSpeechRegion?: string;
      indicf5ApiUrl?: string;
      reviewedDubbingProvider?: string;
    },
  ) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = (org?.settings && typeof org.settings === 'object' ? { ...org.settings } : {}) as Record<string, unknown>;
    const current = (settings.aiKeys && typeof settings.aiKeys === 'object' ? { ...(settings.aiKeys as Record<string, string>) } : {});
    if (dto.elevenlabsApiKey?.trim()) current.elevenlabsApiKey = dto.elevenlabsApiKey.trim();
    if (dto.sarvamApiKey?.trim()) current.sarvamApiKey = dto.sarvamApiKey.trim();
    if (dto.openaiApiKey?.trim()) current.openaiApiKey = dto.openaiApiKey.trim();
    if (dto.geminiApiKey?.trim()) current.geminiApiKey = dto.geminiApiKey.trim();
    if (dto.hfToken?.trim()) current.hfToken = dto.hfToken.trim();
    if (dto.azureSpeechKey?.trim()) current.azureSpeechKey = dto.azureSpeechKey.trim();
    if (dto.azureSpeechRegion !== undefined) current.azureSpeechRegion = dto.azureSpeechRegion.trim();
    if (dto.indicf5ApiUrl !== undefined) current.indicf5ApiUrl = dto.indicf5ApiUrl.trim();
    if (dto.reviewedDubbingProvider?.trim()) current.reviewedDubbingProvider = dto.reviewedDubbingProvider.trim();
    settings.aiKeys = current;
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: settings as Prisma.InputJsonValue },
    });
    return this.getAiKeys(organizationId);
  }
}
