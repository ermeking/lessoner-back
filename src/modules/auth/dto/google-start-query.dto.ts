import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import {
  MAX_REDIRECT_LENGTH,
  SAFE_REDIRECT_PATTERN,
} from '../google/google.rules';

export class GoogleStartQueryDto {
  @ApiPropertyOptional({
    description:
      'Куда вернуть пользователя после входа. Только относительный путь сайта, начинающийся с одного «/»; по умолчанию главная',
    example: '/ru/courses/js-basics',
    maxLength: MAX_REDIRECT_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REDIRECT_LENGTH)
  @Matches(SAFE_REDIRECT_PATTERN)
  redirect?: string;
}
