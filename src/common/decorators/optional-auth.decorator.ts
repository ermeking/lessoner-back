import { SetMetadata } from '@nestjs/common';

export const IS_OPTIONAL_AUTH_KEY = 'isOptionalAuth';

/**
 * Endpoint works for guests but takes the signed-in user into account.
 * Until SessionGuard exists (API-03), @CurrentUser() is always null here.
 */
export const OptionalAuth = () => SetMetadata(IS_OPTIONAL_AUTH_KEY, true);
