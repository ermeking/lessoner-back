import { Locale } from '../../../generated/prisma/client.js';

/**
 * A redirect target must stay on our site: a path that starts with a single "/".
 * "//evil.example" and "/\evil.example" are read by browsers as another host;
 * whitespace and control characters are refused outright.
 */
// Control characters are refused on purpose, so the rule is the point of this pattern.
// eslint-disable-next-line no-control-regex
export const SAFE_REDIRECT_PATTERN = /^\/(?![/\\])[^\s\u0000-\u001f\u007f]*$/;
export const MAX_REDIRECT_LENGTH = 512;

export function isSafeRedirectPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_REDIRECT_LENGTH &&
    SAFE_REDIRECT_PATTERN.test(value)
  );
}

/** The page the user came from tells us their language: `/ky/courses/x` → `ky`. */
export function localeFromPath(path: string | undefined): Locale {
  const first = path?.split('/')[1];
  return first === 'ky' || first === 'en' || first === 'ru' ? first : 'ru';
}

/** Where to send the browser after the flow: the requested path, or the home page. */
export function resolveRedirect(path: unknown): string {
  return isSafeRedirectPath(path) ? path : '/';
}

export interface ExistingUser {
  id: string;
  blocked: boolean;
  emailVerified: boolean;
}

export interface GoogleLoginInput {
  /** The user already linked to this Google account (by `sub`). */
  linkedUser: Pick<ExistingUser, 'id' | 'blocked'> | null;
  /** The user with the same email, when no link exists yet. */
  emailUser: ExistingUser | null;
}

export type GoogleLoginPlan =
  | { kind: 'CREATE' }
  | { kind: 'SIGN_IN'; userId: string }
  | { kind: 'LINK'; userId: string }
  | { kind: 'LINK_AND_TAKE_OVER'; userId: string }
  | { kind: 'BLOCKED' };

/**
 * docs/ARCHITECTURE-BACKEND.md, section 7. An existing account with the same email is linked.
 * If its email was never confirmed, whoever created it may not own the mailbox, so Google
 * (which has confirmed the email) takes the account over: the password is dropped.
 */
export function planGoogleLogin(input: GoogleLoginInput): GoogleLoginPlan {
  if (input.linkedUser) {
    return input.linkedUser.blocked
      ? { kind: 'BLOCKED' }
      : { kind: 'SIGN_IN', userId: input.linkedUser.id };
  }
  const user = input.emailUser;
  if (!user) return { kind: 'CREATE' };
  if (user.blocked) return { kind: 'BLOCKED' };
  return user.emailVerified
    ? { kind: 'LINK', userId: user.id }
    : { kind: 'LINK_AND_TAKE_OVER', userId: user.id };
}
