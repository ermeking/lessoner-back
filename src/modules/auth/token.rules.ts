import { TokenType } from '../../generated/prisma/client.js';

const HOUR_MS = 60 * 60 * 1000;

/** Docs/ARCHITECTURE-BACKEND.md, section 7: email verification 24 h, password reset 1 h. */
const TOKEN_TTL_MS: Record<TokenType, number> = {
  EMAIL_VERIFY: 24 * HOUR_MS,
  PASSWORD_RESET: HOUR_MS,
};

export function tokenExpiry(type: TokenType, now: Date): Date {
  return new Date(now.getTime() + TOKEN_TTL_MS[type]);
}

export interface TokenRecord {
  type: TokenType;
  usedAt: Date | null;
  expiresAt: Date;
}

/** A token works once, before it expires, and only for the purpose it was issued for. */
export function isTokenUsable(
  record: TokenRecord,
  expected: TokenType,
  now: Date,
): boolean {
  return (
    record.type === expected &&
    record.usedAt === null &&
    record.expiresAt.getTime() > now.getTime()
  );
}
