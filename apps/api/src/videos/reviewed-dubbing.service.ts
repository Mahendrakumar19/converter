import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, Equals, IsArray, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { reviewedDubbingConfigured, TARGET_LANGUAGES } from './dubbing.service';
import { REVIEWED_DUB_FILES, reviewedDubPrefix } from './reviewed-dubbing.files';

export const REVIEWED_DUB_QUEUE = 'reviewed-dubbing';
type Cue = {
  text: string;
  start: number;
  end: number;
  max_end?: number;


};

class ReviewLine {
  @IsUUID()
  id!: string;

  @IsString()
  @MaxLength(1000)
  text!: string;
}

export class RenderReviewedDubDto {
  @IsString()
  target!: string;

  @Equals(true)
  consent!: boolean;

  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ReviewLine)
  lines!: ReviewLine[];
}

@Injectable()
export class ReviewedDubbingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    @InjectQueue(REVIEWED_DUB_QUEUE) private readonly queue: Queue<{ id: string }>,
  ) {}

  async state(organizationId: string, videoId: string, target: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: videoId, organizationId },
      select: {
        id: true,
        reviewedDubs: {
          where: { target },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, status: true, error: true },
        },
      },
    });
    if (!asset) throw new NotFoundException('Video not found.');
    const latest = asset.reviewedDubs[0] ?? null;
    const completed = latest?.status === 'COMPLETED' ? latest : await this.prisma.reviewedDub.findFirst({
      where: { mediaAssetId: videoId, target, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const downloads = completed ? await Promise.all(
      Object.entries(REVIEWED_DUB_FILES).map(async ([format, filename]) => {
        const key = `${reviewedDubPrefix(organizationId, videoId, completed.id)}/${filename}`;
        const [{ url }, { url: downloadUrl }] = await Promise.all([
          this.storage.createPresignedDownloadUrl(key),
          this.storage.createPresignedDownloadUrl(key, `${target}-${filename}`),
        ]);
        return { format, url, downloadUrl };
      }),
    ) : [];
    return { latest, downloads };
  }

  async draft(organizationId: string, videoId: string, target: string) {
    const { transcript } = await this.source(organizationId, videoId, target);
    const translation = await this.prisma.translation.findFirst({
      where: { organizationId, sourceTranscriptId: transcript.id, targetLanguage: target, status: 'COMPLETED' },
      orderBy: { version: 'desc' },
      select: { segments: { select: { sourceTranscriptSegmentId: true, translatedText: true } } },
    });
    const drafts = new Map(translation?.segments.map((line) => [line.sourceTranscriptSegmentId, line.translatedText]));
    return transcript.segments.map(({ id, text, startTime, endTime }) => ({
      id, source: text, start: startTime, end: endTime, text: drafts.get(id) ?? '',
    }));
  }

  async create(organizationId: string, userId: string, videoId: string, dto: RenderReviewedDubDto) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = (org?.settings && typeof org.settings === 'object' ? org.settings : {}) as Record<string, unknown>;
    const aiKeys = (settings.aiKeys && typeof settings.aiKeys === 'object' ? settings.aiKeys : {}) as Record<string, string>;
    const hasOrgKey = Boolean(aiKeys.elevenlabsApiKey?.trim() || aiKeys.sarvamApiKey?.trim() || aiKeys.indicf5ApiUrl?.trim());
    if (!reviewedDubbingConfigured() && !hasOrgKey) {
      throw new ServiceUnavailableException('Configure ElevenLabs, Sarvam, or IndicF5 in .env or AI Provider Keys settings.');
    }
    const { asset, transcript } = await this.source(organizationId, videoId, dto.target);
    const automatic = await this.prisma.dubbingJob.findUnique({
      where: { mediaAssetId_target: { mediaAssetId: videoId, target: dto.target } },
      select: { speakerCount: true },
    });
    if (automatic && automatic.speakerCount > 1) {
      throw new BadRequestException('Reviewed dubbing currently supports single-speaker videos.');
    }
    const submitted = new Map(dto.lines.map((line) => [line.id, line.text.trim()]));
    if (dto.lines.length !== transcript.segments.length || submitted.size !== transcript.segments.length) {
      throw new BadRequestException('Provide reviewed text for every current transcript segment.');
    }
    const duration = asset.durationSeconds!;
    const script = transcript.segments.map((segment, index): Cue => {
      const start = Math.max(0, segment.startTime);
      const nextStart = Math.min(duration, transcript.segments[index + 1]?.startTime ?? duration);
      const end = Math.min(segment.endTime, nextStart);
      const text = submitted.get(segment.id);
      if (!text || Math.round(end * 1000) <= Math.round(start * 1000)) {
        throw new BadRequestException('Every segment needs reviewed text and a positive time range.');
      }
      return {
        start, end, text,


        ...(transcript.detectedLanguage === 'hinglish'
          ? { max_end: Math.max(end, nextStart - 0.1) }
          : {}),
      };
    });
    let job;
    try {
      job = await this.prisma.reviewedDub.create({
        data: { mediaAssetId: videoId, target: dto.target, status: 'QUEUED', script, createdBy: userId },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('This language already has a reviewed dub rendering.');
      }
      throw error;
    }
    try {
      await this.queue.add('render', { id: job.id }, { jobId: job.id, removeOnComplete: true });
    } catch {
      await this.prisma.reviewedDub.update({ where: { id: job.id }, data: { status: 'FAILED', error: 'Could not queue the render.' } });
      throw new ServiceUnavailableException('Could not queue the render.');
    }
    return { id: job.id, status: job.status };
  }

  private async source(organizationId: string, videoId: string, target: string) {
    if (!Object.prototype.hasOwnProperty.call(TARGET_LANGUAGES, target)) {
      throw new BadRequestException('Choose a supported reviewed dubbing language.');
    }
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: videoId, organizationId },
      include: { transcripts: {
        where: { status: 'COMPLETED' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        include: { segments: { orderBy: { segmentIndex: 'asc' } } },
      } },
    });
    if (!asset) throw new NotFoundException('Video not found.');
    const transcript = asset.transcripts[0];
    if (!transcript?.segments.length || !asset.extractedAudioStorageKey || !asset.durationSeconds) {
      throw new BadRequestException('Complete transcription before rendering a reviewed dub.');
    }
    if (transcript.detectedLanguage.toLowerCase().split('-')[0] === target) {
      throw new BadRequestException('Choose a different language from the source transcript.');
    }
    return { asset, transcript };
  }
}

@Processor(REVIEWED_DUB_QUEUE)
export class ReviewedDubProcessor extends WorkerHost {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly storage: StorageService,
  ) { super(); }

  async process({ data }: Job<{ id: string }>) {
    const job = await this.prisma.reviewedDub.findUnique({
      where: { id: data.id }, include: { mediaAsset: true },
    });
    if (!job || !['QUEUED', 'RENDERING'].includes(job.status)) return;
    const asset = job.mediaAsset;
    const prefix = reviewedDubPrefix(asset.organizationId, asset.id, job.id);
    await this.prisma.reviewedDub.update({ where: { id: job.id }, data: { status: 'RENDERING' } });
    let message = 'Reviewed dubbing failed. Check the reviewed lines and try again.';
    try {
      const org = await this.prisma.organization.findUnique({
        where: { id: asset.organizationId },
        select: { settings: true },
      });
      const settings = (org?.settings && typeof org.settings === 'object' ? org.settings : {}) as Record<string, unknown>;
      const aiKeys = (settings.aiKeys && typeof settings.aiKeys === 'object' ? settings.aiKeys : {}) as Record<string, string>;
      const token = this.config.getOrThrow<string>('aiEngine.internalToken');
      const response = await fetch(`${this.config.getOrThrow<string>('aiEngine.url')}/internal/reviewed-dubbing/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Internal-Token': token },
        body: JSON.stringify({
          bucket: asset.storageBucket,
          video_key: asset.originalStorageKey,
          audio_key: asset.extractedAudioStorageKey,
          target_prefix: prefix,
          language: `${job.target === 'or' ? 'od' : job.target}-IN`,
          duration: asset.durationSeconds,
          cues: job.script,
          ...(aiKeys.elevenlabsApiKey?.trim() ? { elevenlabs_api_key: aiKeys.elevenlabsApiKey.trim() } : {}),
          ...(aiKeys.sarvamApiKey?.trim() ? { sarvam_api_key: aiKeys.sarvamApiKey.trim() } : {}),
          ...(aiKeys.indicf5ApiUrl?.trim() ? { indicf5_api_url: aiKeys.indicf5ApiUrl.trim() } : {}),
          ...(aiKeys.reviewedDubbingProvider?.trim() ? { reviewed_dubbing_provider: aiKeys.reviewedDubbingProvider.trim() } : {}),
        }),
        signal: AbortSignal.timeout(30 * 60_000),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        if (typeof result?.detail === 'string') message = result.detail;
        throw new Error(message);
      }
      await response.body?.cancel();
      await this.prisma.reviewedDub.update({
        where: { id: job.id },
        data: { status: 'COMPLETED', error: null },
      });
    } catch {
      await Promise.allSettled(Object.values(REVIEWED_DUB_FILES).map((file) => this.storage.deleteObject(`${prefix}/${file}`)));
      await this.prisma.reviewedDub.updateMany({
        where: { id: job.id },
        data: { status: 'FAILED', error: message },
      });
    }
  }
}
