import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CreateTranslationCommentDto,
  CreateTranslationDto,
  EditTranslationSegmentDto,
  ListTranslationSegmentsQueryDto,
  ReviewTranslationDto,
  ReviewTranslationSegmentDto,
} from './dto/translation.dto';
import { TranslationsService } from './translations.service';

@ApiTags('Translations & Review Studio')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller()
export class TranslationsController {
  constructor(private readonly translationsService: TranslationsService) {}

  @Post('transcripts/:id/translations')
  @RequirePermissions('translations:create')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Enqueue asynchronous context-aware translation for a completed transcript',
  })
  createForTranscript(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateTranslationDto,
    @Req() req: Request,
  ) {
    return this.translationsService.createForTranscript(
      user.organizationId,
      user.userId,
      id,
      dto,
      req.ip,
    );
  }

  @Get('transcripts/:id/translations')
  @RequirePermissions('translations:read')
  @ApiOperation({
    summary: 'List all translation versions for a transcript within the organization',
  })
  listForTranscript(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.translationsService.listForTranscript(user.organizationId, id);
  }

  @Get('translations/:id')
  @RequirePermissions('translations:read')
  @ApiOperation({ summary: 'Get translation status, validation summary, review state, and workflow tasks' })
  getTranslation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.translationsService.getTranslation(user.organizationId, id);
  }

  @Get('translations/:id/segments')
  @RequirePermissions('translations:read')
  @ApiOperation({
    summary: 'Get paginated, ordered translated segments with AI baseline, human edits, and quality issues',
  })
  getSegments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListTranslationSegmentsQueryDto,
  ) {
    return this.translationsService.getSegments(user.organizationId, id, query);
  }

  @Patch('translations/:id/segments/:segmentId')
  @RequirePermissions('translations:edit')
  @ApiOperation({
    summary: 'Manually edit a translated segment while preserving original AI text and recording revision history',
  })
  editSegment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('segmentId', ParseUUIDPipe) segmentId: string,
    @Body() dto: EditTranslationSegmentDto,
    @Req() req: Request,
  ) {
    return this.translationsService.editSegment(
      user.organizationId,
      user.userId,
      id,
      segmentId,
      dto,
      req.ip,
    );
  }

  @Get('translations/:id/segments/:segmentId/revisions')
  @RequirePermissions('translations:read')
  @ApiOperation({ summary: 'List revision history and AI original output for a segment' })
  getSegmentRevisions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('segmentId', ParseUUIDPipe) segmentId: string,
  ) {
    return this.translationsService.getSegmentRevisions(
      user.organizationId,
      id,
      segmentId,
    );
  }

  @Post('translations/:id/segments/:segmentId/review')
  @RequirePermissions('translations:review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Review, flag, or approve an individual translated segment' })
  reviewSegment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('segmentId', ParseUUIDPipe) segmentId: string,
    @Body() dto: ReviewTranslationSegmentDto,
    @Req() req: Request,
  ) {
    return this.translationsService.reviewSegment(
      user.organizationId,
      user,
      id,
      segmentId,
      dto,
      req.ip,
    );
  }

  @Post('translations/:id/review')
  @RequirePermissions('translations:review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, reject, or request revision on an entire translation version' })
  reviewTranslation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewTranslationDto,
    @Req() req: Request,
  ) {
    return this.translationsService.reviewTranslation(
      user.organizationId,
      user,
      id,
      dto,
      req.ip,
    );
  }

  @Get('translations/:id/comments')
  @RequirePermissions('translations:read')
  @ApiOperation({ summary: 'List reviewer comments on a translation or its segments' })
  listComments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.translationsService.listComments(user.organizationId, id);
  }

  @Post('translations/:id/comments')
  @RequirePermissions('translations:review')
  @ApiOperation({ summary: 'Add a reviewer comment to a translation or segment' })
  addComment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateTranslationCommentDto,
    @Req() req: Request,
  ) {
    return this.translationsService.addComment(
      user.organizationId,
      user.userId,
      id,
      dto,
      req.ip,
    );
  }

  @Get('translations/:id/compare')
  @RequirePermissions('translations:read')
  @ApiOperation({ summary: 'Compare two translation versions of the same transcript side by side' })
  compareVersions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('otherId', ParseUUIDPipe) otherId: string,
  ) {
    return this.translationsService.compareVersions(
      user.organizationId,
      id,
      otherId,
    );
  }

  @Post('translations/:id/rollback')
  @RequirePermissions('translations:create')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new translation version cloned non-destructively from an older version' })
  rollback(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.translationsService.rollbackToVersion(
      user.organizationId,
      user.userId,
      id,
      req.ip,
    );
  }

  @Post('translations/:id/retry')
  @RequirePermissions('translations:create')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Retry a failed or partially failed translation job' })
  retry(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.translationsService.retry(
      user.organizationId,
      user.userId,
      id,
      req.ip,
    );
  }

  @Post('translations/:id/cancel')
  @RequirePermissions('translations:create')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a queued or running translation job' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.translationsService.cancel(
      user.organizationId,
      user.userId,
      id,
      req.ip,
    );
  }
}
