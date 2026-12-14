import { Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import nodemailer from 'nodemailer';
import type { appConfig, mailerConfig } from '../config';
import {
  MailerService,
  maskEmail,
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_GREETING_TIMEOUT_MS,
  SMTP_SOCKET_TIMEOUT_MS,
} from './mailer.service';

jest.mock('nodemailer', () => ({
  __esModule: true,
  default: {
    createTransport: jest.fn(),
  },
}));

describe('MailerService', () => {
  const sendMailMock = jest.fn();
  const closeMock = jest.fn();
  let service: MailerService;

  const smtpCfg: ConfigType<typeof mailerConfig> = {
    host: 'mailpit',
    port: 1025,
    user: '',
    pass: '',
    from: 'noreply@billiard-crm.local',
  };

  const appCfg: ConfigType<typeof appConfig> = {
    nodeEnv: 'test',
    port: 3001,
    appUrl: 'http://localhost:3001',
    frontendUrl: 'https://app.billiard-crm.example/',
    corsOrigins: ['http://localhost:5173'],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    sendMailMock.mockResolvedValue({});
    (nodemailer.createTransport as jest.Mock).mockReturnValue({
      sendMail: sendMailMock,
      close: closeMock,
    });
    service = new MailerService(smtpCfg, appCfg);
  });

  it('configures SMTP transport with explicit connection, greeting, and socket timeouts', () => {
    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'mailpit',
        port: 1025,
        secure: false,
        connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
        greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
        socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      }),
    );
  });

  it('points verification link to FRONTEND_URL and masks email in logs', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    await service.sendVerificationEmail('player@club.local', 'tok-123');

    const firstCall = (
      sendMailMock.mock.calls as Array<[{ to: string; text: string }]>
    )[0][0];
    expect(firstCall.to).toBe('player@club.local');
    expect(firstCall.text).toContain(
      'https://app.billiard-crm.example/verify-email?token=tok-123',
    );
    expect(firstCall.text).toContain('tok-123');
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'Email dispatched',
        to: 'p***@club.local',
      }),
    );
    logSpy.mockRestore();
  });

  it('points password reset link to FRONTEND_URL while keeping raw token in text', async () => {
    await service.sendPasswordResetEmail('player@club.local', 'reset-456');

    const firstCall = (
      sendMailMock.mock.calls as Array<[{ to: string; text: string }]>
    )[0][0];
    expect(firstCall.text).toContain(
      'https://app.billiard-crm.example/reset-password?token=reset-456',
    );
    expect(firstCall.text).toContain('reset-456');
  });

  it('masks email addresses safely', () => {
    expect(maskEmail('palamar@club.local')).toBe('p***@club.local');
    expect(maskEmail('a@b.io')).toBe('a***@b.io');
    expect(maskEmail('invalid')).toBe('***');
  });
});
