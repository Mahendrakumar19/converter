import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermissions } from '../auth/permissions.guard';
import { TenantGuard } from '../auth/tenant.guard';
import {
  AcceptInvitationDto,
  CreateRoleDto,
  InviteMemberDto,
  UpdateAiKeysDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
  UpdateRetentionDto,
  UpdateRolePermissionsDto,
} from './dto/organizations.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('Organizations')
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Get('current')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get active organization profile, counts, retention, and SSO summary' })
  getCurrent(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.getCurrent(user.organizationId);
  }

  @Patch('current')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update organization name or workspace settings' })
  updateCurrent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateOrganizationDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.updateCurrent(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Get('current/retention')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Inspect data retention window and eligible expired media assets' })
  getRetention(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.getRetentionPolicy(user.organizationId);
  }

  @Put('current/retention')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:retention:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update organization media retention window in days' })
  updateRetention(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateRetentionDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.updateRetentionPolicy(
      user.organizationId,
      user.userId,
      dto.retentionDays,
      req.ip,
    );
  }

  @Post('current/retention/purge')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:retention:manage')
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute retention cleanup for non-active expired media assets' })
  purgeExpired(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.organizationsService.purgeExpiredMedia(
      user.organizationId,
      user.userId,
      req.ip,
    );
  }

  @Get('current/members')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List members in the active organization' })
  listMembers(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listMembers(user.organizationId);
  }

  @Patch('current/members/:memberId/role')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:members:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Change an organization member role' })
  updateMemberRole(
    @CurrentUser() user: AuthenticatedUser,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() dto: UpdateMemberRoleDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.updateMemberRole(
      user.organizationId,
      user.userId,
      memberId,
      dto.roleId,
      req.ip,
    );
  }

  @Delete('current/members/:memberId')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:members:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove a member and revoke their sessions in this organization' })
  removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Req() req: Request,
  ) {
    return this.organizationsService.removeMember(
      user.organizationId,
      user.userId,
      memberId,
      req.ip,
    );
  }

  @Get('current/roles')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List organization roles and available RBAC permissions' })
  listRoles(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listRolesAndPermissions(user.organizationId);
  }

  @Post('current/roles')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:roles:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a custom organization role with specific permissions' })
  createRole(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateRoleDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.createCustomRole(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Patch('current/roles/:roleId/permissions')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:roles:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update permission grants on an organization role' })
  updateRolePermissions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('roleId', ParseUUIDPipe) roleId: string,
    @Body() dto: UpdateRolePermissionsDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.updateRolePermissions(
      user.organizationId,
      user.userId,
      roleId,
      dto,
      req.ip,
    );
  }

  @Get('current/invitations')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:members:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List pending and historical organization invitations' })
  listInvitations(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.listInvitations(user.organizationId);
  }

  @Post('current/invitations')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:members:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Invite a user into the organization with an assigned role' })
  createInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: InviteMemberDto,
    @Req() req: Request,
  ) {
    return this.organizationsService.createInvitation(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Delete('current/invitations/:invitationId')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:members:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke a pending organization invitation' })
  revokeInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('invitationId', ParseUUIDPipe) invitationId: string,
    @Req() req: Request,
  ) {
    return this.organizationsService.revokeInvitation(
      user.organizationId,
      user.userId,
      invitationId,
      req.ip,
    );
  }

  @Post('invitations/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept an organization invitation using invitation token (and password/fullName when unauthenticated)',
  })
  acceptInvitation(@Body() dto: AcceptInvitationDto, @Req() req: Request) {
    const maybeUser = (req as Request & { user?: AuthenticatedUser }).user;
    return this.organizationsService.acceptInvitation(dto, maybeUser, req.ip);
  }

  @Get('ai-keys')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get configured AI dubbing provider key status' })
  getAiKeys(@CurrentUser() user: AuthenticatedUser) {
    return this.organizationsService.getAiKeys(user.organizationId);
  }

  @Patch('ai-keys')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('org:manage')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update AI dubbing provider keys without redeploying' })
  updateAiKeys(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateAiKeysDto) {
    return this.organizationsService.updateAiKeys(user.organizationId, dto);
  }
}
