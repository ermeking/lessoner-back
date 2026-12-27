import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackgroundService } from '../../common/background.service';
import { Env } from '../../config/env.schema';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GoogleAuthController } from './google/google-auth.controller';
import { GoogleAuthService } from './google/google-auth.service';
import {
  GOOGLE_ISSUER,
  GOOGLE_OAUTH_SETTINGS,
  GoogleOAuthClient,
  GoogleOAuthSettings,
} from './google/google-oauth.client';
import { SessionService } from './session.service';
import { TokensService } from './tokens.service';

@Module({
  imports: [MailModule],
  controllers: [AuthController, GoogleAuthController],
  providers: [
    AuthService,
    SessionService,
    TokensService,
    BackgroundService,
    GoogleAuthService,
    GoogleOAuthClient,
    {
      provide: GOOGLE_OAUTH_SETTINGS,
      inject: [ConfigService],
      useFactory: (
        config: ConfigService<Env, true>,
      ): GoogleOAuthSettings | null => {
        const clientId = config.get('GOOGLE_CLIENT_ID', { infer: true });
        const clientSecret = config.get('GOOGLE_CLIENT_SECRET', {
          infer: true,
        });
        if (!clientId || !clientSecret) return null;
        return {
          clientId,
          clientSecret,
          // The browser reaches the API through the site's own address (the proxy for /api).
          redirectUri: new URL(
            '/api/v1/auth/google/callback',
            config.get('APP_URL', { infer: true }),
          ).href,
          issuer: new URL(GOOGLE_ISSUER),
        };
      },
    },
  ],
  exports: [SessionService],
})
export class AuthModule {}
