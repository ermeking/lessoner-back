import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { Locale } from '../../generated/prisma/client.js';

export class LocaleQueryDto {
  @ApiPropertyOptional({ enum: Locale, enumName: 'Locale', default: 'ru' })
  @IsOptional()
  @IsEnum(Locale)
  locale: Locale = 'ru';
}
