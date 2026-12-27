import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Locale } from '../../../generated/prisma/client.js';
import { normalizeEmail, trimString } from '../../../common/dto/transforms';

export class RegisterDto {
  @ApiProperty({ minLength: 1, maxLength: 100, example: 'Айбек' })
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ minLength: 8, maxLength: 128, format: 'password' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiProperty({ enum: Locale, enumName: 'Locale' })
  @IsEnum(Locale)
  locale!: Locale;
}
