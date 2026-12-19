export interface AppConfig {
  nodeEnv: string;
  port: number;
  corsOrigins: string[];
  databaseUrl: string;
  jwt: {
    accessSecret: string;
    accessTtl: string;
    refreshSecret: string;
    refreshTtlDays: number;
  };
  security: {
    lockoutThreshold: number;
    lockoutMinutes: number;
    authTokenTtlMinutes: number;
    exposeDevTokens: boolean;
  };
  throttle: {
    ttlMs: number;
    limit: number;
  };
  redis: {
    host: string;
    port: number;
    password?: string;
  };
  s3: {
    endpoint: string;
    publicEndpoint: string;
    region: string;
    bucket: string;
    accessKey: string;
    secretKey: string;
    forcePathStyle: boolean;
    presignExpirySeconds: number;
  };
  media: {
    maxUploadSizeBytes: number;
    allowedExtensions: string[];
    allowedMimeTypes: string[];
  };
  aiEngine: {
    url: string;
    internalToken: string;
    timeoutMs: number;
    transcriptionTimeoutMs: number;
    translationTimeoutMs: number;
  };
  translation: {
    provider: string;
    model: string;
    workerConcurrency: number;
  };
}

export default (): AppConfig => {
  const s3Endpoint = process.env.S3_ENDPOINT ?? 'http://localhost:9000';
  const maxUploadMb = parseInt(process.env.MAX_UPLOAD_SIZE_MB ?? '2048', 10);

  const nodeEnv = process.env.NODE_ENV ?? 'development';

  return {
    nodeEnv,
    port: parseInt(process.env.API_PORT ?? process.env.PORT ?? '4000', 10),
    corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    databaseUrl:
      process.env.DATABASE_URL ??
      'postgresql://loc_user:loc_dev_password_change_me@localhost:5432/video_localization?schema=public',
    jwt: {
      accessSecret:
        process.env.JWT_ACCESS_SECRET ??
        'replace-with-32-plus-char-random-access-secret',
      accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
      refreshSecret:
        process.env.JWT_REFRESH_SECRET ??
        'replace-with-32-plus-char-random-refresh-secret',
      refreshTtlDays: parseInt(process.env.JWT_REFRESH_TTL_DAYS ?? '7', 10),
    },
    security: {
      lockoutThreshold: parseInt(process.env.AUTH_LOCKOUT_THRESHOLD ?? '5', 10),
      lockoutMinutes: parseInt(process.env.AUTH_LOCKOUT_MINUTES ?? '15', 10),
      authTokenTtlMinutes: parseInt(
        process.env.AUTH_TOKEN_TTL_MINUTES ?? '30',
        10,
      ),
      exposeDevTokens:
        nodeEnv !== 'production' &&
        (process.env.AUTH_EXPOSE_DEV_TOKENS ?? 'false') === 'true',
    },
    throttle: {
      ttlMs: parseInt(process.env.THROTTLE_TTL_SECONDS ?? '60', 10) * 1000,
      limit: parseInt(process.env.THROTTLE_LIMIT ?? '100', 10),
    },
    redis: {
      host: process.env.REDIS_HOST ?? 'localhost',
      port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
      password: process.env.REDIS_PASSWORD || undefined,
    },
    s3: {
      endpoint: s3Endpoint,
      publicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? s3Endpoint,
      region: process.env.S3_REGION ?? 'us-east-1',
      bucket: process.env.S3_BUCKET ?? 'localization-media',
      accessKey: process.env.S3_ACCESS_KEY ?? 'minioadmin',
      secretKey: process.env.S3_SECRET_KEY ?? 'minioadmin_change_me',
      forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? 'true') === 'true',
      presignExpirySeconds: parseInt(
        process.env.S3_PRESIGN_EXPIRY_SECONDS ?? '900',
        10,
      ),
    },
    media: {
      maxUploadSizeBytes: maxUploadMb * 1024 * 1024,
      allowedExtensions: (process.env.ALLOWED_VIDEO_EXTENSIONS ?? 'mp4,mov,mkv')
        .split(',')
        .map((ext) => ext.trim().toLowerCase())
        .filter(Boolean),
      allowedMimeTypes: [
        'video/mp4',
        'video/quicktime',
        'video/x-matroska',
        'application/octet-stream',
      ],
    },
    aiEngine: {
      url: (process.env.AI_ENGINE_URL ?? 'http://localhost:8000').replace(
        /\/$/,
        '',
      ),
      internalToken: process.env.AI_ENGINE_INTERNAL_TOKEN ?? '',
      timeoutMs: parseInt(process.env.AI_ENGINE_TIMEOUT_MS ?? '300000', 10),
      transcriptionTimeoutMs: parseInt(
        process.env.TRANSCRIPTION_TIMEOUT_SECONDS ?? '1800',
        10,
      ) * 1000,
      translationTimeoutMs: Math.max(
        600000,
        parseInt(process.env.TRANSLATION_TIMEOUT_SECONDS ?? '300', 10) * 1000 * 3,
      ),
    },
    translation: {
      provider: process.env.TRANSLATION_PROVIDER?.trim().toLowerCase() || 'ollama',
      model:
        process.env.TRANSLATION_PROVIDER?.trim().toLowerCase() === 'sarvam'
          ? 'sarvam-translate:v1'
          : process.env.TRANSLATION_MODEL ?? 'qwen2.5:3b',
      workerConcurrency: parseInt(
        process.env.TRANSLATION_WORKER_CONCURRENCY ?? '2',
        10,
      ),
    },
  };
};
