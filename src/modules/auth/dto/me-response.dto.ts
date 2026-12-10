import { ApiProperty } from '@nestjs/swagger';
import { Locale, Role } from '../../../generated/prisma/client.js';

export class MeResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ format: 'email' })
  email!: string;

  @ApiProperty({ enum: Role, enumName: 'Role' })
  role!: Role;

  @ApiProperty({ enum: Locale, enumName: 'Locale' })
  locale!: Locale;

  @ApiProperty()
  emailVerified!: boolean;
}

export interface MeSource {
  id: string;
  name: string;
  email: string;
  role: Role;
  locale: Locale;
  emailVerifiedAt: Date | null;
}

/** The only place that decides which user fields leave the API (never passwordHash). */
export function toMeResponse(user: MeSource): MeResponseDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    locale: user.locale,
    emailVerified: user.emailVerifiedAt !== null,
  };
}
