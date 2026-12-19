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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermissions } from '../auth/permissions.guard';
import { TenantGuard } from '../auth/tenant.guard';
import {
  CompleteUploadDto,
  InitiateUploadDto,
  ListVideosQueryDto,
} from './dto/video.dto';
import { VideosService } from './videos.service';
import { CreateDubDto, DubbingService } from './dubbing.service';
import { RenderReviewedDubDto, ReviewedDubbingService } from './reviewed-dubbing.service';

@ApiTags('Videos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('videos')
export class VideosController {
  constructor(
    private readonly videosService: VideosService,
    private readonly dubbing: DubbingService,
    private readonly reviewedDubbing: ReviewedDubbingService,
  ) {}

  @Get(':id/reviewed-dubs/:target')
  @RequirePermissions('videos:read')
  getReviewedDub(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('target') target: string) {
    return this.reviewedDubbing.state(user.organizationId, id, target);
  }

  @Get(':id/reviewed-dubs/:target/draft')
  @RequirePermissions('videos:read', 'translations:create')
  getReviewedDraft(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Param('target') target: string) {
    return this.reviewedDubbing.draft(user.organizationId, id, target);
  }

  @Post(':id/reviewed-dubs')
  @RequirePermissions('videos:read', 'translations:create')
  renderReviewedDub(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenderReviewedDubDto) {
    return this.reviewedDubbing.create(user.organizationId, user.userId, id, dto);
  }

  @Get(':id/dubs')
  @RequirePermissions('videos:read')
  listDubs(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.dubbing.list(user.organizationId, id);
  }

  @Post(':id/dubs')
  @RequirePermissions('videos:read', 'translations:create')
  createDub(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateDubDto,
  ) {
    return this.dubbing.create(user.organizationId, user.userId, id, dto);
  }

  @Get(':id/dubs/:jobId')
  @RequirePermissions('videos:read')
  getDub(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
  ) {
    return this.dubbing.status(user.organizationId, id, jobId);
  }

  @Post('upload/initiate')
  @RequirePermissions('videos:upload')
  @ApiOperation({
    summary: 'Validate file metadata and generate short-lived presigned upload URL',
  })
  initiateUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: InitiateUploadDto,
    @Req() req: Request,
  ) {
    return this.videosService.initiateUpload(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Post('upload/complete')
  @RequirePermissions('videos:upload')
  @ApiOperation({
    summary: 'Verify uploaded object in MinIO and trigger async media ingestion',
  })
  completeUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CompleteUploadDto,
    @Req() req: Request,
  ) {
    return this.videosService.completeUpload(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Get()
  @RequirePermissions('videos:read')
  @ApiOperation({ summary: 'List tenant videos with filtering and pagination' })
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListVideosQueryDto,
  ) {
    return this.videosService.findAll(user.organizationId, query);
  }

  @Get(':id')
  @RequirePermissions('videos:read')
  @ApiOperation({
    summary: 'Get video metadata, workflow status, and signed preview/audio URLs',
  })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.videosService.findOne(user.organizationId, id);
  }

  @Delete(':id')
  @RequirePermissions('videos:delete')
  @ApiOperation({
    summary: 'Safely delete media asset and associated MinIO objects',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.videosService.remove(
      user.organizationId,
      user.userId,
      id,
      req.ip,
    );
  }
}
