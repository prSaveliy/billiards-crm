import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';
import { appConfig, mailerConfig } from '../config';

export const SMTP_CONNECTION_TIMEOUT_MS = 5_000;
export const SMTP_GREETING_TIMEOUT_MS = 5_000;
export const SMTP_SOCKET_TIMEOUT_MS = 10_000;

export function maskEmail(email: string): string {
  const atIndex = email.indexOf('@');
  if (atIndex <= 0) {
    return '***';
  }
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  return `${local[0]}***@${domain}`;
}

@Injectable()
export class MailerService implements OnModuleDestroy {
  private readonly logger = new Logger(MailerService.name);
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly frontendUrl: string;

  constructor(
    @Inject(mailerConfig.KEY)
    smtp: ConfigType<typeof mailerConfig>,
    @Inject(appConfig.KEY)
    app: ConfigType<typeof appConfig>,
  ) {
    this.from = smtp.from;
    this.frontendUrl = app.frontendUrl.replace(/\/+$/, '');

    this.transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.port === 465,
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      ...(smtp.user && smtp.pass
        ? { auth: { user: smtp.user, pass: smtp.pass } }
        : {}),
    });
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }

  async sendVerificationEmail(to: string, token: string): Promise<void> {
    const verifyUrl = `${this.frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await this.sendMail(
      to,
      'Verify your Billiard CRM account',
      `Welcome to Billiard CRM!\n\nVerify your email using this token:\n${token}\n\nOr open: ${verifyUrl}\n\nThis token expires in 24 hours.`,
    );
  }

  async sendPasswordResetEmail(to: string, token: string): Promise<void> {
    const resetUrl = `${this.frontendUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await this.sendMail(
      to,
      'Reset your Billiard CRM password',
      `A password reset was requested for your account.\n\nUse this reset token:\n${token}\n\nOr open: ${resetUrl}\n\nThis token expires in 1 hour. If you did not request this, you can safely ignore this email.`,
    );
  }

  async sendTournamentRegistrationEmail(
    to: string,
    tournamentName: string,
  ): Promise<void> {
    await this.sendMail(
      to,
      `Registration received: ${tournamentName}`,
      `Your registration for "${tournamentName}" has been recorded with status PENDING. You will receive another email once payment is confirmed.`,
    );
  }

  async sendPaymentConfirmationEmail(
    to: string,
    tournamentName: string,
    status: string,
  ): Promise<void> {
    if (status === 'REFUNDED') {
      await this.sendMail(
        to,
        `Payment refunded: ${tournamentName}`,
        `Your entry payment for "${tournamentName}" has been refunded. If you still wish to participate and spots are available, you may register again.`,
      );
      return;
    }

    await this.sendMail(
      to,
      `Payment confirmed: ${tournamentName}`,
      `Your entry payment for "${tournamentName}" is now marked as ${status}. See you at the tables!`,
    );
  }

  async sendSessionExpiredEmail(
    to: string,
    tournamentName: string,
  ): Promise<void> {
    await this.sendMail(
      to,
      `Registration hold expired: ${tournamentName}`,
      `Your payment hold for "${tournamentName}" has expired and the seat has been released. If spots are still open, you can start a new registration.`,
    );
  }

  private async sendMail(
    to: string,
    subject: string,
    text: string,
  ): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to,
      subject,
      text,
    });
    this.logger.log({ msg: 'Email dispatched', to: maskEmail(to), subject });
  }
}
