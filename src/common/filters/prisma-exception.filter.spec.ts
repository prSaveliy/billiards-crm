import { ArgumentsHost, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaExceptionFilter } from './prisma-exception.filter';

describe('PrismaExceptionFilter', () => {
  let filter: PrismaExceptionFilter;
  let statusMock: jest.Mock;
  let jsonMock: jest.Mock;
  let host: ArgumentsHost;
  let errorSpy: jest.SpyInstance;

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
  });

  afterEach(() => {
    errorSpy.mockRestore();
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

  it('maps P2025 to 404 Not Found without logging error', () => {
    filter.catch(makePrismaError('P2025'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2010 with PG 23505 to 409 Conflict without logging error', () => {
    filter.catch(makePrismaError('P2010', { code: '23505' }), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2010 with PG 23514 and 23503 to 400 Bad Request without logging error', () => {
    filter.catch(makePrismaError('P2010', { code: '23514' }), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    filter.catch(makePrismaError('P2010', { code: '23503' }), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('maps P2010 with unrecognised PG code to 500 and logs error', () => {
    filter.catch(makePrismaError('P2010', { code: '40P01' }), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(errorSpy).toHaveBeenCalledWith(
      {
        msg: 'Unhandled Prisma error',
        code: 'P2010',
        meta: { code: '40P01' },
      },
      expect.any(String),
    );
  });

  it('maps unknown Prisma code to 500 and logs error', () => {
    filter.catch(makePrismaError('P2024'), host);
    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(errorSpy).toHaveBeenCalledWith(
      {
        msg: 'Unhandled Prisma error',
        code: 'P2024',
        meta: undefined,
      },
      expect.any(String),
    );
  });
});
