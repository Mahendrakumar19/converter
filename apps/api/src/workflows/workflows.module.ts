import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { MediaIngestionProcessor } from './media-ingestion.processor';
import { TranscriptionProcessor } from './transcription.processor';
import { TranslationProcessor } from './translation.processor';
import {
  MEDIA_INGESTION_QUEUE,
  TRANSCRIPTION_QUEUE,
  TRANSLATION_QUEUE,
} from './workflows.constants';
import { WorkflowsService } from './workflows.service';

@Module({
  imports: [
    StorageModule,
    BullModule.registerQueue(
      { name: MEDIA_INGESTION_QUEUE },
      { name: TRANSCRIPTION_QUEUE },
      { name: TRANSLATION_QUEUE },
    ),
  ],
  providers: [
    WorkflowsService,
    MediaIngestionProcessor,
    TranscriptionProcessor,
    TranslationProcessor,
  ],
  exports: [WorkflowsService],
})
export class WorkflowsModule {}
