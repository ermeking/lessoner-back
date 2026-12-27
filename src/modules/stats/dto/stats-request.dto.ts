import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { SortOrder } from '../stats.rules';

export class ExerciseStatsQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only the exercises of this course',
  })
  @IsOptional()
  @IsUUID()
  courseId?: string;

  @ApiPropertyOptional({
    enum: SortOrder,
    enumName: 'SortOrder',
    default: SortOrder.asc,
    description:
      'By success rate: asc puts the hardest exercises first. Exercises nobody tried go last',
  })
  @IsOptional()
  @IsEnum(SortOrder)
  order: SortOrder = SortOrder.asc;
}
