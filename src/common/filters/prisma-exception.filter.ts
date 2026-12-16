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

interface MappedError {
  statusCode: HttpStatus;
  error: string;
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractPgCode(meta: Record<string, unknown> | undefined): string {
  if (!meta) {
    return '';
  }

  if (typeof meta.code === 'string' && meta.code.length > 0) {
    return meta.code;
  }

  const adapterError = meta.driverAdapterError;
  if (isRecord(adapterError) && isRecord(adapterError.cause)) {
    const { originalCode, code } = adapterError.cause;
    if (typeof originalCode === 'string' && originalCode.length > 0) {
      return originalCode;
    }
    if (typeof code === 'string' && code.length > 0) {
      return code;
    }
  }

  return '';
}

function mapPgCode(pgCode: string): MappedError | null {
  switch (pgCode) {
    case '23505':
      return {
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'Unique constraint violation',
      };
    case '23001':
      return {
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        message:
          'Cannot modify or delete record because it is referenced by other records',
      };
    case '40001':
    case '40P01':
      return {
        statusCode: HttpStatus.CONFLICT,
        error: 'Conflict',
        message: 'Concurrent transaction conflict; please retry',
      };
    case '23514':
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Database check constraint violation',
      };
    case '23503':
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Referenced entity does not exist or violates relation rules',
      };
    case '23502':
    case '22001':
    case '22003':
    case '22P02':
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        error: 'Bad Request',
        message: 'Invalid database input value',
      };
    case '53300':
      return {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        error: 'Service Unavailable',
        message: 'Database is temporarily busy; please retry',
      };
    default:
      return null;
  }
}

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

    const mapped = this.mapException(exception);

    if (mapped.statusCode === HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        {
          msg: 'Unhandled Prisma error',
          code: exception.code,
          meta: exception.meta,
        },
        exception.stack,
      );
    } else if (mapped.statusCode === HttpStatus.SERVICE_UNAVAILABLE) {
      this.logger.warn({
        msg: 'Transient Prisma database availability error',
        code: exception.code,
        requestId,
      });
    }

    response.status(mapped.statusCode).json({
      statusCode: mapped.statusCode,
      error: mapped.error,
      message: mapped.message,
      requestId,
      timestamp: new Date().toISOString(),
    });
  }

  private mapException(
    exception: Prisma.PrismaClientKnownRequestError,
  ): MappedError {
    const pgCode = extractPgCode(exception.meta);

    switch (exception.code) {
      case 'P2002':
        return {
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'A record with the provided unique value already exists',
        };
      case 'P2003':
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message:
            'Referenced entity does not exist or violates relation rules',
        };
      case 'P2014':
        return {
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message:
            'Cannot modify or delete record because it is referenced by other records',
        };
      case 'P2004':
        return (
          mapPgCode(pgCode) ?? {
            statusCode: HttpStatus.BAD_REQUEST,
            error: 'Bad Request',
            message: 'Database constraint violation',
          }
        );
      case 'P2000':
      case 'P2007':
      case 'P2011':
      case 'P2020':
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          error: 'Bad Request',
          message: 'Invalid database input value',
        };
      case 'P2025':
        return {
          statusCode: HttpStatus.NOT_FOUND,
          error: 'Not Found',
          message: 'Requested record was not found',
        };
      case 'P2034':
        return {
          statusCode: HttpStatus.CONFLICT,
          error: 'Conflict',
          message: 'Concurrent transaction conflict; please retry',
        };
      case 'P2024':
      case 'P2028':
        return {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          error: 'Service Unavailable',
          message: 'Database is temporarily busy; please retry',
        };
      case 'P2010':
        return (
          mapPgCode(pgCode) ?? {
            statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
            error: 'Internal Server Error',
            message: 'Internal database error',
          }
        );
      default: {
        const fromPg = mapPgCode(pgCode);
        if (fromPg) {
          return fromPg;
        }
        return {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          error: 'Internal Server Error',
          message: 'Internal database error',
        };
      }
    }
  }
}
