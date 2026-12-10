import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/page.dto';
import { trimString } from '../../../common/dto/transforms';
import { Locale, ReportStatus } from '../../../generated/prisma/client.js';

export const MAX_REPORT_MESSAGE = 2000;

export class CreateReportDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  lessonId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'An exercise of that lesson, if the report is about it',
  })
  @IsOptional()
  @IsUUID()
  exerciseId?: string;

  @ApiProperty({ minLength: 1, maxLength: MAX_REPORT_MESSAGE })
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REPORT_MESSAGE)
  message!: string;

  @ApiProperty({
    enum: Locale,
    enumName: 'Locale',
    description: 'The language the student read the lesson in',
  })
  @IsEnum(Locale)
  locale!: Locale;
}

export class ReportIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class ReportsListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ReportStatus, enumName: 'ReportStatus' })
  @IsOptional()
  @IsEnum(ReportStatus)
  status?: ReportStatus;
}

export class UpdateReportDto {
  @ApiProperty({
    enum: ReportStatus,
    enumName: 'ReportStatus',
    description:
      'RESOLVED and DISMISSED remember who decided and when; OPEN reopens the report',
  })
  @IsEnum(ReportStatus)
  status!: ReportStatus;
}
