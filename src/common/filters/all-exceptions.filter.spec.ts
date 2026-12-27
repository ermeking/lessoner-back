import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '../error-codes';
import { bodyParserFailure } from './all-exceptions.filter';

describe('bodyParserFailure', () => {
  it.each([
    [
      'тело больше лимита',
      { type: 'entity.too.large', status: 413 },
      HttpStatus.PAYLOAD_TOO_LARGE,
      ErrorCode.PAYLOAD_TOO_LARGE,
    ],
    [
      'битый JSON',
      { type: 'entity.parse.failed', status: 400 },
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
    ],
    [
      'неподдерживаемая кодировка',
      {
        type: 'encoding.unsupported'.replace('encoding', 'entity'),
        status: 415,
      },
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
    ],
    [
      'любая ошибка с кодом 413 из парсера',
      { type: 'entity.verify.failed', status: 413 },
      HttpStatus.PAYLOAD_TOO_LARGE,
      ErrorCode.PAYLOAD_TOO_LARGE,
    ],
  ])('%s', (_, error, status, code) => {
    expect(bodyParserFailure(error)).toEqual({ status, code });
  });

  it.each([
    ['обычная ошибка', new Error('boom')],
    ['ошибка с чужим типом', { type: 'something.else', status: 413 }],
    ['не объект', 'text'],
    ['null', null],
  ])('%s — не ошибка парсера', (_, error) => {
    expect(bodyParserFailure(error)).toBeNull();
  });
});
