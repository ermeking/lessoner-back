import { ApiProperty } from '@nestjs/swagger';
import { pickAnyTitle } from '../../../common/translations';
import { Locale, ReportStatus } from '../../../generated/prisma/client.js';

export class ReportCreatedResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;
}

export interface ReportRow {
  id: string;
  status: ReportStatus;
  message: string;
  locale: Locale;
  createdAt: Date;
  resolvedAt: Date | null;
  user: { id: string; name: string; email: string };
  lesson: {
    id: string;
    slug: string;
    course: { slug: string };
    translations: { locale: Locale; title: string }[];
  };
  exercise: { id: string; slug: string } | null;
  resolvedBy: { id: string; name: string } | null;
}

export class ReportAuthorResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  email!: string;
}

export class ReportLessonResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  courseSlug!: string;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;
}

export class ReportExerciseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;
}

export class ReportHandlerResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

export class AdminReportResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ReportStatus, enumName: 'ReportStatus' })
  status!: ReportStatus;

  @ApiProperty()
  message!: string;

  @ApiProperty({
    enum: Locale,
    enumName: 'Locale',
    description: 'The language the student read in',
  })
  locale!: Locale;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  resolvedAt!: string | null;

  @ApiProperty({ type: ReportAuthorResponseDto })
  user!: ReportAuthorResponseDto;

  @ApiProperty({ type: ReportLessonResponseDto })
  lesson!: ReportLessonResponseDto;

  @ApiProperty({ type: ReportExerciseResponseDto, nullable: true })
  exercise!: ReportExerciseResponseDto | null;

  @ApiProperty({ type: ReportHandlerResponseDto, nullable: true })
  resolvedBy!: ReportHandlerResponseDto | null;
}

export function toAdminReportResponse(row: ReportRow): AdminReportResponseDto {
  return {
    id: row.id,
    status: row.status,
    message: row.message,
    locale: row.locale,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    user: { id: row.user.id, name: row.user.name, email: row.user.email },
    lesson: {
      id: row.lesson.id,
      slug: row.lesson.slug,
      courseSlug: row.lesson.course.slug,
      title: pickAnyTitle(row.lesson.translations),
    },
    exercise: row.exercise
      ? { id: row.exercise.id, slug: row.exercise.slug }
      : null,
    resolvedBy: row.resolvedBy
      ? { id: row.resolvedBy.id, name: row.resolvedBy.name }
      : null,
  };
}

export class AdminReportsPageResponseDto {
  @ApiProperty({ type: [AdminReportResponseDto] })
  items!: AdminReportResponseDto[];

  @ApiProperty({ description: 'All reports matching the filter' })
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}
