import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimString } from '../../../common/dto/transforms';
import { Locale } from '../../../generated/prisma/client.js';

// Fields are optional (a missing one stays as it is), but an explicit `null` is an error:
// @IsOptional() would let it through, and a non-null column would turn it into a 500.
const whenSent = (_object: unknown, value: unknown): boolean =>
  value !== undefined;

export class UpdateMeDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 100, example: 'Айбек' })
  @Transform(trimString)
  @ValidateIf(whenSent)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: Locale, enumName: 'Locale' })
  @ValidateIf(whenSent)
  @IsEnum(Locale)
  locale?: Locale;
}
