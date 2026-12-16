import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'crypto';

export interface RequestWithContext extends Request {
  requestId?: string;
  user?: {
    userId?: string;
    organizationId?: string;
  };
}

const SENSITIVE_QUERY_KEYS = /token|secret|password|key|signature|amz/i;

function sanitizePath(rawUrl: string): string {
  const [pathname, query] = rawUrl.split('?');
  if (!query) return pathname;
  const filtered = query
    .split('&')
    .map((pair) => {
      const [k, v] = pair.split('=');
      if (SENSITIVE_QUERY_KEYS.test(k || '')) {
        return `${k}=[REDACTED]`;
      }
      return v !== undefined ? `${k}=${v}` : k;
    })
    .join('&');
  return `${pathname}?${filtered}`;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    const incoming = req.headers['x-request-id'];
    const requestId =
      typeof incoming === 'string' && incoming.trim().length > 0
        ? incoming.trim().slice(0, 128)
        : `req_${randomUUID()}`;

    req.requestId = requestId;
    req.headers['x-request-id'] = requestId;
    res.setHeader('X-Request-ID', requestId);

    const startedAt = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      const logEntry = {
        timestamp: new Date().toISOString(),
        level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        service: 'api',
        requestId,
        method: req.method,
        path: sanitizePath(req.originalUrl || req.url),
        statusCode: res.statusCode,
        durationMs,
        organizationId: req.user?.organizationId ?? null,
        userId: req.user?.userId ?? null,
      };
      if (process.env.NODE_ENV !== 'test') {
        process.stdout.write(JSON.stringify(logEntry) + '\n');
      }
    });

    next();
  }
}
