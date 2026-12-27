import { HttpStatus, Injectable, NestMiddleware } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '../error-codes';
import { Env } from '../../config/env.schema';
import { isAllowedOrigin, isMutatingMethod } from './origin.rules';

/** CSRF defence on top of SameSite=Lax: mutating requests must come from our own site. */
@Injectable()
export class OriginMiddleware implements NestMiddleware {
  private readonly appUrl: string;

  constructor(config: ConfigService<Env, true>) {
    this.appUrl = config.get('APP_URL', { infer: true });
  }

  use(req: Request, _res: Response, next: NextFunction): void {
    if (
      isMutatingMethod(req.method) &&
      !isAllowedOrigin(req.headers.origin, this.appUrl)
    ) {
      throw new AppException(ErrorCode.ORIGIN_FORBIDDEN, HttpStatus.FORBIDDEN);
    }
    next();
  }
}
