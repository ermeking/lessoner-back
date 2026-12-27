import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import { DEFAULT_SMTP_HOST, Env } from '../../config/env.schema';
import { MAIL_TRANSPORT, MailService } from './mail.service';

@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): Transporter => {
        const port = config.get('SMTP_PORT', { infer: true });
        const user = config.get('SMTP_USER', { infer: true });
        const pass = config.get('SMTP_PASS', { infer: true });
        return createTransport({
          host: config.get('SMTP_HOST', { infer: true }) ?? DEFAULT_SMTP_HOST,
          port,
          // Port 465 is SMTP over TLS from the first byte; other ports upgrade with STARTTLS when offered.
          secure: port === 465,
          auth: user && pass ? { user, pass } : undefined,
        });
      },
    },
    MailService,
  ],
  exports: [MailService],
})
export class MailModule {}
