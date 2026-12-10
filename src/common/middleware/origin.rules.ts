const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Methods that change data and therefore need a matching Origin. */
export function isMutatingMethod(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

/**
 * The Origin of a mutating request must be exactly the site's own origin.
 * A missing Origin is rejected too: the site's fetch calls always send one,
 * so a request without it does not come from our frontend.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  appUrl: string,
): boolean {
  if (!origin) return false;
  const expected = new URL(appUrl).origin;
  // A misconfigured APP_URL has the opaque origin "null", which a sandboxed iframe or
  // a file:// page also sends. It must never match.
  if (expected === 'null') return false;
  return origin === expected;
}
