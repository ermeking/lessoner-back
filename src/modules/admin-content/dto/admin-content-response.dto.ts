import { ApiProperty } from '@nestjs/swagger';
import type {
  Course,
  Exercise,
  Lesson,
  Module,
  Track,
} from '../../../generated/prisma/client.js';
import {
  CourseAccess,
  Level,
  Locale,
  Runtime,
  TranslationStatus,
} from '../../../generated/prisma/client.js';

// Admin responses are built by the functions below, never from Prisma models directly.
// Unlike the public catalog they carry `solution` and `tests` of exercises.

// ───────────────────────── Entities ─────────────────────────

export class AdminTrackResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, nullable: true })
  icon!: string | null;

  @ApiProperty()
  position!: number;

  @ApiProperty()
  isPublished!: boolean;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Courses of the track in display order',
  })
  courseIds!: string[];

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export function toAdminTrackResponse(
  track: Track & { courses: { courseId: string }[] },
): AdminTrackResponseDto {
  return {
    id: track.id,
    slug: track.slug,
    icon: track.icon,
    position: track.position,
    isPublished: track.isPublished,
    courseIds: track.courses.map((link) => link.courseId),
    createdAt: track.createdAt.toISOString(),
    updatedAt: track.updatedAt.toISOString(),
  };
}

export class AdminCourseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ enum: Level, enumName: 'Level' })
  level!: Level;

  @ApiProperty({ enum: CourseAccess, enumName: 'CourseAccess' })
  access!: CourseAccess;

  @ApiProperty({ description: 'Whole som; 0 for free courses' })
  price!: number;

  @ApiProperty({ example: 'KGS' })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  coverUrl!: string | null;

  @ApiProperty()
  isPublished!: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export function toAdminCourseResponse(course: Course): AdminCourseResponseDto {
  return {
    id: course.id,
    slug: course.slug,
    level: course.level,
    access: course.access,
    price: course.price,
    currency: course.currency,
    coverUrl: course.coverUrl,
    isPublished: course.isPublished,
    createdAt: course.createdAt.toISOString(),
    updatedAt: course.updatedAt.toISOString(),
  };
}

export class AdminModuleResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  courseId!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export function toAdminModuleResponse(module: Module): AdminModuleResponseDto {
  return {
    id: module.id,
    courseId: module.courseId,
    slug: module.slug,
    position: module.position,
    createdAt: module.createdAt.toISOString(),
    updatedAt: module.updatedAt.toISOString(),
  };
}

export class AdminLessonResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  moduleId!: string;

  @ApiProperty({ format: 'uuid' })
  courseId!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ description: 'Position inside the module' })
  position!: number;

  @ApiProperty({ description: 'Readable without access to a paid course' })
  isPreview!: boolean;

  @ApiProperty({ type: Number, nullable: true })
  minutes!: number | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export function toAdminLessonResponse(lesson: Lesson): AdminLessonResponseDto {
  return {
    id: lesson.id,
    moduleId: lesson.moduleId,
    courseId: lesson.courseId,
    slug: lesson.slug,
    position: lesson.position,
    isPreview: lesson.isPreview,
    minutes: lesson.minutes,
    createdAt: lesson.createdAt.toISOString(),
    updatedAt: lesson.updatedAt.toISOString(),
  };
}

export class AdminExerciseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  lessonId!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty({ enum: Runtime, enumName: 'Runtime' })
  runtime!: Runtime;

  @ApiProperty()
  starterCode!: string;

  @ApiProperty({
    description: 'The reference solution: visible to editors only',
  })
  solution!: string;

  @ApiProperty({ description: 'Tests that run in the browser' })
  tests!: string;

  @ApiProperty()
  isInterview!: boolean;

  @ApiProperty({ type: Number, nullable: true })
  timeLimitSec!: number | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

export function toAdminExerciseResponse(
  exercise: Exercise,
): AdminExerciseResponseDto {
  return {
    id: exercise.id,
    lessonId: exercise.lessonId,
    slug: exercise.slug,
    position: exercise.position,
    runtime: exercise.runtime,
    starterCode: exercise.starterCode,
    solution: exercise.solution,
    tests: exercise.tests,
    isInterview: exercise.isInterview,
    timeLimitSec: exercise.timeLimitSec,
    createdAt: exercise.createdAt.toISOString(),
    updatedAt: exercise.updatedAt.toISOString(),
  };
}

// ───────────────────────── Translation ─────────────────────────

export class AdminTranslationResponseDto {
  @ApiProperty({ enum: Locale, enumName: 'Locale' })
  locale!: Locale;

  @ApiProperty({ enum: TranslationStatus, enumName: 'TranslationStatus' })
  status!: TranslationStatus;

  @ApiProperty()
  title!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Markdown. Tracks and courses; null for other entities',
  })
  description!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Courses; null for other entities',
  })
  shortDescription!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Markdown. Lessons; null for other entities',
  })
  body!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Markdown. Exercises; null for other entities',
  })
  statement!: string | null;

  @ApiProperty({
    type: [String],
    nullable: true,
    description: 'Exercises: three hints; null for other entities',
  })
  hints!: string[] | null;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}

/** The union of fields of all `*Translation` models; the ones an entity does not have are absent. */
export interface TranslationRow {
  locale: Locale;
  status: TranslationStatus;
  title: string;
  updatedAt: Date;
  description?: string;
  shortDescription?: string;
  body?: string;
  statement?: string;
  hints?: string[];
}

export function toAdminTranslationResponse(
  row: TranslationRow,
): AdminTranslationResponseDto {
  return {
    locale: row.locale,
    status: row.status,
    title: row.title,
    description: row.description ?? null,
    shortDescription: row.shortDescription ?? null,
    body: row.body ?? null,
    statement: row.statement ?? null,
    hints: row.hints ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ───────────────────────── Content tree ─────────────────────────

export class TranslationStatusesResponseDto {
  @ApiProperty({
    enum: TranslationStatus,
    enumName: 'TranslationStatus',
    nullable: true,
    description: 'null: no translation in this language yet',
  })
  ru!: TranslationStatus | null;

  @ApiProperty({
    enum: TranslationStatus,
    enumName: 'TranslationStatus',
    nullable: true,
  })
  ky!: TranslationStatus | null;

  @ApiProperty({
    enum: TranslationStatus,
    enumName: 'TranslationStatus',
    nullable: true,
  })
  en!: TranslationStatus | null;
}

export class AdminTreeExerciseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Russian title, else the first available; null with no translations',
  })
  title!: string | null;

  @ApiProperty({ type: TranslationStatusesResponseDto })
  translations!: TranslationStatusesResponseDto;
}

export class AdminTreeLessonResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty()
  isPreview!: boolean;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: TranslationStatusesResponseDto })
  translations!: TranslationStatusesResponseDto;

  @ApiProperty({ type: [AdminTreeExerciseResponseDto] })
  exercises!: AdminTreeExerciseResponseDto[];
}

export class AdminTreeModuleResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: TranslationStatusesResponseDto })
  translations!: TranslationStatusesResponseDto;

  @ApiProperty({ type: [AdminTreeLessonResponseDto] })
  lessons!: AdminTreeLessonResponseDto[];
}

export class AdminTreeCourseResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ enum: Level, enumName: 'Level' })
  level!: Level;

  @ApiProperty({ enum: CourseAccess, enumName: 'CourseAccess' })
  access!: CourseAccess;

  @ApiProperty()
  price!: number;

  @ApiProperty()
  isPublished!: boolean;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: TranslationStatusesResponseDto })
  translations!: TranslationStatusesResponseDto;

  @ApiProperty({ type: [AdminTreeModuleResponseDto] })
  modules!: AdminTreeModuleResponseDto[];
}

export class AdminTreeTrackResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  position!: number;

  @ApiProperty()
  isPublished!: boolean;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: TranslationStatusesResponseDto })
  translations!: TranslationStatusesResponseDto;

  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'Courses of the track in display order (see `courses`)',
  })
  courseIds!: string[];
}

export class AdminTreeResponseDto {
  @ApiProperty({ type: [AdminTreeTrackResponseDto] })
  tracks!: AdminTreeTrackResponseDto[];

  @ApiProperty({
    type: [AdminTreeCourseResponseDto],
    description: 'All courses, including those that belong to no track',
  })
  courses!: AdminTreeCourseResponseDto[];
}

export interface TreeTranslation {
  locale: Locale;
  status: TranslationStatus;
  title: string;
}

const TITLE_ORDER: Locale[] = ['ru', 'ky', 'en'];

export function toTranslationStatuses(
  translations: readonly TreeTranslation[],
): TranslationStatusesResponseDto {
  const statusOf = (locale: Locale) =>
    translations.find((t) => t.locale === locale)?.status ?? null;
  return { ru: statusOf('ru'), ky: statusOf('ky'), en: statusOf('en') };
}

/** Russian title if there is one, otherwise the first available: the tree needs a label to show. */
export function pickTreeTitle(
  translations: readonly TreeTranslation[],
): string | null {
  for (const locale of TITLE_ORDER) {
    const found = translations.find((t) => t.locale === locale);
    if (found) return found.title;
  }
  return null;
}
