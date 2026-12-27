import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimString } from '../../../common/dto/transforms';
import {
  CourseAccess,
  Level,
  Locale,
  Runtime,
  TranslationStatus,
} from '../../../generated/prisma/client.js';
import { ContentEntity, ReorderParent } from '../content-entity';
import { CodeField, SlugField, TextField, whenSent } from './fields';

// Positions are never sent when creating: a new element goes to the end of its parent,
// and the order of children is changed only with PUT /admin/<parent>/:id/order.
// The exception is tracks, which have no parent to order them: they take `position` directly.

const MAX_CODE = 20_000;

// ───────────────────────── Parameters and queries ─────────────────────────

export class AdminIdParamDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class TranslationParamsDto {
  @ApiProperty({ enum: ContentEntity, enumName: 'ContentEntity' })
  @IsEnum(ContentEntity)
  entity!: ContentEntity;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ enum: Locale, enumName: 'Locale' })
  @IsEnum(Locale)
  locale!: Locale;
}

export class ReorderParamsDto {
  @ApiProperty({
    enum: ReorderParent,
    enumName: 'ReorderParent',
    description:
      'courses reorder their modules, modules their lessons, lessons their exercises',
  })
  @IsEnum(ReorderParent)
  parent!: ReorderParent;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

export class ModuleListQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only modules of this course',
  })
  @IsOptional()
  @IsUUID()
  courseId?: string;
}

export class LessonListQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only lessons of this module',
  })
  @IsOptional()
  @IsUUID()
  moduleId?: string;
}

export class ExerciseListQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only exercises of this lesson',
  })
  @IsOptional()
  @IsUUID()
  lessonId?: string;
}

// ───────────────────────── Tracks ─────────────────────────

export class CreateTrackDto {
  @SlugField()
  slug!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 50,
    example: 'code',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  icon?: string | null;

  @ApiPropertyOptional({ default: false })
  @ValidateIf(whenSent)
  @IsBoolean()
  isPublished?: boolean;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Defaults to the end of the list',
  })
  @ValidateIf(whenSent)
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;
}

export class UpdateTrackDto {
  @SlugField({ optional: true })
  slug?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 50 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  icon?: string | null;

  @ApiPropertyOptional()
  @ValidateIf(whenSent)
  @IsBoolean()
  isPublished?: boolean;

  @ApiPropertyOptional({ minimum: 0 })
  @ValidateIf(whenSent)
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;
}

export class SetTrackCoursesDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description: 'The whole set of courses of the track, in display order',
  })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  courseIds!: string[];
}

// ───────────────────────── Courses ─────────────────────────

export class CreateCourseDto {
  @SlugField()
  slug!: string;

  @ApiProperty({ enum: Level, enumName: 'Level' })
  @IsEnum(Level)
  level!: Level;

  @ApiPropertyOptional({
    enum: CourseAccess,
    enumName: 'CourseAccess',
    default: 'FREE',
  })
  @ValidateIf(whenSent)
  @IsEnum(CourseAccess)
  access?: CourseAccess;

  @ApiPropertyOptional({
    minimum: 0,
    description: 'Whole som. FREE: 0 (default); PAID: more than 0',
  })
  @ValidateIf(whenSent)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  price?: number;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  coverUrl?: string | null;

  @ApiPropertyOptional({ default: false })
  @ValidateIf(whenSent)
  @IsBoolean()
  isPublished?: boolean;
}

export class UpdateCourseDto {
  @SlugField({ optional: true })
  slug?: string;

  @ApiPropertyOptional({ enum: Level, enumName: 'Level' })
  @ValidateIf(whenSent)
  @IsEnum(Level)
  level?: Level;

  @ApiPropertyOptional({ enum: CourseAccess, enumName: 'CourseAccess' })
  @ValidateIf(whenSent)
  @IsEnum(CourseAccess)
  access?: CourseAccess;

  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Whole som. Switching to FREE without a price sets 0; switching to PAID needs a price above 0',
  })
  @ValidateIf(whenSent)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  price?: number;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  coverUrl?: string | null;

  @ApiPropertyOptional()
  @ValidateIf(whenSent)
  @IsBoolean()
  isPublished?: boolean;
}

// ───────────────────────── Modules ─────────────────────────

export class CreateModuleDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  courseId!: string;

  @SlugField()
  slug!: string;
}

export class UpdateModuleDto {
  @SlugField({ optional: true })
  slug?: string;
}

// ───────────────────────── Lessons ─────────────────────────

export class CreateLessonDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The course is taken from the module',
  })
  @IsUUID()
  moduleId!: string;

  @SlugField()
  slug!: string;

  @ApiPropertyOptional({ default: false })
  @ValidateIf(whenSent)
  @IsBoolean()
  isPreview?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 600,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  minutes?: number | null;
}

export class UpdateLessonDto {
  @SlugField({ optional: true })
  slug?: string;

  @ApiPropertyOptional()
  @ValidateIf(whenSent)
  @IsBoolean()
  isPreview?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 600,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  minutes?: number | null;
}

// ───────────────────────── Exercises ─────────────────────────

export class CreateExerciseDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  lessonId!: string;

  @SlugField()
  slug!: string;

  @ApiPropertyOptional({ enum: Runtime, enumName: 'Runtime', default: 'JS' })
  @ValidateIf(whenSent)
  @IsEnum(Runtime)
  runtime?: Runtime;

  @CodeField(MAX_CODE, { allowEmpty: true })
  starterCode!: string;

  @CodeField(MAX_CODE)
  solution!: string;

  @CodeField(MAX_CODE)
  tests!: string;

  @ApiPropertyOptional({ default: false })
  @ValidateIf(whenSent)
  @IsBoolean()
  isInterview?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 7200,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7200)
  timeLimitSec?: number | null;
}

export class UpdateExerciseDto {
  @SlugField({ optional: true })
  slug?: string;

  @ApiPropertyOptional({ enum: Runtime, enumName: 'Runtime' })
  @ValidateIf(whenSent)
  @IsEnum(Runtime)
  runtime?: Runtime;

  @CodeField(MAX_CODE, { optional: true, allowEmpty: true })
  starterCode?: string;

  @CodeField(MAX_CODE, { optional: true })
  solution?: string;

  @CodeField(MAX_CODE, { optional: true })
  tests?: string;

  @ApiPropertyOptional()
  @ValidateIf(whenSent)
  @IsBoolean()
  isInterview?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: 7200,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7200)
  timeLimitSec?: number | null;
}

// ───────────────────────── Order ─────────────────────────

export class ReorderDto {
  @ApiProperty({
    type: [String],
    format: 'uuid',
    description:
      'All children of the parent, in the new order: no omissions, no repeats',
  })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids!: string[];
}

// ───────────────────────── Translations ─────────────────────────

/**
 * One flat body for every entity. Which fields it takes depends on the entity
 * (tracks: title, description; courses: title, shortDescription, description; modules: title;
 * lessons: title, body; exercises: title, statement, hints) and is checked in the service:
 * missing → `required`, extra → `notAllowed`.
 */
export class UpsertTranslationDto {
  @TextField(200)
  title!: string;

  @ApiPropertyOptional({
    description: 'Markdown. Tracks and courses',
    maxLength: 20_000,
  })
  @ValidateIf(whenSent)
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(20_000)
  description?: string;

  @ApiPropertyOptional({ description: 'Courses', maxLength: 500 })
  @ValidateIf(whenSent)
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  shortDescription?: string;

  @ApiPropertyOptional({ description: 'Markdown. Lessons', maxLength: 50_000 })
  @ValidateIf(whenSent)
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(50_000)
  body?: string;

  @ApiPropertyOptional({
    description: 'Markdown. Exercises',
    maxLength: 20_000,
  })
  @ValidateIf(whenSent)
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(20_000)
  statement?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Exercises: exactly three, from the lightest to almost the solution',
  })
  @ValidateIf(whenSent)
  @IsArray()
  @ArrayMaxSize(10)
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((hint: unknown) =>
          typeof hint === 'string' ? hint.trim() : hint,
        )
      : value,
  )
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(5_000, { each: true })
  hints?: string[];
}

export class SetTranslationStatusDto {
  @ApiProperty({
    enum: TranslationStatus,
    enumName: 'TranslationStatus',
    description:
      'Allowed: DRAFT → REVIEW → PUBLISHED, and PUBLISHED → DRAFT to unpublish',
  })
  @IsEnum(TranslationStatus)
  status!: TranslationStatus;
}
