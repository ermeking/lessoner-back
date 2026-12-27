import { Module } from '@nestjs/common';
import { BackgroundService } from '../../common/background.service';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';
import { TokensService } from './tokens.service';

@Module({
  imports: [MailModule],
  controllers: [AuthController],
  providers: [AuthService, SessionService, TokensService, BackgroundService],
  exports: [SessionService],
})
export class AuthModule {}
