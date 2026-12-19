import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly client: S3Client;
  private readonly signingClient: S3Client;
  private readonly bucket: string;
  private readonly expiresIn: number;

  constructor(config: ConfigService) {
    const clientConfig = {
      region: config.getOrThrow<string>('s3.region'),
      forcePathStyle: config.getOrThrow<boolean>('s3.forcePathStyle'),
      credentials: {
        accessKeyId: config.getOrThrow<string>('s3.accessKey'),
        secretAccessKey: config.getOrThrow<string>('s3.secretKey'),
      },
    };
    this.client = new S3Client({
      ...clientConfig,
      endpoint: config.getOrThrow<string>('s3.endpoint'),
    });
    this.signingClient = new S3Client({
      ...clientConfig,
      endpoint: config.getOrThrow<string>('s3.publicEndpoint'),
    });
    this.bucket = config.getOrThrow<string>('s3.bucket');
    this.expiresIn = config.getOrThrow<number>('s3.presignExpirySeconds');
  }

  onModuleDestroy(): void {
    this.client.destroy();
    this.signingClient.destroy();
  }

  getBucketName(): string {
    return this.bucket;
  }

  buildOriginalVideoKey(
    organizationId: string,
    projectId: string,
    extension: string,
  ) {
    const storedFilename = `${randomUUID()}.${extension}`;
    return {
      storedFilename,
      objectKey: `organizations/${organizationId}/projects/${projectId}/originals/${storedFilename}`,
    };
  }

  buildExtractedAudioKey(
    organizationId: string,
    projectId: string,
    mediaAssetId: string,
  ) {
    return `organizations/${organizationId}/projects/${projectId}/extracted-audio/${mediaAssetId}-processing.wav`;
  }

  async createPresignedUploadUrl(key: string, contentType: string) {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const url = await getSignedUrl(this.signingClient, command, {
      expiresIn: this.expiresIn,
    });
    return { url, expiresIn: this.expiresIn };
  }

  async createPresignedDownloadUrl(key: string, filename?: string) {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: filename ? `attachment; filename="${filename}"` : undefined,
    });
    const url = await getSignedUrl(this.signingClient, command, {
      expiresIn: this.expiresIn,
    });
    return { url, expiresIn: this.expiresIn };
  }

  async headObject(
    key: string,
  ): Promise<{ exists: boolean; contentLength?: number }> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return { exists: true, contentLength: result.ContentLength };
    } catch (error) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        return { exists: false };
      }
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  async openMedia(key: string, signal: AbortSignal) {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { abortSignal: signal },
    );
    if (!response.Body || !response.ContentLength) {
      throw new Error('The original media is empty.');
    }
    return {
      body: response.Body.transformToWebStream(),
      bytes: response.ContentLength,
    };
  }

  async checkHealth() {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }), {
        abortSignal: AbortSignal.timeout(3_000),
      });
      return { ok: true, detail: 'Storage bucket is reachable' };
    } catch {
      return { ok: false, detail: 'Storage bucket is unreachable' };
    }
  }
}
