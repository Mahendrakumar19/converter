import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import configuration from '../config/configuration';
import { StorageService } from '../storage/storage.service';
import { HealthController } from './health.controller';
import { HealthService, ReadinessResponse } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;
  let healthService: HealthService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [configuration],
        }),
      ],
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: StorageService,
          useValue: {
            checkHealth: jest.fn().mockResolvedValue({ ok: true }),
          },
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    healthService = module.get<HealthService>(HealthService);
  });

  it('returns ok for liveness check', () => {
    const result = controller.getHealth();
    expect(result.status).toBe('ok');
    expect(result.service).toBe('api');
    expect(typeof result.timestamp).toBe('string');
  });

  it('returns 200 when all readiness dependencies are up', async () => {
    const mockReadiness: ReadinessResponse = {
      status: 'ready',
      service: 'api',
      timestamp: new Date().toISOString(),
      dependencies: {
        postgres: { status: 'up', latencyMs: 5 },
        redis: { status: 'up', latencyMs: 2 },
        minio: { status: 'up', latencyMs: 4 },
        aiEngine: { status: 'up', latencyMs: 8 },
      },
    };
    jest.spyOn(healthService, 'getReadiness').mockResolvedValue(mockReadiness);

    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const mockRes = { status } as unknown as Response;

    await controller.getReadiness(mockRes);
    expect(status).toHaveBeenCalledWith(HttpStatus.OK);
    expect(json).toHaveBeenCalledWith(mockReadiness);
  });

  it('returns 503 when a readiness dependency is down', async () => {
    const mockReadiness: ReadinessResponse = {
      status: 'degraded',
      service: 'api',
      timestamp: new Date().toISOString(),
      dependencies: {
        postgres: { status: 'down', latencyMs: 10, detail: 'Connection refused' },
        redis: { status: 'up', latencyMs: 2 },
        minio: { status: 'up', latencyMs: 4 },
        aiEngine: { status: 'up', latencyMs: 8 },
      },
    };
    jest.spyOn(healthService, 'getReadiness').mockResolvedValue(mockReadiness);

    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const mockRes = { status } as unknown as Response;

    await controller.getReadiness(mockRes);
    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(json).toHaveBeenCalledWith(mockReadiness);
  });
});
