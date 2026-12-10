import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Transporter } from 'nodemailer';
import { DEFAULT_MAIL_FROM, Env } from '../../config/env.schema';
import type { Locale } from '../../generated/prisma/client.js';
import {
  buildLink,
  MailMessage,
  resetPasswordMessage,
  verifyEmailMessage,
} from './mail.templates';

/** DI token for the nodemailer transport; tests replace it with an in-memory one. */
export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

export interface MailRecipient {
  email: string;
  name: string;
  locale: Locale;
}

@Injectable()
export class MailService {
  private readonly appUrl: string;
  private readonly from: string;

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly transport: Transporter,
    config: ConfigService<Env, true>,
  ) {
    this.appUrl = config.get('APP_URL', { infer: true });
    this.from = config.get('MAIL_FROM', { infer: true }) ?? DEFAULT_MAIL_FROM;
  }

  sendVerifyEmail(to: MailRecipient, token: string): Promise<void> {
    const url = buildLink(this.appUrl, to.locale, 'verify-email', token);
    return this.send(verifyEmailMessage(to.locale, to.email, to.name, url));
  }

  sendPasswordReset(to: MailRecipient, token: string): Promise<void> {
    const url = buildLink(this.appUrl, to.locale, 'reset-password', token);
    return this.send(resetPasswordMessage(to.locale, to.email, to.name, url));
  }

  private async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}
