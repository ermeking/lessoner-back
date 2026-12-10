import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'sid';

const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 30 * DAY_MS;
/** A session is prolonged on use, but at most once a day, to avoid a write on every request. */
export const SESSION_EXTEND_AFTER_MS = DAY_MS;

/** 32 random bytes, base64url: this is what lives in the cookie. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only this hash is stored in the database, never the token itself. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function isSessionExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}

export function shouldExtendSession(lastUsedAt: Date, now: Date): boolean {
  return now.getTime() - lastUsedAt.getTime() > SESSION_EXTEND_AFTER_MS;
}

export function sessionExpiry(now: Date): Date {
  return new Date(now.getTime() + SESSION_TTL_MS);
}

export interface SessionCookieOptions {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: '/';
  maxAge: number;
}

/** Cookie flags are fixed by .claude/rules/security.md; only `secure` depends on the environment. */
export function sessionCookieOptions(
  isProduction: boolean,
): SessionCookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

/** Options for clearing the cookie: the same flags, without maxAge. */
export function sessionClearCookieOptions(
  isProduction: boolean,
): Omit<SessionCookieOptions, 'maxAge'> {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
  };
}
