import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { StructuredExceptionFilter } from './common/filters/http-exception.filter';

export function validateProductionSecrets(configService: ConfigService): void {
  const nodeEnv = configService.get<string>('nodeEnv', 'development');
  if (nodeEnv !== 'production') {
    return;
  }

  const jwtSecret = configService.get<string>('jwt.accessSecret', '');
  const refreshSecret = configService.get<string>('jwt.refreshSecret', '');
  const internalToken = configService.get<string>('aiEngine.internalToken', '');
  const s3Secret = configService.get<string>('s3.secretKey', '');

  const invalid: string[] = [];
  if (!jwtSecret || jwtSecret.startsWith('replace-with-') || jwtSecret.length < 24) {
    invalid.push('JWT_ACCESS_SECRET');
  }
  if (!refreshSecret || refreshSecret.startsWith('replace-with-') || refreshSecret.length < 24) {
    invalid.push('JWT_REFRESH_SECRET');
  }
  if (!internalToken || internalToken.startsWith('replace-with-') || internalToken.length < 16) {
    invalid.push('AI_ENGINE_INTERNAL_TOKEN');
  }
  if (!s3Secret || s3Secret === 'minioadmin_change_me') {
    invalid.push('S3_SECRET_KEY');
  }

  if (invalid.length > 0) {
    throw new Error(
      `Refusing startup in NODE_ENV=production due to missing or default secrets: ${invalid.join(', ')}`,
    );
  }
}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  validateProductionSecrets(configService);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: true, limit: '1mb' }));

  app.setGlobalPrefix('api/v1');

  app.enableCors({
    origin: configService.get<string[]>('corsOrigins', ['http://localhost:3000']),
    credentials: true,
    exposedHeaders: ['X-Request-ID', 'Content-Disposition'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new StructuredExceptionFilter());

  const nodeEnv = configService.get<string>('nodeEnv', 'development');
  const swaggerEnabled =
    nodeEnv !== 'production' || process.env.SWAGGER_ENABLED === 'true';

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Enterprise Video Localization API')
      .setDescription(
        'REST API for multi-tenant AI video localization, dubbing, transcription, translation review, glossary, and usage analytics.',
      )
      .setVersion('1.1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = configService.get<number>('port', 4000);
  await app.listen(port);
}

void bootstrap();
