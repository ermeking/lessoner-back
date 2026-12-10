import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Env } from '../../config/env.schema';
import { AuthService } from './auth.service';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { MeResponseDto, toMeResponse } from './dto/me-response.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { TokenDto } from './dto/token.dto';
import {
  SESSION_COOKIE,
  sessionClearCookieOptions,
  sessionCookieOptions,
} from './session.rules';

// Endpoints that take credentials or send mail: 10 requests a minute from one IP
// (docs/ARCHITECTURE-BACKEND.md, section 12). /auth/me and logout are not here on purpose:
// the site calls them on every page load, and a school behind one IP would hit the limit.
const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly isProduction: boolean;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService<Env, true>,
  ) {
    this.isProduction =
      config.get('NODE_ENV', { infer: true }) === 'production';
  }

  @Post('register')
  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    operationId: 'auth_register',
    summary: 'Регистрация: создаёт пользователя и сессию, ставит куку sid',
  })
  @ApiCreatedResponse({ type: MeResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'ORIGIN_FORBIDDEN',
    'EMAIL_TAKEN',
    'RATE_LIMITED',
  )
  async register(
    @Body() dto: RegisterDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeResponseDto> {
    const { user, token } = await this.auth.register(dto, userAgent);
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions(this.isProduction));
    return toMeResponse(user);
  }

  @Post('login')
  @Public()
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'auth_login',
    summary: 'Вход по email и паролю: создаёт сессию, ставит куку sid',
  })
  @ApiOkResponse({ type: MeResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'ORIGIN_FORBIDDEN',
    'INVALID_CREDENTIALS',
    'USER_BLOCKED',
    'RATE_LIMITED',
  )
  async login(
    @Body() dto: LoginDto,
    @Headers('user-agent') userAgent: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeResponseDto> {
    const { user, token } = await this.auth.login(dto, userAgent);
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions(this.isProduction));
    return toMeResponse(user);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'auth_logout',
    summary: 'Выход: удаляет текущую сессию',
  })
  @ApiNoContentResponse()
  @ApiErrors('UNAUTHORIZED', 'ORIGIN_FORBIDDEN', 'USER_BLOCKED', 'RATE_LIMITED')
  async logout(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(user.sessionId);
    this.clearCookie(res);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'auth_logoutAll',
    summary: 'Выход на всех устройствах: удаляет все сессии пользователя',
  })
  @ApiNoContentResponse()
  @ApiErrors('UNAUTHORIZED', 'ORIGIN_FORBIDDEN', 'USER_BLOCKED', 'RATE_LIMITED')
  async logoutAll(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutAll(user.id);
    this.clearCookie(res);
  }

  @Get('me')
  @ApiOperation({
    operationId: 'auth_me',
    summary: 'Текущий пользователь',
  })
  @ApiOkResponse({ type: MeResponseDto })
  @ApiErrors('UNAUTHORIZED', 'USER_BLOCKED', 'RATE_LIMITED')
  async me(@CurrentUser() user: AuthUser): Promise<MeResponseDto> {
    return toMeResponse(await this.auth.me(user.id));
  }

  @Post('verify-email/send')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'auth_sendVerifyEmail',
    summary:
      'Отправить письмо подтверждения email (если email ещё не подтверждён)',
  })
  @ApiNoContentResponse()
  @ApiErrors('UNAUTHORIZED', 'ORIGIN_FORBIDDEN', 'USER_BLOCKED', 'RATE_LIMITED')
  async sendVerifyEmail(@CurrentUser() user: AuthUser): Promise<void> {
    await this.auth.sendVerifyEmail(user.id);
  }

  @Post('verify-email')
  @Public()
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'auth_verifyEmail',
    summary: 'Подтвердить email по токену из письма',
  })
  @ApiNoContentResponse()
  @ApiErrors(
    'VALIDATION_ERROR',
    'ORIGIN_FORBIDDEN',
    'TOKEN_INVALID',
    'RATE_LIMITED',
  )
  async verifyEmail(@Body() dto: TokenDto): Promise<void> {
    await this.auth.verifyEmail(dto.token);
  }

  @Post('password/forgot')
  @Public()
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'auth_forgotPassword',
    summary:
      'Запросить письмо для сброса пароля. Всегда 204: ответ не раскрывает, есть ли такой email',
  })
  @ApiNoContentResponse()
  @ApiErrors('VALIDATION_ERROR', 'ORIGIN_FORBIDDEN', 'RATE_LIMITED')
  forgotPassword(@Body() dto: ForgotPasswordDto): void {
    this.auth.forgotPassword(dto.email);
  }

  @Post('password/reset')
  @Public()
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'auth_resetPassword',
    summary:
      'Задать новый пароль по токену из письма; все сессии пользователя завершаются',
  })
  @ApiNoContentResponse()
  @ApiErrors(
    'VALIDATION_ERROR',
    'ORIGIN_FORBIDDEN',
    'TOKEN_INVALID',
    'RATE_LIMITED',
  )
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<void> {
    await this.auth.resetPassword(dto.token, dto.password);
  }

  private clearCookie(res: Response): void {
    res.clearCookie(
      SESSION_COOKIE,
      sessionClearCookieOptions(this.isProduction),
    );
  }
}
