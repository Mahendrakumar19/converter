import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermissions } from '../auth/permissions.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { AddProjectMemberDto, CreateProjectDto } from './dto/project.dto';
import { ProjectsService } from './projects.service';

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @RequirePermissions('projects:create')
  @ApiOperation({ summary: 'Create a localization project' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateProjectDto,
    @Req() req: Request,
  ) {
    return this.projectsService.create(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Get()
  @RequirePermissions('projects:read')
  @ApiOperation({ summary: 'List projects for the authenticated organization' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.projectsService.findAll(
      user.organizationId,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 20,
    );
  }

  @Get(':id')
  @RequirePermissions('projects:read')
  @ApiOperation({ summary: 'Get project details within the organization' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.projectsService.findOneOrThrow(user.organizationId, id);
  }

  @Get(':id/members')
  @RequirePermissions('projects:read')
  @ApiOperation({ summary: 'List members assigned to a project' })
  listMembers(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.projectsService.listMembers(user.organizationId, id);
  }

  @Post(':id/members')
  @RequirePermissions('projects:manage')
  @ApiOperation({ summary: 'Assign or update a project member role' })
  addMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddProjectMemberDto,
    @Req() req: Request,
  ) {
    return this.projectsService.addOrUpdateMember(
      user.organizationId,
      user.userId,
      id,
      dto,
      req.ip,
    );
  }

  @Delete(':id/members/:userId')
  @RequirePermissions('projects:manage')
  @ApiOperation({ summary: 'Remove a member from a project' })
  removeMember(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
    @Req() req: Request,
  ) {
    return this.projectsService.removeMember(
      user.organizationId,
      user.userId,
      id,
      targetUserId,
      req.ip,
    );
  }
}
