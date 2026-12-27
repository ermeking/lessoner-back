import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { ErrorCode } from '../../common/error-codes';
import { Prisma } from '../../generated/prisma/client.js';
import type { RuleViolation } from './admin-content.rules';

export const notFound = (): AppException =>
  new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);

export const invalid = (...details: RuleViolation[]): AppException =>
  new AppException(ErrorCode.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, details);

export const hasSubmissions = (): AppException =>
  new AppException(ErrorCode.HAS_SUBMISSIONS, HttpStatus.CONFLICT);

export const invalidTransition = (): AppException =>
  new AppException(ErrorCode.INVALID_STATUS_TRANSITION, HttpStatus.CONFLICT);

export function isPrismaError(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
  );
}

/**
 * Runs a write and turns the database's own verdicts into API errors:
 * P2002 (unique) — the slug is taken, P2025 — the row vanished, so 404.
 * There is no dedicated "slug taken" code in DOMAIN, so it is a validation error on `slug`.
 */
export async function guardWrite<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isPrismaError(error, 'P2002'))
      throw invalid({ field: 'slug', rule: 'unique' });
    if (isPrismaError(error, 'P2025')) throw notFound();
    throw error;
  }
}
