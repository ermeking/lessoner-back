import { isTokenUsable, tokenExpiry, TokenRecord } from './token.rules';

const now = new Date('2026-12-10T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const inFuture = new Date(now.getTime() + HOUR);
const inPast = new Date(now.getTime() - 1);

describe('tokenExpiry', () => {
  it('подтверждение email действует 24 часа', () => {
    expect(tokenExpiry('EMAIL_VERIFY', now).getTime() - now.getTime()).toBe(
      24 * HOUR,
    );
  });

  it('сброс пароля действует 1 час', () => {
    expect(tokenExpiry('PASSWORD_RESET', now).getTime() - now.getTime()).toBe(
      HOUR,
    );
  });
});

describe('isTokenUsable', () => {
  const fresh: TokenRecord = {
    type: 'PASSWORD_RESET',
    usedAt: null,
    expiresAt: inFuture,
  };

  it.each<[string, Partial<TokenRecord>, boolean]>([
    ['свежий неиспользованный токен', {}, true],
    ['токен уже использован', { usedAt: inPast }, false],
    ['срок истёк миллисекунду назад', { expiresAt: inPast }, false],
    ['срок истекает ровно сейчас', { expiresAt: now }, false],
    ['токен другого назначения', { type: 'EMAIL_VERIFY' }, false],
  ])('%s', (_name, patch, expected) => {
    expect(isTokenUsable({ ...fresh, ...patch }, 'PASSWORD_RESET', now)).toBe(
      expected,
    );
  });
});
