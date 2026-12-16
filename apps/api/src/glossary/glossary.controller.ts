import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
  CreateGlossaryEntryDto,
  ImportGlossaryCsvDto,
  UpdateGlossaryEntryDto,
} from './dto/glossary.dto';
import { GlossaryService } from './glossary.service';

@ApiTags('Glossary')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('glossary')
export class GlossaryController {
  constructor(private readonly glossaryService: GlossaryService) {}

  @Get()
  @RequirePermissions('glossary:read')
  @ApiOperation({ summary: 'Search and list paginated organization/project glossary terms' })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
    @Query('sourceLanguage') sourceLanguage?: string,
    @Query('targetLanguage') targetLanguage?: string,
    @Query('q') q?: string,
    @Query('isActive') isActive?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.glossaryService.list(user.organizationId, {
      projectId,
      sourceLanguage,
      targetLanguage,
      q,
      isActive,
      page,
      limit,
    });
  }

  @Post()
  @RequirePermissions('glossary:manage')
  @ApiOperation({ summary: 'Create a glossary term or do-not-translate rule' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateGlossaryEntryDto,
    @Req() req: Request,
  ) {
    return this.glossaryService.create(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Post('import')
  @RequirePermissions('glossary:manage')
  @ApiOperation({ summary: 'Bulk import glossary terms from CSV content' })
  importCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ImportGlossaryCsvDto,
    @Req() req: Request,
  ) {
    return this.glossaryService.importCsv(
      user.organizationId,
      user.userId,
      dto,
      req.ip,
    );
  }

  @Get('export')
  @RequirePermissions('glossary:read')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="glossary.csv"')
  @ApiOperation({ summary: 'Export glossary terms as CSV' })
  exportCsv(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
    @Query('sourceLanguage') sourceLanguage?: string,
    @Query('targetLanguage') targetLanguage?: string,
  ) {
    return this.glossaryService.exportCsv(user.organizationId, {
      projectId,
      sourceLanguage,
      targetLanguage,
    });
  }

  @Patch(':id')
  @RequirePermissions('glossary:manage')
  @ApiOperation({ summary: 'Update a glossary entry and bump version' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGlossaryEntryDto,
    @Req() req: Request,
  ) {
    return this.glossaryService.update(
      user.organizationId,
      user.userId,
      id,
      dto,
      req.ip,
    );
  }

  @Delete(':id')
  @RequirePermissions('glossary:manage')
  @ApiOperation({ summary: 'Delete a glossary entry' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.glossaryService.remove(
      user.organizationId,
      user.userId,
      id,
      req.ip,
    );
  }
}
