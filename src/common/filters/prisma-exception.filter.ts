import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../../generated/prisma/client';

type RequestWithId = Request & { id?: string | number };

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(
    exception: Prisma.PrismaClientKnownRequestError,
    host: ArgumentsHost,
  ): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<RequestWithId>();
    const response = ctx.getResponse<Response>();
    const requestId =
      request?.id !== undefined
        ? String(request.id)
        : (response.getHeader?.('X-Request-Id')?.toString() ?? null);

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal database error';
    let error = 'Internal Server Error';

    switch (exception.code) {
      case 'P2002': {
        statusCode = HttpStatus.CONFLICT;
        error = 'Conflict';
        message = 'A record with the provided unique value already exists';
        break;
      }
      case 'P2003': {
        statusCode = HttpStatus.BAD_REQUEST;
        error = 'Bad Request';
        message = 'Referenced entity does not exist or violates relation rules';
        break;
      }
      case 'P2025': {
        statusCode = HttpStatus.NOT_FOUND;
        error = 'Not Found';
        message = 'Requested record was not found';
        break;
      }
      case 'P2010': {
        const pgCode =
          typeof exception.meta?.code === 'string' ? exception.meta.code : '';
        if (pgCode === '23505') {
          statusCode = HttpStatus.CONFLICT;
          error = 'Conflict';
          message = 'Unique constraint violation';
        } else if (pgCode === '23514' || pgCode === '23503') {
          statusCode = HttpStatus.BAD_REQUEST;
          error = 'Bad Request';
          message = 'Database constraint violation';
        }
        break;
      }
      default:
        break;
    }

    if (statusCode === HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        {
          msg: 'Unhandled Prisma error',
          code: exception.code,
          meta: exception.meta,
        },
        exception.stack,
      );
    }

    response.status(statusCode).json({
      statusCode,
      error,
      message,
      requestId,
      timestamp: new Date().toISOString(),
    });
  }
}
