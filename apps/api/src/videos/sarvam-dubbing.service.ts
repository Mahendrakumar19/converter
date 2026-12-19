import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

interface SarvamExport {
  target_language: string;
  export_type: string;
  status: string;
  download_url?: string | null;
}

const BASE_URL = 'https://api.sarvam.ai/dubbing';
const sarvamKeys = () => [
  ...new Set((process.env.SARVAM_API_KEY ?? '').split(',').map((key) => key.trim()).filter(Boolean)),
];
export const DUBBING_TRANSFER_TIMEOUT = 10 * 60_000;

@Injectable()
export class SarvamDubbingService {
  get enabled() {
    return sarvamKeys().length > 0;
  }

  async create(
    source: string,
    target: string,
    speakerCount: number,
    name: string,
  ) {
    const job = await this.request<{ job_id?: string; upload_url?: string }>(
      '/jobs',
      {
        src_lang: source,
        target_langs: [target],
        voice_cloning: true,
        disable_watermark: true,
        num_speakers: speakerCount,
        export_options: ['video', 'audio', 'srt'],
        job_name: name,
      },
    );
    if (!job.job_id || !job.upload_url) {
      throw new BadGatewayException(
        'Sarvam did not return a dubbing job and upload URL.',
      );
    }
    return { id: job.job_id, uploadUrl: job.upload_url };
  }

  async upload(
    signedUrl: string,
    media: { body: BodyInit; bytes: number },
    contentType: string,
    signal: AbortSignal,
  ) {
    const url = new URL(signedUrl);
    const sarvamS3 = url.hostname === 'saas-prod-studio-app.s3.amazonaws.com';
    const trustedHost =
      sarvamS3 ||
      url.hostname === 'api.sarvam.ai' ||
      url.hostname.endsWith('.blob.core.windows.net');
    if (
      url.protocol !== 'https:' ||
      !trustedHost ||
      url.username ||
      url.password
    ) {
      throw new BadGatewayException(
        'Sarvam returned an unexpected upload address.',
      );
    }
    const options: RequestInit & { duplex: 'half' } = {
      method: 'PUT',
      redirect: 'error',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(media.bytes),
        ...(!sarvamS3 ? { 'x-ms-blob-type': 'BlockBlob' } : {}),
      },
      body: media.body,
      duplex: 'half',
      signal,
    };
    const response = await fetch(url, options);
    await response.body?.cancel();
    if (!response.ok) {
      throw new BadGatewayException(
        `Sarvam could not receive the media (HTTP ${response.status}).`,
      );
    }
  }

  async start(jobId: string) {
    await this.request(`/jobs/${encodeURIComponent(jobId)}/start`, {});
  }

  status(jobId: string) {
    return this.request<{ status: string; progress?: number }>(
      `/jobs/${encodeURIComponent(jobId)}/live-status`,
    );
  }

  async exports(jobId: string, target: string) {
    const data = await this.request<{ exports: SarvamExport[] }>(
      `/jobs/${encodeURIComponent(jobId)}/export-status`,
    );
    const formats = new Set(['video', 'audio', 'srt']);
    const entries = (data.exports ?? []).filter(
      (item) =>
        item.target_language.toLowerCase() === target.toLowerCase() &&
        formats.has(item.export_type),
    );
    return {
      pending: [...formats].some(
        (format) =>
          !entries.some(
            (item) =>
              item.export_type === format &&
              ['completed', 'failed'].includes(item.status),
          ),
      ),
      downloads: entries.flatMap((item) =>
        item.status === 'completed' && item.download_url?.startsWith('https://')
          ? [{ format: item.export_type, url: item.download_url }]
          : [],
      ),
    };
  }

  private async request<T>(
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const keys = sarvamKeys();
    if (!keys.length) {
      throw new ServiceUnavailableException(
        'Set SARVAM_API_KEY on the server to enable dubbing.',
      );
    }
    try {
      const send = (key: string) => fetch(`${BASE_URL}${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          'api-subscription-key': key,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(25_000),
      });
      let response = await send(keys[0]);
      const fallbackStatuses = path === '/jobs' ? [401, 402, 403, 429] : [401, 403, 404];
      for (const key of keys.slice(1)) {
        if (!fallbackStatuses.includes(response.status)) break;
        await response.body?.cancel();
        response = await send(key);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new BadGatewayException(
          `Sarvam dubbing returned HTTP ${response.status}.`,
        );
      }
      const payload = (await response.json()) as { data?: T };
      if (!payload.data) {
        throw new BadGatewayException(
          'Sarvam returned an invalid dubbing response.',
        );
      }
      return payload.data;
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException(
        'The Sarvam dubbing service could not be reached.',
      );
    }
  }
}
