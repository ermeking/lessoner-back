import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { Env } from '../../config/env.schema';
import {
  SESSION_COOKIE,
  sessionClearCookieOptions,
  sessionCookieOptions,
} from '../../modules/auth/session.rules';
import { SessionService } from '../../modules/auth/session.service';
import { AppException } from '../app-exception';
import { AuthUser } from '../decorators/current-user.decorator';
import { IS_OPTIONAL_AUTH_KEY } from '../decorators/optional-auth.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ErrorCode } from '../error-codes';

/**
 * Global guard: cookie `sid` → session → user on `request.user`.
 * No decorator: sign-in required. @Public(): the session is not read at all.
 * @OptionalAuth(): the user if there is a live session, otherwise a guest.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly isProduction: boolean;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    config: ConfigService<Env, true>,
  ) {
    this.isProduction =
      config.get('NODE_ENV', { infer: true }) === 'production';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    const optional = this.reflector.getAllAndOverride<boolean>(
      IS_OPTIONAL_AUTH_KEY,
      targets,
    );

    const http = context.switchToHttp();
    const request = http.getRequest<Request & { user?: AuthUser }>();
    const response = http.getResponse<Response>();

    const token = (request.cookies as Record<string, unknown> | undefined)?.[
      SESSION_COOKIE
    ];
    if (typeof token !== 'string' || token === '') {
      return this.guest(optional);
    }

    const found = await this.sessions.lookup(token);

    if (found.status === 'blocked') {
      this.clearCookie(response);
      throw new AppException(ErrorCode.USER_BLOCKED, HttpStatus.FORBIDDEN);
    }
    if (found.status === 'none') {
      // A stale cookie: tell the browser to stop sending it.
      this.clearCookie(response);
      return this.guest(optional);
    }

    request.user = {
      id: found.user.id,
      role: found.user.role,
      sessionId: found.sessionId,
    };
    if (found.extended) {
      response.cookie(
        SESSION_COOKIE,
        token,
        sessionCookieOptions(this.isProduction),
      );
    }
    return true;
  }

  private guest(optional: boolean): boolean {
    if (optional) return true;
    throw new AppException(ErrorCode.UNAUTHORIZED, HttpStatus.UNAUTHORIZED);
  }

  private clearCookie(response: Response): void {
    response.clearCookie(
      SESSION_COOKIE,
      sessionClearCookieOptions(this.isProduction),
    );
  }
}
