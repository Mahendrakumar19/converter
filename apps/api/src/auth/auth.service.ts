import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './auth.types';
import {
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth.dto';
import { JwtPayload } from './jwt.strategy';
import { provisionOrganizationRolesTx } from './rbac.constants';

function hashOpaqueToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
  ) {}

  async register(
    dto: RegisterDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existing) {
      throw new ConflictException({
        errorCode: 'EMAIL_ALREADY_EXISTS',
        message: 'An account with this email already exists.',
      });
    }

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const slugBase = dto.organizationName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
    const slug = `${slugBase || 'org'}-${randomUUID().slice(0, 6)}`;

    const refreshDays = this.configService.get<number>('jwt.refreshTtlDays', 7);
    const tokenTtlMins = this.configService.get<number>(
      'security.authTokenTtlMinutes',
      30,
    );
    const rawRefreshToken = randomBytes(48).toString('hex');
    const rawVerifyToken = randomBytes(32).toString('hex');

    const result = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: dto.organizationName.trim(),
          slug,
        },
      });

      const user = await tx.user.create({
        data: {
          email: normalizedEmail,
          fullName: dto.fullName.trim(),
          passwordHash,
          lastActiveOrgId: organization.id,
          lastLoginAt: new Date(),
        },
      });

      const { rolesByName, allPermissionCodes } =
        await provisionOrganizationRolesTx(tx, organization.id);
      const ownerRoleId = rolesByName.get('ORGANIZATION_OWNER')!;

      await tx.organizationMember.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          roleId: ownerRoleId,
        },
      });

      const session = await tx.userSession.create({
        data: {
          userId: user.id,
          activeOrgId: organization.id,
          refreshTokenHash: hashOpaqueToken(rawRefreshToken),
          userAgent: meta?.userAgent?.slice(0, 250),
          ipAddress: meta?.ipAddress,
          expiresAt: new Date(Date.now() + refreshDays * 86400 * 1000),
        },
      });

      await tx.authToken.create({
        data: {
          userId: user.id,
          tokenType: 'EMAIL_VERIFY',
          tokenHash: hashOpaqueToken(rawVerifyToken),
          expiresAt: new Date(Date.now() + tokenTtlMins * 60 * 1000),
        },
      });

      return { organization, user, session, allPermissionCodes };
    });

    await this.auditService.record({
      organizationId: result.organization.id,
      userId: result.user.id,
      action: 'AUTH_REGISTER',
      resourceType: 'organization',
      resourceId: result.organization.id,
      ipAddress: meta?.ipAddress,
    });

    const authUser: AuthenticatedUser = {
      userId: result.user.id,
      email: result.user.email,
      fullName: result.user.fullName,
      organizationId: result.organization.id,
      organizationName: result.organization.name,
      roleName: 'ORGANIZATION_OWNER',
      permissions: result.allPermissionCodes,
      sessionId: result.session.id,
      isSuperAdmin: false,
      emailVerified: false,
    };

    const memberships = [
      {
        organizationId: result.organization.id,
        organizationName: result.organization.name,
        slug: result.organization.slug,
        roleName: 'ORGANIZATION_OWNER',
      },
    ];

    const exposeDevTokens = this.configService.get<boolean>(
      'security.exposeDevTokens',
      false,
    );

    return {
      ...this.buildAuthResponse(authUser, rawRefreshToken, memberships),
      ...(exposeDevTokens ? { emailVerificationToken: rawVerifyToken } : {}),
    };
  }

  async login(
    dto: LoginDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        memberships: {
          include: {
            organization: true,
            role: {
              include: {
                permissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException({
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'USER_INACTIVE',
        message: 'User account is suspended or inactive.',
      });
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException(
        {
          errorCode: 'ACCOUNT_LOCKED',
          message: `Account is temporarily locked until ${user.lockedUntil.toISOString()} due to repeated failed login attempts.`,
        },
        423,
      );
    }

    const passwordValid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!passwordValid) {
      const threshold = this.configService.get<number>(
        'security.lockoutThreshold',
        5,
      );
      const lockoutMins = this.configService.get<number>(
        'security.lockoutMinutes',
        15,
      );
      const nextAttempts = user.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= threshold;
      const lockedUntil = shouldLock
        ? new Date(Date.now() + lockoutMins * 60 * 1000)
        : null;

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          ...(lockedUntil ? { lockedUntil } : {}),
        },
      });

      if (user.memberships[0]) {
        await this.auditService.record({
          organizationId: user.memberships[0].organizationId,
          userId: user.id,
          action: shouldLock ? 'AUTH_ACCOUNT_LOCKED' : 'AUTH_LOGIN_FAILED',
          resourceType: 'user',
          resourceId: user.id,
          ipAddress: meta?.ipAddress,
          metadata: { attempts: nextAttempts },
        });
      }

      if (shouldLock) {
        throw new HttpException(
          {
            errorCode: 'ACCOUNT_LOCKED',
            message: `Too many failed login attempts. Account locked for ${lockoutMins} minutes.`,
          },
          423,
        );
      }

      throw new UnauthorizedException({
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.memberships.length === 0) {
      throw new UnauthorizedException({
        errorCode: 'NO_ORGANIZATION_MEMBERSHIP',
        message: 'User is not a member of any organization.',
      });
    }

    const activeMembership = dto.organizationId
      ? user.memberships.find((m) => m.organizationId === dto.organizationId)
      : user.memberships.find((m) => m.organizationId === user.lastActiveOrgId) ??
        user.memberships[0];

    if (!activeMembership || activeMembership.organization.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'ORGANIZATION_MEMBERSHIP_NOT_ACTIVE',
        message: 'Requested organization membership is unavailable or inactive.',
      });
    }

    const refreshDays = this.configService.get<number>('jwt.refreshTtlDays', 7);
    const rawRefreshToken = randomBytes(48).toString('hex');

    const [, session] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
          lastActiveOrgId: activeMembership.organization.id,
        },
      }),
      this.prisma.userSession.create({
        data: {
          userId: user.id,
          activeOrgId: activeMembership.organization.id,
          refreshTokenHash: hashOpaqueToken(rawRefreshToken),
          userAgent: meta?.userAgent?.slice(0, 250),
          ipAddress: meta?.ipAddress,
          expiresAt: new Date(Date.now() + refreshDays * 86400 * 1000),
        },
      }),
    ]);

    const permissions = activeMembership.role.permissions.map(
      (rp) => rp.permission.code,
    );

    const authUser: AuthenticatedUser = {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      organizationId: activeMembership.organization.id,
      organizationName: activeMembership.organization.name,
      roleName: activeMembership.role.name,
      permissions,
      sessionId: session.id,
      isSuperAdmin: user.isSuperAdmin,
      emailVerified: Boolean(user.emailVerifiedAt),
    };

    await this.auditService.record({
      organizationId: activeMembership.organization.id,
      userId: user.id,
      action: 'AUTH_LOGIN',
      resourceType: 'session',
      resourceId: session.id,
      ipAddress: meta?.ipAddress,
    });

    const memberships = user.memberships.map((m) => ({
      organizationId: m.organization.id,
      organizationName: m.organization.name,
      slug: m.organization.slug,
      roleName: m.role.name,
    }));

    return this.buildAuthResponse(authUser, rawRefreshToken, memberships);
  }

  async refresh(
    dto: RefreshTokenDto,
    meta?: { ipAddress?: string; userAgent?: string },
  ) {
    const tokenHash = hashOpaqueToken(dto.refreshToken.trim());
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: {
        user: {
          include: {
            memberships: {
              include: {
                organization: true,
                role: {
                  include: {
                    permissions: { include: { permission: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session) {
      throw new UnauthorizedException({
        errorCode: 'INVALID_REFRESH_TOKEN',
        message: 'Invalid refresh token.',
      });
    }

    if (session.revokedAt !== null) {
      // Refresh token reuse detection: revoke all sessions for this user immediately
      await this.prisma.userSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditService.record({
        organizationId: session.activeOrgId,
        userId: session.userId,
        action: 'AUTH_REFRESH_REUSE_DETECTED',
        resourceType: 'session',
        resourceId: session.id,
        ipAddress: meta?.ipAddress,
      });
      throw new UnauthorizedException({
        errorCode: 'REFRESH_TOKEN_REUSED',
        message: 'Refresh token reuse detected. All active sessions have been revoked.',
      });
    }

    if (session.expiresAt <= new Date()) {
      throw new UnauthorizedException({
        errorCode: 'REFRESH_TOKEN_EXPIRED',
        message: 'Refresh token has expired. Please sign in again.',
      });
    }

    if (session.user.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'USER_INACTIVE',
        message: 'User account is inactive.',
      });
    }

    const activeMembership = session.user.memberships.find(
      (m) => m.organizationId === session.activeOrgId,
    );

    if (!activeMembership || activeMembership.organization.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        errorCode: 'MEMBERSHIP_NOT_ACTIVE',
        message: 'Organization membership is no longer active.',
      });
    }

    const refreshDays = this.configService.get<number>('jwt.refreshTtlDays', 7);
    const newRawRefreshToken = randomBytes(48).toString('hex');

    const newSession = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.userSession.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count === 0) {
        throw new UnauthorizedException({
          errorCode: 'REFRESH_TOKEN_REUSED',
          message: 'Refresh token was already consumed.',
        });
      }

      return tx.userSession.create({
        data: {
          userId: session.userId,
          activeOrgId: activeMembership.organization.id,
          refreshTokenHash: hashOpaqueToken(newRawRefreshToken),
          userAgent: meta?.userAgent?.slice(0, 250) ?? session.userAgent,
          ipAddress: meta?.ipAddress ?? session.ipAddress,
          expiresAt: new Date(Date.now() + refreshDays * 86400 * 1000),
        },
      });
    });

    const permissions = activeMembership.role.permissions.map(
      (rp) => rp.permission.code,
    );

    const authUser: AuthenticatedUser = {
      userId: session.user.id,
      email: session.user.email,
      fullName: session.user.fullName,
      organizationId: activeMembership.organization.id,
      organizationName: activeMembership.organization.name,
      roleName: activeMembership.role.name,
      permissions,
      sessionId: newSession.id,
      isSuperAdmin: session.user.isSuperAdmin,
      emailVerified: Boolean(session.user.emailVerifiedAt),
    };

    const memberships = session.user.memberships.map((m) => ({
      organizationId: m.organization.id,
      organizationName: m.organization.name,
      slug: m.organization.slug,
      roleName: m.role.name,
    }));

    return this.buildAuthResponse(authUser, newRawRefreshToken, memberships);
  }

  async logout(
    user: AuthenticatedUser,
    dto: LogoutDto,
    ipAddress?: string,
  ) {
    const now = new Date();
    if (dto.allSessions) {
      await this.prisma.userSession.updateMany({
        where: { userId: user.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    } else if (dto.refreshToken) {
      await this.prisma.userSession.updateMany({
        where: {
          userId: user.userId,
          refreshTokenHash: hashOpaqueToken(dto.refreshToken.trim()),
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    } else if (user.sessionId) {
      await this.prisma.userSession.updateMany({
        where: { id: user.sessionId, userId: user.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    }

    await this.auditService.record({
      organizationId: user.organizationId,
      userId: user.userId,
      action: dto.allSessions ? 'AUTH_LOGOUT_ALL' : 'AUTH_LOGOUT',
      resourceType: 'session',
      resourceId: user.sessionId,
      ipAddress,
    });

    return { loggedOut: true };
  }

  async switchOrganization(
    user: AuthenticatedUser,
    targetOrganizationId: string,
    ipAddress?: string,
  ) {
    const membership = await this.prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: targetOrganizationId,
          userId: user.userId,
        },
      },
      include: {
        organization: true,
        user: {
          include: {
            memberships: {
              include: {
                organization: true,
                role: true,
              },
            },
          },
        },
        role: {
          include: {
            permissions: { include: { permission: true } },
          },
        },
      },
    });

    if (!membership || membership.organization.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'ORGANIZATION_ACCESS_DENIED',
        message: 'You are not a member of the requested organization.',
      });
    }

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.userId },
        data: { lastActiveOrgId: targetOrganizationId },
      }),
      ...(user.sessionId
        ? [
            this.prisma.userSession.update({
              where: { id: user.sessionId },
              data: { activeOrgId: targetOrganizationId },
            }),
          ]
        : []),
    ]);

    const permissions = membership.role.permissions.map(
      (rp) => rp.permission.code,
    );

    const updatedUser: AuthenticatedUser = {
      userId: membership.user.id,
      email: membership.user.email,
      fullName: membership.user.fullName,
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      roleName: membership.role.name,
      permissions,
      sessionId: user.sessionId,
      isSuperAdmin: membership.user.isSuperAdmin,
      emailVerified: Boolean(membership.user.emailVerifiedAt),
    };

    await this.auditService.record({
      organizationId: targetOrganizationId,
      userId: user.userId,
      action: 'AUTH_ORG_SWITCHED',
      resourceType: 'organization',
      resourceId: targetOrganizationId,
      ipAddress,
      metadata: { fromOrganizationId: user.organizationId },
    });

    const memberships = membership.user.memberships.map((m) => ({
      organizationId: m.organization.id,
      organizationName: m.organization.name,
      slug: m.organization.slug,
      roleName: m.role.name,
    }));

    return {
      accessToken: this.signAccessToken(updatedUser),
      tokenType: 'Bearer',
      user: updatedUser,
      memberships,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto, ipAddress?: string) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { memberships: { take: 1 } },
    });

    const exposeDevTokens = this.configService.get<boolean>(
      'security.exposeDevTokens',
      false,
    );

    if (!user) {
      return {
        accepted: true,
        message:
          'If an account exists for that email address, a password reset instruction has been generated.',
      };
    }

    const ttlMins = this.configService.get<number>(
      'security.authTokenTtlMinutes',
      30,
    );
    const rawToken = randomBytes(32).toString('hex');

    await this.prisma.authToken.create({
      data: {
        userId: user.id,
        tokenType: 'PASSWORD_RESET',
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt: new Date(Date.now() + ttlMins * 60 * 1000),
      },
    });

    if (user.memberships[0]) {
      await this.auditService.record({
        organizationId: user.memberships[0].organizationId,
        userId: user.id,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        resourceType: 'user',
        resourceId: user.id,
        ipAddress,
      });
    }

    return {
      accepted: true,
      message:
        'If an account exists for that email address, a password reset instruction has been generated.',
      ...(exposeDevTokens ? { resetToken: rawToken } : {}),
    };
  }

  async resetPassword(dto: ResetPasswordDto, ipAddress?: string) {
    const tokenHash = hashOpaqueToken(dto.token.trim());
    const authToken = await this.prisma.authToken.findUnique({
      where: { tokenHash },
      include: {
        user: { include: { memberships: { take: 1 } } },
      },
    });

    if (
      !authToken ||
      authToken.tokenType !== 'PASSWORD_RESET' ||
      authToken.usedAt !== null ||
      authToken.expiresAt <= new Date()
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_OR_EXPIRED_RESET_TOKEN',
        message: 'Password reset token is invalid or has expired.',
      });
    }

    const newHash = await bcrypt.hash(dto.newPassword, 10);
    const now = new Date();

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: authToken.userId },
        data: {
          passwordHash: newHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.authToken.update({
        where: { id: authToken.id },
        data: { usedAt: now },
      }),
      this.prisma.userSession.updateMany({
        where: { userId: authToken.userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);

    if (authToken.user.memberships[0]) {
      await this.auditService.record({
        organizationId: authToken.user.memberships[0].organizationId,
        userId: authToken.userId,
        action: 'AUTH_PASSWORD_RESET_COMPLETED',
        resourceType: 'user',
        resourceId: authToken.userId,
        ipAddress,
      });
    }

    return { passwordReset: true };
  }

  async requestEmailVerification(user: AuthenticatedUser) {
    const ttlMins = this.configService.get<number>(
      'security.authTokenTtlMinutes',
      30,
    );
    const rawToken = randomBytes(32).toString('hex');
    await this.prisma.authToken.create({
      data: {
        userId: user.userId,
        tokenType: 'EMAIL_VERIFY',
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt: new Date(Date.now() + ttlMins * 60 * 1000),
      },
    });

    const exposeDevTokens = this.configService.get<boolean>(
      'security.exposeDevTokens',
      false,
    );

    return {
      requested: true,
      ...(exposeDevTokens ? { verificationToken: rawToken } : {}),
    };
  }

  async verifyEmail(dto: VerifyEmailDto, ipAddress?: string) {
    const tokenHash = hashOpaqueToken(dto.token.trim());
    const authToken = await this.prisma.authToken.findUnique({
      where: { tokenHash },
      include: { user: { include: { memberships: { take: 1 } } } },
    });

    if (
      !authToken ||
      authToken.tokenType !== 'EMAIL_VERIFY' ||
      authToken.usedAt !== null ||
      authToken.expiresAt <= new Date()
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_OR_EXPIRED_VERIFICATION_TOKEN',
        message: 'Email verification token is invalid or has expired.',
      });
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: authToken.userId },
        data: { emailVerifiedAt: now },
      }),
      this.prisma.authToken.update({
        where: { id: authToken.id },
        data: { usedAt: now },
      }),
    ]);

    if (authToken.user.memberships[0]) {
      await this.auditService.record({
        organizationId: authToken.user.memberships[0].organizationId,
        userId: authToken.userId,
        action: 'AUTH_EMAIL_VERIFIED',
        resourceType: 'user',
        resourceId: authToken.userId,
        ipAddress,
      });
    }

    return { verified: true };
  }

  async getMeWithMemberships(user: AuthenticatedUser) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId: user.userId },
      include: {
        organization: true,
        role: true,
      },
      orderBy: { joinedAt: 'asc' },
    });

    return {
      user,
      memberships: memberships.map((m) => ({
        organizationId: m.organization.id,
        organizationName: m.organization.name,
        slug: m.organization.slug,
        roleName: m.role.name,
      })),
    };
  }

  private signAccessToken(user: AuthenticatedUser): string {
    const payload: JwtPayload = {
      sub: user.userId,
      sid: user.sessionId,
      email: user.email,
      fullName: user.fullName,
      organizationId: user.organizationId,
      organizationName: user.organizationName,
      roleName: user.roleName,
      permissions: user.permissions,
      isSuperAdmin: user.isSuperAdmin,
    };
    return this.jwtService.sign(payload);
  }

  private buildAuthResponse(
    user: AuthenticatedUser,
    refreshToken: string,
    memberships: Array<{
      organizationId: string;
      organizationName: string;
      slug: string;
      roleName: string;
    }>,
  ) {
    return {
      accessToken: this.signAccessToken(user),
      refreshToken,
      tokenType: 'Bearer',
      sessionId: user.sessionId,
      user,
      memberships,
    };
  }
}
