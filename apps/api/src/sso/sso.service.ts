import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateSsoConfigDto } from './dto/sso.dto';

@Injectable()
export class SsoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getConfig(organizationId: string) {
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { id: true, ssoConfig: true, updatedAt: true },
    });

    const raw =
      org.ssoConfig && typeof org.ssoConfig === 'object' && !Array.isArray(org.ssoConfig)
        ? (org.ssoConfig as Record<string, unknown>)
        : {};

    return {
      organizationId: org.id,
      status: 'CONFIG_READINESS_ONLY',
      runtimeLoginSupported: false,
      notice:
        'Enterprise SSO/SAML/OIDC/SCIM stores validated organization IdP configuration cleanly; live IdP assertion exchange is not enabled in this release.',
      config: {
        provider: (raw.provider as string) ?? 'NONE',
        enabled: Boolean(raw.enabled),
        domain: (raw.domain as string) ?? '',
        issuer: (raw.issuer as string) ?? '',
        audience: (raw.audience as string) ?? '',
        clientId: (raw.clientId as string) ?? '',
        metadataUrl: (raw.metadataUrl as string) ?? '',
        scimEnabled: Boolean(raw.scimEnabled),
      },
      updatedAt: org.updatedAt,
    };
  }

  async updateConfig(
    organizationId: string,
    userId: string,
    dto: UpdateSsoConfigDto,
    ipAddress?: string,
  ) {
    if (dto.enabled && dto.provider === 'NONE') {
      throw new BadRequestException({
        errorCode: 'SSO_PROVIDER_REQUIRED',
        message: 'Select OIDC, SAML, GOOGLE_WORKSPACE, or MICROSOFT_ENTRA before enabling SSO.',
      });
    }

    if (dto.enabled && !dto.domain?.trim()) {
      throw new BadRequestException({
        errorCode: 'SSO_DOMAIN_REQUIRED',
        message: 'Verified corporate email domain is required to enable SSO.',
      });
    }

    if (
      dto.enabled &&
      (dto.provider === 'OIDC' ||
        dto.provider === 'GOOGLE_WORKSPACE' ||
        dto.provider === 'MICROSOFT_ENTRA') &&
      (!dto.issuer || !dto.clientId)
    ) {
      throw new BadRequestException({
        errorCode: 'SSO_OIDC_FIELDS_REQUIRED',
        message: 'OIDC-based providers require issuer HTTPS URL and clientId.',
      });
    }

    if (dto.enabled && dto.provider === 'SAML' && !dto.metadataUrl) {
      throw new BadRequestException({
        errorCode: 'SSO_SAML_METADATA_REQUIRED',
        message: 'SAML 2.0 configuration requires an HTTPS metadataUrl.',
      });
    }

    const sanitizedConfig = {
      provider: dto.provider,
      enabled: dto.enabled,
      domain: dto.domain?.trim().toLowerCase() ?? '',
      issuer: dto.issuer?.trim() ?? '',
      audience: dto.audience?.trim() ?? '',
      clientId: dto.clientId?.trim() ?? '',
      metadataUrl: dto.metadataUrl?.trim() ?? '',
      scimEnabled: Boolean(dto.scimEnabled),
    };

    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { ssoConfig: sanitizedConfig as Prisma.InputJsonValue },
    });

    await this.auditService.record({
      organizationId,
      userId,
      action: 'SSO_CONFIG_UPDATED',
      resourceType: 'sso_config',
      resourceId: organizationId,
      ipAddress,
      metadata: {
        provider: sanitizedConfig.provider,
        enabled: sanitizedConfig.enabled,
        domain: sanitizedConfig.domain,
        scimEnabled: sanitizedConfig.scimEnabled,
      },
    });

    return this.getConfig(organizationId);
  }
}
