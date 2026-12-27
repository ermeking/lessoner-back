import { ApiProperty } from '@nestjs/swagger';
import { Locale, Prisma, Role } from '../../generated/prisma/client.js';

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

  @ApiProperty({
    description:
      'Есть ли у пользователя пароль. Если нет (вход только через Google), при смене пароля текущий не нужен',
  })
  hasPassword!: boolean;
}

/** What is read from the database to answer "who am I" (the hash is only read to tell if it exists). */
export const ME_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  locale: true,
  emailVerifiedAt: true,
  passwordHash: true,
} satisfies Prisma.UserSelect;

export type MeRow = Prisma.UserGetPayload<{ select: typeof ME_SELECT }>;

export interface MeSource {
  id: string;
  name: string;
  email: string;
  role: Role;
  locale: Locale;
  emailVerifiedAt: Date | null;
  hasPassword: boolean;
}

/** The hash stops here: everything past this point only knows whether a password exists. */
export function toMeSource(row: MeRow): MeSource {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    locale: row.locale,
    emailVerifiedAt: row.emailVerifiedAt,
    hasPassword: row.passwordHash !== null,
  };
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
    hasPassword: user.hasPassword,
  };
}
