import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { WorkflowsService } from '../workflows/workflows.service';

@Injectable()
export class ObservabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflowsService: WorkflowsService,
    private readonly storageService: StorageService,
  ) {}

  async getSystemSummary(organizationId?: string) {
    let dbOk = true;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      dbOk = false;
    }

    const storageHealth = await this.storageService.checkHealth().catch(() => ({
      ok: false,
      detail: 'Storage unreachable',
    }));

    const queues = await this.workflowsService.getQueueStats();

    const workflowCountsRaw = await this.prisma.workflow.groupBy({
      by: ['workflowType', 'status'],
      where: organizationId ? { organizationId } : undefined,
      _count: { _all: true },
    });

    const workflowCounts = workflowCountsRaw.map((row) => ({
      workflowType: row.workflowType,
      status: row.status,
      count: row._count._all,
    }));

    return {
      timestamp: new Date().toISOString(),
      dependencies: {
        database: dbOk ? 'ok' : 'error',
        redis: queues.redisConnected ? 'ok' : 'error',
        storage: storageHealth.ok ? 'ok' : 'error',
      },
      queues: queues.queues,
      workflowCounts,
    };
  }

  async renderPrometheusMetrics(): Promise<string> {
    const summary = await this.getSystemSummary();
    const lines: string[] = [
      '# HELP localization_dependency_up Dependency health status (1=up, 0=down)',
      '# TYPE localization_dependency_up gauge',
      `localization_dependency_up{dependency="database"} ${summary.dependencies.database === 'ok' ? 1 : 0}`,
      `localization_dependency_up{dependency="redis"} ${summary.dependencies.redis === 'ok' ? 1 : 0}`,
      `localization_dependency_up{dependency="storage"} ${summary.dependencies.storage === 'ok' ? 1 : 0}`,
      '# HELP localization_queue_jobs BullMQ queue job count by state',
      '# TYPE localization_queue_jobs gauge',
    ];

    for (const [queueName, counts] of Object.entries(summary.queues)) {
      for (const [state, count] of Object.entries(counts)) {
        lines.push(
          `localization_queue_jobs{queue="${queueName}",state="${state}"} ${count}`,
        );
      }
    }

    lines.push(
      '# HELP localization_workflows_total Workflow counts grouped by type and status',
      '# TYPE localization_workflows_total gauge',
    );
    for (const row of summary.workflowCounts) {
      lines.push(
        `localization_workflows_total{type="${row.workflowType}",status="${row.status}"} ${row.count}`,
      );
    }

    lines.push(`process_uptime_seconds ${Math.floor(process.uptime())}`);
    return lines.join('\n') + '\n';
  }
}
