import {
  ArgumentsHost,
  BadRequestException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let statusMock: jest.Mock;
  let jsonMock: jest.Mock;
  let host: ArgumentsHost;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    filter = new AllExceptionsFilter();
    jsonMock = jest.fn();
    statusMock = jest.fn().mockReturnValue({ json: jsonMock });
    host = {
      switchToHttp: () => ({
        getRequest: () => ({ id: 'req-123' }),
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

  it('formats HttpException into consistent error envelope with requestId and timestamp', () => {
    filter.catch(new BadRequestException(['email must be an email']), host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    const payload = (
      jsonMock.mock.calls as Array<[Record<string, unknown>]>
    )[0][0];
    expect(payload).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: ['email must be an email'],
      requestId: 'req-123',
      timestamp: expect.any(String) as unknown,
    });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('returns 500 and logs unexpected errors', () => {
    filter.catch(new Error('boom'), host);

    expect(statusMock).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    const payload = (
      jsonMock.mock.calls as Array<[Record<string, unknown>]>
    )[0][0];
    expect(payload.statusCode).toBe(500);
    expect(payload.error).toBe('Internal Server Error');
    expect(payload.message).toBe('Internal server error');
    expect(payload.requestId).toBe('req-123');
    expect(typeof payload.timestamp).toBe('string');
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
