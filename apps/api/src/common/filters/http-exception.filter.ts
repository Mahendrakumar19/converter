import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';

/**
 * Formats all HTTP and unhandled exceptions into the platform's
 * structured API error contract without leaking internal traces or credentials.
 */
@Catch()
export class StructuredExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : null;

    const isProd = process.env.NODE_ENV === 'production';
    let message =
      status >= 500 && isProd ? 'Internal server error' : 'Internal server error';
    let errorCode = 'INTERNAL_ERROR';

    if (typeof exceptionResponse === 'string') {
      message = status >= 500 && isProd ? 'Internal server error' : exceptionResponse;
      if (status === HttpStatus.TOO_MANY_REQUESTS) {
        errorCode = 'RATE_LIMIT_EXCEEDED';
      } else if (status === HttpStatus.BAD_REQUEST) {
        errorCode = 'VALIDATION_ERROR';
      } else if (status === HttpStatus.NOT_FOUND) {
        errorCode = 'NOT_FOUND';
      } else if (status === HttpStatus.UNAUTHORIZED) {
        errorCode = 'UNAUTHORIZED';
      } else if (status === HttpStatus.FORBIDDEN) {
        errorCode = 'FORBIDDEN';
      }
    } else if (exceptionResponse && typeof exceptionResponse === 'object') {
      const payload = exceptionResponse as Record<string, unknown>;
      if (!(status >= 500 && isProd)) {
        if (Array.isArray(payload.message)) {
          message = payload.message.join('; ');
        } else if (typeof payload.message === 'string') {
          message = payload.message;
        }
      }
      if (typeof payload.errorCode === 'string') {
        errorCode = payload.errorCode;
      } else if (status === HttpStatus.BAD_REQUEST) {
        errorCode = 'VALIDATION_ERROR';
      } else if (status === HttpStatus.NOT_FOUND) {
        errorCode = 'NOT_FOUND';
      } else if (status === HttpStatus.UNAUTHORIZED) {
        errorCode = 'UNAUTHORIZED';
      } else if (status === HttpStatus.FORBIDDEN) {
        errorCode = 'FORBIDDEN';
      } else if (status === HttpStatus.TOO_MANY_REQUESTS) {
        errorCode = 'RATE_LIMIT_EXCEEDED';
      }
    } else if (!isProd && exception instanceof Error && status >= 500) {
      message = exception.message || 'Internal server error';
    }

    const requestIdHeader = request.headers['x-request-id'];
    const requestId =
      typeof requestIdHeader === 'string' && requestIdHeader.length > 0
        ? requestIdHeader
        : `req_${randomUUID()}`;

    if (status >= 500 && process.env.NODE_ENV !== 'test') {
      const logPayload = {
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'api',
        requestId,
        statusCode: status,
        errorCode,
        path: request.url.split('?')[0],
        error:
          exception instanceof Error
            ? isProd
              ? exception.name
              : `${exception.name}: ${exception.message}`
            : 'UnknownError',
      };
      process.stderr.write(JSON.stringify(logPayload) + '\n');
    }

    response.setHeader('X-Request-ID', requestId);
    response.status(status).json({
      statusCode: status,
      errorCode,
      message,
      path: request.url.split('?')[0],
      requestId,
      timestamp: new Date().toISOString(),
    });
  }
}
