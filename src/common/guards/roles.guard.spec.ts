import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../app-exception';
import { Roles } from '../decorators/roles.decorator';
import { ErrorCode } from '../error-codes';
import type { Role } from '../../generated/prisma/client.js';
import { RolesGuard } from './roles.guard';

class OpenController {
  open() {}

  @Roles('REVIEWER', 'ADMIN')
  staff() {}

  @Roles('ADMIN')
  adminOnly() {}
}

function contextFor(method: keyof OpenController, role?: Role) {
  const handler = Object.getOwnPropertyDescriptor(
    OpenController.prototype,
    method,
  )!.value as () => void;
  return {
    getHandler: () => handler,
    getClass: () => OpenController,
    switchToHttp: () => ({
      getRequest: () => ({ user: role ? { id: 'u1', role } : undefined }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  it.each<[string, keyof OpenController, Role, boolean]>([
    ['эндпоинт без @Roles открыт любой роли', 'open', 'STUDENT', true],
    [
      'STUDENT не проходит на эндпоинт для персонала',
      'staff',
      'STUDENT',
      false,
    ],
    ['REVIEWER проходит на эндпоинт для персонала', 'staff', 'REVIEWER', true],
    ['ADMIN проходит на эндпоинт для персонала', 'staff', 'ADMIN', true],
    [
      'REVIEWER не проходит на эндпоинт только для ADMIN',
      'adminOnly',
      'REVIEWER',
      false,
    ],
    ['ADMIN проходит на эндпоинт только для ADMIN', 'adminOnly', 'ADMIN', true],
  ])('%s', (_name, method, role, allowed) => {
    const context = contextFor(method, role);
    if (allowed) {
      expect(guard.canActivate(context)).toBe(true);
    } else {
      expect(() => guard.canActivate(context)).toThrow(AppException);
      try {
        guard.canActivate(context);
      } catch (error) {
        expect((error as AppException).code).toBe(ErrorCode.FORBIDDEN);
      }
    }
  });

  it('гость на эндпоинте с @Roles получает UNAUTHORIZED', () => {
    try {
      guard.canActivate(contextFor('staff'));
      fail('expected an exception');
    } catch (error) {
      expect((error as AppException).code).toBe(ErrorCode.UNAUTHORIZED);
    }
  });
});
