import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermissions } from '../auth/permissions.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { UpdateSsoConfigDto } from './dto/sso.dto';
import { SsoService } from './sso.service';

@ApiTags('Enterprise SSO Readiness')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('sso')
export class SsoController {
  constructor(private readonly ssoService: SsoService) {}

  @Get('config')
  @RequirePermissions('org:read')
  @ApiOperation({ summary: 'Get organization SSO/SAML/OIDC readiness configuration' })
  getConfig(@CurrentUser() user: AuthenticatedUser) {
    return this.ssoService.getConfig(user.organizationId);
  }

  @Put('config')
  @RequirePermissions('org:sso:manage')
  @ApiOperation({ summary: 'Update organization SSO/SAML/OIDC configuration metadata' })
  updateConfig(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateSsoConfigDto,
    @Req() req: Request,
  ) {
    return this.ssoService.updateConfig(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }
}
