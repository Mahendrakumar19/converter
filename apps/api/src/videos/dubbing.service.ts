import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DubbingJob, Prisma } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { Equals, IsInt, IsString, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import {
  DUBBING_TRANSFER_TIMEOUT,
  SarvamDubbingService,
} from './sarvam-dubbing.service';

export const TARGET_LANGUAGES = {
  hi: 'Hindi',
  as: 'Assamese',
  bn: 'Bengali',
  en: 'English',
  gu: 'Gujarati',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  or: 'Odia',
  pa: 'Punjabi',
  ta: 'Tamil',
  te: 'Telugu',
};

export function reviewedDubbingConfigured() {
  const mode = process.env.REVIEWED_DUBBING_PROVIDER?.trim().toLowerCase();
  const elevenLabs = Boolean(process.env.ELEVENLABS_API_KEY?.trim());
  const sarvam = Boolean(process.env.SARVAM_API_KEY?.trim());
  if (mode === 'elevenlabs') return elevenLabs;
  if (mode === 'sarvam') return sarvam;
  return elevenLabs || sarvam;
}
const SOURCE_CODES: Record<string, string> = {
  ...Object.fromEntries(
    [
      ...Object.keys(TARGET_LANGUAGES),
      'brx',
      'doi',
      'ks',
      'kok',
      'mai',
      'mni',
      'ne',
      'sa',
      'sat',
      'sd',
      'ur',
    ].map((code) => [code, `${code}-IN`]),
  ),
  ar: 'ar-SA',
  zh: 'zh-CN',
  nl: 'nl-NL',
  fr: 'fr-FR',
  de: 'de-DE',
  id: 'id-ID',
  it: 'it-IT',
  ja: 'ja-JP',
  ko: 'ko-KR',
  pl: 'pl-PL',
  pt: 'pt-BR',
  ru: 'ru-RU',
  es: 'es-ES',
  tr: 'tr-TR',
  vi: 'vi-VN',
};
const UPLOAD_LEASE_MS = DUBBING_TRANSFER_TIMEOUT + 90_000;

export class CreateDubDto {
  @IsString()
  target!: string;

  @IsInt()
  @Min(1)
  speakerCount!: number;

  @Equals(true)
  consent!: boolean;
}

@Injectable()
export class DubbingService {
  private readonly assembling = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly sarvam: SarvamDubbingService,
    private readonly config: ConfigService,
  ) {}

  async list(organizationId: string, videoId: string) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: videoId, organizationId },
      select: { dubbingJobs: { orderBy: { consentAt: 'desc' } } },
    });
    if (!asset) throw new NotFoundException('Video not found.');
    return {
      configured: this.sarvam.enabled,
      reviewedConfigured: reviewedDubbingConfigured(),
      targets: Object.entries(TARGET_LANGUAGES).map(([code, label]) => ({
        code,
        label,
      })),
      jobs: asset.dubbingJobs.map((job) => this.summary(job)),
    };
  }

  async create(
    organizationId: string,
    userId: string,
    videoId: string,
    dto: CreateDubDto,
  ) {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: videoId, organizationId },
      include: {
        transcripts: {
          where: { status: 'COMPLETED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!asset) throw new NotFoundException('Video not found.');
    if (!this.sarvam.enabled) {
      throw new ServiceUnavailableException(
        'Set SARVAM_API_KEY on the server to enable dubbing.',
      );
    }
    const detectedLanguage = asset.transcripts[0]?.detectedLanguage;
    if (asset.status !== 'COMPLETED' || !detectedLanguage) {
      throw new BadRequestException(
        'Complete transcription before dubbing this video.',
      );
    }
    const sourceCode = detectedLanguage.toLowerCase().split('-')[0];
    if (sourceCode === 'hinglish') {
      throw new BadRequestException('Use Corrected dubs to render a translation of a Hinglish transcript.');
    }
    const target = dto.target.trim().toLowerCase();
    const source = SOURCE_CODES[sourceCode];
    if (
      !Object.prototype.hasOwnProperty.call(SOURCE_CODES, sourceCode) ||
      !Object.prototype.hasOwnProperty.call(TARGET_LANGUAGES, target) ||
      sourceCode === target
    ) {
      throw new BadRequestException(
        'Choose a supported dubbing language different from the transcript language.',
      );
    }
    const input = {
      source,
      speakerCount: dto.speakerCount,
      consentBy: userId,
      consentAt: new Date(),
      providerId: null,
      status: 'UPLOADING',
    };
    const identity = { mediaAssetId: videoId, target };
    const where = { mediaAssetId_target: identity };
    let job: DubbingJob;
    try {
      job = await this.prisma.dubbingJob.create({
        data: { ...identity, ...input },
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const existing = await this.prisma.dubbingJob.findUniqueOrThrow({
        where,
      });
      const claim = await this.prisma.dubbingJob.updateMany({
        where: {
          id: existing.id,
          OR: [
            { status: 'FAILED' },
            {
              status: 'UPLOADING',
              updatedAt: { lt: new Date(Date.now() - UPLOAD_LEASE_MS) },
            },
          ],
        },
        data: input,
      });
      job = await this.prisma.dubbingJob.findUniqueOrThrow({ where });
      if (!claim.count) {
        if (job.status === 'STARTING' && job.providerId) {
          await this.sarvam.start(job.providerId);
          return this.summary(
            await this.prisma.dubbingJob.update({
              where,
              data: { status: 'QUEUED' },
            }),
          );
        }
        return this.summary(job);
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      DUBBING_TRANSFER_TIMEOUT,
    );
    try {
      const remote = await this.sarvam.create(
        source,
        SOURCE_CODES[target],
        dto.speakerCount,
        asset.originalFilename,
      );
      const media = await this.storage.openMedia(
        asset.originalStorageKey,
        controller.signal,
      );
      await this.sarvam.upload(
        remote.uploadUrl,
        media,
        asset.mimeType,
        controller.signal,
      );
      await this.prisma.dubbingJob.update({
        where,
        data: { providerId: remote.id, status: 'STARTING' },
      });
      await this.sarvam.start(remote.id);
      return this.summary(
        await this.prisma.dubbingJob.update({
          where,
          data: { status: 'QUEUED' },
        }),
      );
    } catch (error) {
      await this.prisma.dubbingJob.updateMany({
        where: { id: job.id, status: 'UPLOADING' },
        data: { status: 'FAILED' },
      });
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException(
        'The dubbing job could not upload or submit the original video.',
      );
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  async status(organizationId: string, videoId: string, jobId: string) {
    const job = await this.prisma.dubbingJob.findFirst({
      where: {
        id: jobId,
        mediaAssetId: videoId,
        mediaAsset: { organizationId },
      },
      include: { mediaAsset: { select: { originalStorageKey: true, storageBucket: true } } },
    });
    if (!job) throw new NotFoundException('Dubbing job not found.');
    const info = this.summary(job);
    if (!job.providerId || info.status === 'FAILED') return info;

    const remote = await this.sarvam.status(job.providerId);
    if (remote.status === 'not_started') {
      return { ...info, status: 'STARTING' };
    }
    if (['failed', 'deleted'].includes(remote.status)) {
      await this.prisma.dubbingJob.updateMany({
        where: { id: job.id, providerId: job.providerId },
        data: { status: 'FAILED' },
      });
      return { ...info, status: 'FAILED' };
    }
    if (['completed', 'partial_failure'].includes(remote.status)) {
      const exports = await this.sarvam.exports(
        job.providerId,
        SOURCE_CODES[job.target],
      );
      const cleanKey = `organizations/${organizationId}/automatic-dubs/${job.id}/${encodeURIComponent(job.providerId)}/video.mp4`;
      const downloads = exports.downloads.filter(({ format }) => format !== 'video');
      const audio = downloads.find(({ format }) => format === 'audio');
      const clean = await this.storage.headObject(cleanKey);
      if (clean.exists) {
        const { url } = await this.storage.createPresignedDownloadUrl(cleanKey);
        downloads.unshift({ format: 'video', url });
      } else if (audio) {
        this.assembleVideo(cleanKey, job.mediaAsset, audio.url);
      }
      const status = exports.pending || (audio && !clean.exists)
        ? 'EXPORTING'
        : clean.exists
          ? 'COMPLETED'
          : 'FAILED';
      await this.prisma.dubbingJob.updateMany({
        where: { id: job.id, providerId: job.providerId },
        data: { status },
      });
      return { ...info, status, downloads };
    }
    return {
      ...info,
      status: remote.status === 'in_progress' ? 'PROCESSING' : 'QUEUED',
      progress: remote.progress,
    };
  }

  private assembleVideo(
    key: string,
    asset: { originalStorageKey: string; storageBucket: string },
    audioUrl: string,
  ) {
    if (this.assembling.has(key)) return;
    this.assembling.add(key);
    void this.requestMux(key, asset, audioUrl).then(
      () => this.assembling.delete(key),
      () => { setTimeout(() => this.assembling.delete(key), 30_000).unref(); },
    );
  }

  private async requestMux(
    key: string,
    asset: { originalStorageKey: string; storageBucket: string },
    audioUrl: string,
  ) {
    const response = await fetch(
      `${this.config.getOrThrow<string>('aiEngine.url')}/internal/reviewed-dubbing/mux-automatic`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Token': this.config.getOrThrow<string>('aiEngine.internalToken'),
        },
        body: JSON.stringify({
          bucket: asset.storageBucket,
          video_key: asset.originalStorageKey,
          audio_url: audioUrl,
          output_key: key,
        }),
        signal: AbortSignal.timeout(30 * 60_000),
      },
    );
    await response.body?.cancel();
    if (!response.ok) throw new Error('Automatic dub assembly failed');
  }

  private summary(job: DubbingJob) {
    const expiredUpload =
      job.status === 'UPLOADING' &&
      job.updatedAt.getTime() < Date.now() - UPLOAD_LEASE_MS;
    return {
      id: job.id,
      target: job.target,
      status: expiredUpload ? 'FAILED' : job.status,
    };
  }
}
