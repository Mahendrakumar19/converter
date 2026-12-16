import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermissions } from '../auth/permissions.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { UsageService } from './usage.service';

@ApiTags('Usage & Metering')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
@Controller('usage')
export class UsageController {
  constructor(private readonly usageService: UsageService) {}

  @Get()
  @RequirePermissions('usage:read')
  @ApiOperation({ summary: 'List paginated idempotent usage ledger records for the organization' })
  listRecords(
    @CurrentUser() user: AuthenticatedUser,
    @Query('projectId') projectId?: string,
    @Query('resourceType') resourceType?: string,
    @Query('operationType') operationType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.usageService.listRecords(user.organizationId, {
      projectId,
      resourceType,
      operationType,
      from,
      to,
      page,
      limit,
    });
  }

  @Get('summary')
  @RequirePermissions('usage:read')
  @ApiOperation({ summary: 'Get aggregated usage metrics by resource, operation, provider, and model' })
  getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.usageService.getSummary(user.organizationId, {
      from,
      to,
      projectId,
    });
  }
}
