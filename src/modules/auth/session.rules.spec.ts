import {
  generateToken,
  hashToken,
  isSessionExpired,
  SESSION_TTL_MS,
  sessionCookieOptions,
  sessionExpiry,
  shouldExtendSession,
} from './session.rules';

const now = new Date('2026-12-10T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const HOUR = 60 * 60 * 1000;

describe('generateToken / hashToken', () => {
  it('токен — 32 байта в base64url, каждый раз новый', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('хеш — SHA-256 в hex, не равен токену и стабилен', () => {
    const token = generateToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toBe(token);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('isSessionExpired', () => {
  it.each<[string, Date, boolean]>([
    ['срок в будущем', new Date(now.getTime() + 1000), false],
    ['срок истёк секунду назад', ago(1000), true],
    ['срок истекает ровно сейчас', now, true],
  ])('%s', (_name, expiresAt, expected) => {
    expect(isSessionExpired(expiresAt, now)).toBe(expected);
  });
});

describe('shouldExtendSession', () => {
  it.each<[string, Date, boolean]>([
    ['использована только что', now, false],
    ['использована 23 часа назад', ago(23 * HOUR), false],
    ['использована ровно сутки назад', ago(24 * HOUR), false],
    ['использована больше суток назад', ago(24 * HOUR + 1), true],
    ['использована неделю назад', ago(7 * 24 * HOUR), true],
  ])('%s', (_name, lastUsedAt, expected) => {
    expect(shouldExtendSession(lastUsedAt, now)).toBe(expected);
  });
});

describe('sessionExpiry', () => {
  it('сессия живёт 30 дней', () => {
    expect(sessionExpiry(now).getTime() - now.getTime()).toBe(30 * 24 * HOUR);
    expect(SESSION_TTL_MS).toBe(30 * 24 * HOUR);
  });
});

describe('sessionCookieOptions', () => {
  it('httpOnly, SameSite=Lax, path=/ в любом окружении', () => {
    for (const isProduction of [true, false]) {
      expect(sessionCookieOptions(isProduction)).toMatchObject({
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: SESSION_TTL_MS,
      });
    }
  });

  it('Secure только в продакшне', () => {
    expect(sessionCookieOptions(true).secure).toBe(true);
    expect(sessionCookieOptions(false).secure).toBe(false);
  });
});
