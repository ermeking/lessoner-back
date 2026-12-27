import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { Role } from '../../generated/prisma/client.js';

export interface AuthUser {
  id: string;
  role: Role;
  /** Id of the session this request came with; needed to log out or keep it on password change. */
  sessionId: string;
}

/** The user put on the request by SessionGuard, or null for a guest. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser | null => {
    const request = ctx
      .switchToHttp()
      .getRequest<Request & { user?: AuthUser }>();
    return request.user ?? null;
  },
);
