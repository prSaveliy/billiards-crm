import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly appUrl: string;

  constructor(configService: ConfigService) {
    const host = configService.get<string>('SMTP_HOST', 'localhost');
    const port = configService.get<number>('SMTP_PORT', 1025);
    const user = configService.get<string>('SMTP_USER', '');
    const pass = configService.get<string>('SMTP_PASS', '');

    this.from = configService.get<string>(
      'SMTP_FROM',
      'noreply@billiard-crm.local',
    );
    this.appUrl = configService.get<string>('APP_URL', 'http://localhost:3000');

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
  }

  async sendVerificationEmail(to: string, token: string): Promise<void> {
    const verifyUrl = `${this.appUrl}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
    await this.sendMail(
      to,
      'Verify your Billiard CRM account',
      `Welcome to Billiard CRM!\n\nVerify your email using this token:\n${token}\n\nOr open: ${verifyUrl}\n\nThis token expires in 24 hours.`,
    );
  }

  async sendPasswordResetEmail(to: string, token: string): Promise<void> {
    await this.sendMail(
      to,
      'Reset your Billiard CRM password',
      `A password reset was requested for your account.\n\nUse this reset token:\n${token}\n\nThis token expires in 1 hour. If you did not request this, you can safely ignore this email.`,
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
    await this.sendMail(
      to,
      `Payment confirmed: ${tournamentName}`,
      `Your entry payment for "${tournamentName}" is now marked as ${status}. See you at the tables!`,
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
    this.logger.log({ to, subject }, 'Email dispatched');
  }
}
