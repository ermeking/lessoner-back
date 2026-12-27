// Error codes documented on admin endpoints (see @ApiErrors). Every endpoint needs a session and a role.
const AUTH_ERRORS = ['UNAUTHORIZED', 'FORBIDDEN', 'USER_BLOCKED'] as const;

/** Lists without parameters. */
export const ADMIN_LIST_ERRORS = AUTH_ERRORS;

/** Lists with a filter in the query, and reads by id (a malformed uuid is a validation error). */
export const ADMIN_FILTERED_LIST_ERRORS = [
  'VALIDATION_ERROR',
  ...AUTH_ERRORS,
] as const;

export const ADMIN_READ_ERRORS = [
  'VALIDATION_ERROR',
  ...AUTH_ERRORS,
  'NOT_FOUND',
] as const;

/** Create: a missing parent is a validation error on the parent's field, not a 404. */
export const ADMIN_CREATE_ERRORS = [
  'VALIDATION_ERROR',
  ...AUTH_ERRORS,
  'ORIGIN_FORBIDDEN',
] as const;

/** Changes of an existing element: mutating requests are also checked for Origin. */
export const ADMIN_WRITE_ERRORS = [
  ...ADMIN_READ_ERRORS,
  'ORIGIN_FORBIDDEN',
] as const;
