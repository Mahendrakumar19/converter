import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client as PgClient } from 'pg';
import Redis from 'ioredis';
import { StorageService } from '../storage/storage.service';

export interface DependencyCheckResult {
  status: 'up' | 'down';
  latencyMs: number;
  detail?: string;
}

export interface ReadinessResponse {
  status: 'ready' | 'degraded';
  service: 'api';
  timestamp: string;
  dependencies: {
    postgres: DependencyCheckResult;
    redis: DependencyCheckResult;
    minio: DependencyCheckResult;
    aiEngine: DependencyCheckResult;
  };
}

@Injectable()
export class HealthService {
  constructor(
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
  ) {}

  getLiveness() {
    return {
      status: 'ok',
      service: 'api',
      version: '0.2.0',
      environment: this.configService.get<string>('nodeEnv', 'development'),
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(): Promise<ReadinessResponse> {
    const [postgres, redis, minio, aiEngine] = await Promise.all([
      this.checkPostgres(),
      this.checkRedis(),
      this.checkMinio(),
      this.checkAiEngine(),
    ]);

    const allUp =
      postgres.status === 'up' &&
      redis.status === 'up' &&
      minio.status === 'up' &&
      aiEngine.status === 'up';

    return {
      status: allUp ? 'ready' : 'degraded',
      service: 'api',
      timestamp: new Date().toISOString(),
      dependencies: {
        postgres,
        redis,
        minio,
        aiEngine,
      },
    };
  }

  private async checkPostgres(): Promise<DependencyCheckResult> {
    const start = Date.now();
    const databaseUrl = this.configService.get<string>('databaseUrl');
    const client = new PgClient({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 1500,
    });

    try {
      await client.connect();
      await client.query('SELECT 1');
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (error) {
      return {
        status: 'down',
        latencyMs: Date.now() - start,
        detail: error instanceof Error ? error.message : 'PostgreSQL unavailable',
      };
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private async checkRedis(): Promise<DependencyCheckResult> {
    const start = Date.now();
    const host = this.configService.get<string>('redis.host', 'localhost');
    const port = this.configService.get<number>('redis.port', 6379);
    const password = this.configService.get<string>('redis.password');

    const redis = new Redis({
      host,
      port,
      password,
      connectTimeout: 1500,
      maxRetriesPerRequest: 0,
      lazyConnect: true,
      retryStrategy: () => null,
    });

    try {
      await redis.connect();
      const pong = await redis.ping();
      if (pong !== 'PONG') {
        throw new Error(`Unexpected Redis PING response: ${pong}`);
      }
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (error) {
      return {
        status: 'down',
        latencyMs: Date.now() - start,
        detail: error instanceof Error ? error.message : 'Redis unavailable',
      };
    } finally {
      redis.disconnect();
    }
  }

  private async checkMinio(): Promise<DependencyCheckResult> {
    const start = Date.now();
    const result = await this.storageService.checkHealth();
    return {
      status: result.ok ? 'up' : 'down',
      latencyMs: Date.now() - start,
      detail: result.detail,
    };
  }

  private async checkAiEngine(): Promise<DependencyCheckResult> {
    const start = Date.now();
    const baseUrl = this.configService.get<string>(
      'aiEngine.url',
      'http://localhost:8000',
    );
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);

    try {
      const response = await fetch(`${baseUrl}/health`, {
        signal: controller.signal,
      });
      if (!response.ok) {
        return {
          status: 'down',
          latencyMs: Date.now() - start,
          detail: `HTTP ${response.status}`,
        };
      }
      return { status: 'up', latencyMs: Date.now() - start };
    } catch (error) {
      return {
        status: 'down',
        latencyMs: Date.now() - start,
        detail: error instanceof Error ? error.message : 'AI Engine unreachable',
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
