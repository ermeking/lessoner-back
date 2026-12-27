/**
 * Endpoints that take credentials, start an external flow or send mail:
 * 10 requests a minute from one IP (docs/ARCHITECTURE-BACKEND.md, section 12).
 */
export const AUTH_THROTTLE = { default: { limit: 10, ttl: 60_000 } };
