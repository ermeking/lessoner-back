import { Controller, Get, Headers, Query, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AppException } from '../../../common/app-exception';
import { ApiErrors } from '../../../common/decorators/api-errors.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { ErrorCode } from '../../../common/error-codes';
import { Env } from '../../../config/env.schema';
import { AUTH_THROTTLE } from '../../../common/auth-throttle';
import { GoogleStartQueryDto } from '../dto/google-start-query.dto';
import { SESSION_COOKIE, sessionCookieOptions } from '../session.rules';
import {
  flowClearCookieOptions,
  flowCookieOptions,
  GOOGLE_FLOW_COOKIE,
} from './google-flow.cookie';
import { GoogleAuthService } from './google-auth.service';

@ApiTags('auth')
@Controller('auth/google')
export class GoogleAuthController {
  private readonly isProduction: boolean;
  private readonly appUrl: string;

  constructor(
    private readonly google: GoogleAuthService,
    config: ConfigService<Env, true>,
  ) {
    this.isProduction =
      config.get('NODE_ENV', { infer: true }) === 'production';
    this.appUrl = config.get('APP_URL', { infer: true });
  }

  @Get()
  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    operationId: 'auth_googleStart',
    summary:
      'Начать вход через Google: редирект на страницу Google. Открывается переходом браузера, не fetch',
  })
  @ApiResponse({
    status: 302,
    description:
      'Редирект на accounts.google.com; ставит куку состояния на 10 минут. Если Google недоступен, редирект на /login?error=OAUTH_FAILED',
  })
  @ApiErrors('VALIDATION_ERROR', 'NOT_FOUND', 'RATE_LIMITED')
  async start(
    @Query() query: GoogleStartQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const { url, cookie } = await this.google.start(query.redirect);
      res.cookie(
        GOOGLE_FLOW_COOKIE,
        cookie,
        flowCookieOptions(this.isProduction),
      );
      res.redirect(302, url);
    } catch (error) {
      // Google cannot be reached: a browser navigation cannot show JSON, so the login page shows it.
      if (
        error instanceof AppException &&
        error.code === ErrorCode.OAUTH_FAILED
      ) {
        res.redirect(302, this.frontUrl(`/login?error=${error.code}`));
        return;
      }
      throw error;
    }
  }

  @Get('callback')
  @Public()
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    operationId: 'auth_googleCallback',
    summary:
      'Возврат из Google: проверяет состояние, создаёт или привязывает пользователя, ставит сессию и редиректит на сайт',
  })
  @ApiResponse({
    status: 302,
    description:
      'Успех: редирект на запрошенную страницу сайта с кукой sid. Ошибка: редирект на /login?error=<код> (OAUTH_FAILED или USER_BLOCKED)',
  })
  @ApiErrors('NOT_FOUND', 'RATE_LIMITED')
  async callback(
    @Req() req: Request,
    @Res() res: Response,
    @Headers('user-agent') userAgent: string | undefined,
  ): Promise<void> {
    // The attempt is over whatever happens next: the cookie is never reused.
    const rawCookie = (req.cookies as Record<string, unknown> | undefined)?.[
      GOOGLE_FLOW_COOKIE
    ];
    res.clearCookie(
      GOOGLE_FLOW_COOKIE,
      flowClearCookieOptions(this.isProduction),
    );

    const query = req.url.includes('?')
      ? req.url.slice(req.url.indexOf('?'))
      : '';
    // The user pressed "Cancel" at Google: back to the login page, quietly.
    if (new URLSearchParams(query).get('error') === 'access_denied') {
      res.redirect(302, this.frontUrl('/login'));
      return;
    }

    try {
      const { token, redirect } = await this.google.finish(
        rawCookie,
        query,
        userAgent,
      );
      res.cookie(
        SESSION_COOKIE,
        token,
        sessionCookieOptions(this.isProduction),
      );
      res.redirect(302, this.frontUrl(redirect));
    } catch (error) {
      if (error instanceof AppException && error.code === ErrorCode.NOT_FOUND) {
        throw error;
      }
      // A browser navigation cannot show JSON: the login page shows the error code.
      const code =
        error instanceof AppException ? error.code : ErrorCode.INTERNAL_ERROR;
      res.redirect(302, this.frontUrl(`/login?error=${code}`));
    }
  }

  /** A path of our own site, as an absolute address. */
  private frontUrl(path: string): string {
    return new URL(path, this.appUrl).href;
  }
}
