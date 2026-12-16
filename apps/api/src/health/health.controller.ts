import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { HealthService } from './health.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'API liveness probe' })
  @ApiResponse({ status: 200, description: 'API service is alive' })
  getHealth() {
    return this.healthService.getLiveness();
  }

  @Get('ready')
  @ApiOperation({
    summary: 'API readiness probe checking PostgreSQL, Redis, and AI Engine',
  })
  @ApiResponse({ status: 200, description: 'All backing dependencies are up' })
  @ApiResponse({
    status: 503,
    description: 'One or more backing dependencies are unavailable',
  })
  async getReadiness(@Res() res: Response) {
    const readiness = await this.healthService.getReadiness();
    const statusCode =
      readiness.status === 'ready'
        ? HttpStatus.OK
        : HttpStatus.SERVICE_UNAVAILABLE;
    return res.status(statusCode).json(readiness);
  }
}
