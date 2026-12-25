/**
 * True for a read that came from inside the server and not from a visitor.
 *
 * In production visitors reach the API only through Caddy, which always adds `X-Forwarded-For`, and
 * the port of the API is not published. A request without the header is the site (`edu-web`) rendering
 * a page: all the visitors would share its address and run into one limit together.
 * Writes are always limited, so the limits of sign-in do not depend on this rule.
 */
export function isInternalRead(
  request: { method: string; headers: Record<string, unknown> },
  isProduction: boolean,
): boolean {
  return (
    isProduction &&
    request.method === 'GET' &&
    request.headers['x-forwarded-for'] === undefined
  );
}
