export const EMAIL_QUEUE = 'email';

export type EmailJobName =
  | 'verify-email'
  | 'reset-password'
  | 'tournament-registration'
  | 'payment-confirmation';

export interface VerifyEmailJobData {
  to: string;
  token: string;
}

export interface ResetPasswordJobData {
  to: string;
  token: string;
}

export interface TournamentRegistrationJobData {
  to: string;
  tournamentName: string;
}

export interface PaymentConfirmationJobData {
  to: string;
  tournamentName: string;
  status: string;
}

export type EmailJobData =
  | VerifyEmailJobData
  | ResetPasswordJobData
  | TournamentRegistrationJobData
  | PaymentConfirmationJobData;
