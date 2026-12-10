import { applyDecorators, HttpStatus } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ErrorResponseDto } from '../dto/error-response.dto';
import { ErrorCode } from '../error-codes';

// HTTP status of each code, as in docs/DOMAIN-SHARED.md, section 6.
export const ERROR_STATUS: Record<ErrorCode, HttpStatus> = {
  VALIDATION_ERROR: HttpStatus.BAD_REQUEST,
  UNAUTHORIZED: HttpStatus.UNAUTHORIZED,
  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  ORIGIN_FORBIDDEN: HttpStatus.FORBIDDEN,
  USER_BLOCKED: HttpStatus.FORBIDDEN,
  COURSE_NOT_PURCHASED: HttpStatus.FORBIDDEN,
  LESSON_LOCKED: HttpStatus.FORBIDDEN,
  SOLUTION_LOCKED: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  EMAIL_TAKEN: HttpStatus.CONFLICT,
  HAS_SUBMISSIONS: HttpStatus.CONFLICT,
  INVALID_STATUS_TRANSITION: HttpStatus.CONFLICT,
  TOKEN_INVALID: HttpStatus.BAD_REQUEST,
  OAUTH_FAILED: HttpStatus.BAD_REQUEST,
  PAYLOAD_TOO_LARGE: HttpStatus.PAYLOAD_TOO_LARGE,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  INTERNAL_ERROR: HttpStatus.INTERNAL_SERVER_ERROR,
};

/** Documents the error codes an endpoint can return, grouped by HTTP status. */
export function ApiErrors(...codes: (keyof typeof ErrorCode)[]) {
  const byStatus = new Map<HttpStatus, string[]>();
  for (const code of codes) {
    const status = ERROR_STATUS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return applyDecorators(
    ...[...byStatus].map(([status, statusCodes]) =>
      ApiResponse({
        status,
        description: statusCodes.join(', '),
        type: ErrorResponseDto,
      }),
    ),
  );
}
