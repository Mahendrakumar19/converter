import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ProjectsModule } from '../projects/projects.module';
import { StorageModule } from '../storage/storage.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';
import { DubbingService } from './dubbing.service';
import { SarvamDubbingService } from './sarvam-dubbing.service';
import { REVIEWED_DUB_QUEUE, ReviewedDubProcessor, ReviewedDubbingService } from './reviewed-dubbing.service';

@Module({
  imports: [StorageModule, ProjectsModule, WorkflowsModule, BullModule.registerQueue({ name: REVIEWED_DUB_QUEUE })],
  controllers: [VideosController],
  providers: [VideosService, DubbingService, SarvamDubbingService, ReviewedDubbingService, ReviewedDubProcessor],
  exports: [VideosService],
})
export class VideosModule {}
