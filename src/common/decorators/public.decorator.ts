import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Endpoint is open to everyone and never reads the session. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
