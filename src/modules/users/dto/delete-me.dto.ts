import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DeleteMeDto {
  @ApiPropertyOptional({
    description:
      'Текущий пароль. Обязателен, если у пользователя есть пароль (`hasPassword` в ответе `auth_me`)',
    maxLength: 128,
    format: 'password',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}
