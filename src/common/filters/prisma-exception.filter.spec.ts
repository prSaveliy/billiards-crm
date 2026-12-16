import { ArgumentsHost, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaExceptionFilter } from './prisma-exception.filter';

describe('PrismaExceptionFilter', () => {
  let filter: PrismaExceptionFilter;
  let statusMock: jest.Mock;
  let jsonMock: jest.Mock;
  let host: ArgumentsHost;
  let errorSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    filter = new PrismaExceptionFilter();
    jsonMock = jest.fn();
    statusMock = jest.fn().mockReturnValue({ json: jsonMock });
    host = {
      switchToHttp: () => ({
        getRequest: () => ({ id: 'req-1' }),
        getResponse: () => ({ status: statusMock }),
      }),
    } as unknown as ArgumentsHost;
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  const makePrismaError = (
    code: string,
    meta?: Record<string, unknown>,
  ): Prisma.PrismaClientKnownRequestError =>
    new Prisma.PrismaClientKnownRequestError('Prisma error', {
      code,
      clientVersion: '7.10.1',
      meta,
    });

  it('maps P2002 to 409 Conflict without logging error', () => {
    filter.catch(makePrismaError('P2002'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2003 to 400 Bad Request without logging error', () => {
    filter.catch(makePrismaError('P2003'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2014 to 409 Conflict without logging error', () => {
    filter.catch(makePrismaError('P2014'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2004 and adapter-pg 23514 CHECK constraint violation to 400 Bad Request', () => {
    filter.catch(
      makePrismaError('P2004', {
        driverAdapterError: { cause: { originalCode: '23514' } },
      }),
      host,
    );
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Database check constraint violation',
      }),
    );
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2000, P2007, P2011, and P2020 input/column errors to 400 Bad Request', () => {
    for (const code of ['P2000', 'P2007', 'P2011', 'P2020']) {
      filter.catch(makePrismaError(code), host);
      expect(statusMock).toHaveBeenLastCalledWith(HttpStatus.BAD_REQUEST);
    }
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2025 to 404 Not Found without logging error', () => {
    filter.catch(makePrismaError('P2025'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2034 write conflict / deadlock to 409 Conflict without logging error', () => {
    filter.catch(makePrismaError('P2034'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2024 and P2028 timeouts to 503 Service Unavailable and logs warning', () => {
    for (const code of ['P2024', 'P2028']) {
      filter.catch(makePrismaError(code), host);
      expect(statusMock).toHaveBeenLastCalledWith(
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2010 with PG 23505, 23001, 40001, and 40P01 to 409 Conflict', () => {
    for (const pgCode of ['23505', '23001', '40001', '40P01']) {
      filter.catch(makePrismaError('P2010', { code: pgCode }), host);
      expect(statusMock).toHaveBeenLastCalledWith(HttpStatus.CONFLICT);
    }
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2010 with PG 23514, 23503, 23502, 22001, 22003, and 22P02 to 400 Bad Request', () => {
    for (const pgCode of [
      '23514',
      '23503',
      '23502',
      '22001',
      '22003',
      '22P02',
    ]) {
      filter.catch(makePrismaError('P2010', { code: pgCode }), host);
      expect(statusMock).toHaveBeenLastCalledWith(HttpStatus.BAD_REQUEST);
    }
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps PG 53300 via driverAdapterError.cause.code to 503 Service Unavailable', () => {
    filter.catch(
      makePrismaError('P2010', {
        driverAdapterError: { cause: { code: '53300' } },
      }),
      host,
    );
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2010 with unrecognised PG code to 500 and logs error', () => {
    filter.catch(makePrismaError('P2010', { code: '42P01' }), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(errorSpy).toHaveBeenCalledWith(
      {
        msg: 'Unhandled Prisma error',
        code: 'P2010',
        meta: { code: '42P01' },
      },
      expect.any(String),
    );
  });

  it('maps unknown Prisma code to 500 and logs error', () => {
    filter.catch(makePrismaError('P2099'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(errorSpy).toHaveBeenCalledWith(
      {
        msg: 'Unhandled Prisma error',
        code: 'P2099',
        meta: undefined,
      },
      expect.any(String),
    );
  });
});
