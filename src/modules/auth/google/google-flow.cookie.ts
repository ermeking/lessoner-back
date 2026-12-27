import type { CookieOptions } from 'express';
import { GoogleFlow } from './google-oauth.client';

export const GOOGLE_FLOW_COOKIE = 'oauth_google';
const TEN_MINUTES_MS = 10 * 60 * 1000;
const FLOW_COOKIE_PATH = '/api/v1/auth/google';

/** What the flow cookie holds: the secrets of this login attempt and where to go afterwards. */
export interface GoogleFlowCookie extends GoogleFlow {
  redirect: string;
  locale: string;
}

/**
 * The cookie only has to travel with Google's redirect back to our callback: SameSite=Lax
 * allows that top-level GET, and the path keeps it away from every other request.
 */
export function flowCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    path: FLOW_COOKIE_PATH,
    maxAge: TEN_MINUTES_MS,
  };
}

export function flowClearCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    path: FLOW_COOKIE_PATH,
  };
}

export function encodeFlowCookie(value: GoogleFlowCookie): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** Anything that is not exactly our shape is treated as no cookie at all. */
export function decodeFlowCookie(raw: unknown): GoogleFlowCookie | null {
  if (typeof raw !== 'string' || raw === '') return null;
  try {
    const value = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    const { state, nonce, codeVerifier, redirect, locale } = value;
    if (
      typeof state === 'string' &&
      typeof nonce === 'string' &&
      typeof codeVerifier === 'string' &&
      typeof redirect === 'string' &&
      typeof locale === 'string'
    ) {
      return { state, nonce, codeVerifier, redirect, locale };
    }
    return null;
  } catch {
    return null;
  }
}
