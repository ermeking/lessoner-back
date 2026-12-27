import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { AppException } from '../app-exception';
import { ErrorCode } from '../error-codes';

interface ErrorResponseBody {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

// Ошибки, которых Nest может бросить сам (404 на неизвестный роут, guard'ы и т. д.)
// до того, как код разработчика успеет обернуть их в AppException.
const STATUS_FALLBACK_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ErrorCode.VALIDATION_ERROR,
  [HttpStatus.UNAUTHORIZED]: ErrorCode.UNAUTHORIZED,
  [HttpStatus.FORBIDDEN]: ErrorCode.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ErrorCode.NOT_FOUND,
  [HttpStatus.TOO_MANY_REQUESTS]: ErrorCode.RATE_LIMITED,
};

/**
 * body-parser rejects a bad body before any handler runs, with its own error type
 * (not a Nest HttpException): `entity.too.large` (413) or `entity.parse.failed` (400).
 */
export function bodyParserFailure(
  exception: unknown,
): { status: HttpStatus; code: ErrorCode } | null {
  if (typeof exception !== 'object' || exception === null) return null;
  const { type, status } = exception as { type?: unknown; status?: unknown };
  if (typeof type !== 'string' || !type.startsWith('entity.')) return null;
  if (type === 'entity.too.large' || status === HttpStatus.PAYLOAD_TOO_LARGE) {
    return {
      status: HttpStatus.PAYLOAD_TOO_LARGE,
      code: ErrorCode.PAYLOAD_TOO_LARGE,
    };
  }
  // Malformed JSON, an unsupported charset or encoding: the client sent something unreadable.
  return { status: HttpStatus.BAD_REQUEST, code: ErrorCode.VALIDATION_ERROR };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof AppException) {
      const body = exception.getResponse() as ErrorResponseBody;
      response.status(exception.getStatus()).json(body);
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_FALLBACK_CODE[status] ?? ErrorCode.INTERNAL_ERROR;
      response
        .status(status)
        .json({ code, message: exception.message } satisfies ErrorResponseBody);
      return;
    }

    const parsed = bodyParserFailure(exception);
    if (parsed) {
      response.status(parsed.status).json({
        code: parsed.code,
        message: parsed.code,
      } satisfies ErrorResponseBody);
      return;
    }

    this.logger.error(
      'Unhandled exception',
      exception instanceof Error ? exception.stack : exception,
    );
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Internal server error',
    } satisfies ErrorResponseBody);
  }
}
