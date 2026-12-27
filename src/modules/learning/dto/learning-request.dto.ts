import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsString, IsUUID, Max, Min } from 'class-validator';

export class IdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class SubmitDto {
  @ApiProperty({
    description:
      'Код ученика. Больше 50 КБ (в байтах UTF-8) — 413 PAYLOAD_TOO_LARGE',
  })
  @IsString()
  code!: string;

  @ApiProperty({ description: 'Результат запуска тестов в браузере' })
  @IsBoolean()
  passed!: boolean;

  @ApiProperty({ minimum: 0, maximum: 10000 })
  @IsInt()
  @Min(0)
  @Max(10_000)
  testsPassed!: number;

  @ApiProperty({
    minimum: 0,
    maximum: 10000,
    description: 'Не меньше testsPassed',
  })
  @IsInt()
  @Min(0)
  @Max(10_000)
  testsTotal!: number;
}

export class OpenHintDto {
  @ApiProperty({
    minimum: 1,
    description: 'Номер открытой подсказки, от 1 до числа подсказок задания',
  })
  @IsInt()
  @Min(1)
  @Max(20)
  level!: number;
}
