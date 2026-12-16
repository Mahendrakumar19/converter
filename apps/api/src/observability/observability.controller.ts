import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'crypto';
import { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard, RequirePermissions } from '../auth/permissions.guard';
import { TenantGuard } from '../auth/tenant.guard';
import { ObservabilityService } from './observability.service';

@ApiTags('Observability')
@Controller()
export class ObservabilityController {
  constructor(
    private readonly observabilityService: ObservabilityService,
    private readonly configService: ConfigService,
  ) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  @ApiOperation({
    summary: 'Prometheus exposition endpoint protected by X-Internal-Token',
  })
  getPrometheusMetrics(
    @Headers('x-internal-token') providedToken?: string,
  ) {
    const expected = this.configService.get<string>(
      'aiEngine.internalToken',
      '',
    );
    const a = Buffer.from((providedToken ?? '').trim(), 'utf8');
    const b = Buffer.from(expected.trim(), 'utf8');

    if (
      !expected ||
      a.length !== b.length ||
      !timingSafeEqual(a, b)
    ) {
      throw new ForbiddenException({
        errorCode: 'METRICS_TOKEN_REQUIRED',
        message: 'Valid X-Internal-Token header is required to scrape /metrics.',
      });
    }

    return this.observabilityService.renderPrometheusMetrics();
  }

  @Get('observability/summary')
  @UseGuards(JwtAuthGuard, TenantGuard, PermissionsGuard)
  @RequirePermissions('metrics:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get authenticated tenant workflow metrics, queue depths, and dependency status',
  })
  getSummary(@CurrentUser() user: AuthenticatedUser) {
    return this.observabilityService.getSystemSummary(user.organizationId);
  }
}
