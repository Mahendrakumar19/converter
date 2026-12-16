import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
  ListTranscriptSegmentsQueryDto,
  StartTranscriptionDto,
} from './dto/transcription.dto';
import { TranscriptionsService } from './transcriptions.service';

@ApiTags('Transcription')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller()
export class TranscriptionsController {
  constructor(private readonly transcriptionsService: TranscriptionsService) {}

  @Post('videos/:id/transcribe')
  @RequirePermissions('transcriptions:create')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Enqueue asynchronous faster-whisper transcription for an ingested video',
  })
  startForVideo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StartTranscriptionDto,
    @Req() req: Request,
  ) {
    return this.transcriptionsService.startForVideo(
      user.organizationId,
      user.userId,
      id,
      dto,
      req.ip,
    );
  }

  @Get('videos/:id/transcription')
  @RequirePermissions('transcriptions:read')
  @ApiOperation({
    summary: 'Get transcription workflow status and transcript summary for a video',
  })
  getForVideo(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transcriptionsService.getForVideo(user.organizationId, id);
  }

  @Get('transcripts/:id')
  @RequirePermissions('transcriptions:read')
  @ApiOperation({ summary: 'Get transcript metadata and full text' })
  getTranscript(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transcriptionsService.getTranscript(user.organizationId, id);
  }

  @Get('transcripts/:id/segments')
  @RequirePermissions('transcriptions:read')
  @ApiOperation({
    summary: 'Get paginated, ordered transcript segments with word-level timestamps',
  })
  getTranscriptSegments(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListTranscriptSegmentsQueryDto,
  ) {
    return this.transcriptionsService.getTranscriptSegments(
      user.organizationId,
      id,
      query,
    );
  }
}
