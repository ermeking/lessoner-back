import { ApiProperty } from '@nestjs/swagger';
import {
  CourseAccess,
  Level,
  Runtime,
} from '../../../generated/prisma/client.js';
import { LessonState } from '../../access/access.rules';

export class TrackSummaryDto {
  @ApiProperty({ example: 'frontend' })
  slug!: string;

  @ApiProperty({ type: String, nullable: true, example: 'code' })
  icon!: string | null;

  @ApiProperty()
  title!: string;

  @ApiProperty({ description: 'Markdown' })
  description!: string;

  @ApiProperty({
    description:
      'The text is the Russian fallback: no published translation in the requested locale',
  })
  isFallback!: boolean;
}

export class CourseCardDto {
  @ApiProperty({ example: 'js-basics' })
  slug!: string;

  @ApiProperty({ enum: Level, enumName: 'Level' })
  level!: Level;

  @ApiProperty({ enum: CourseAccess, enumName: 'CourseAccess' })
  access!: CourseAccess;

  @ApiProperty({ description: 'Whole som; 0 for free courses', example: 100 })
  price!: number;

  @ApiProperty({ example: 'KGS' })
  currency!: string;

  @ApiProperty({ type: String, nullable: true })
  coverUrl!: string | null;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  shortDescription!: string;

  @ApiProperty()
  isFallback!: boolean;

  @ApiProperty({ description: 'Publicly visible lessons in the course' })
  lessonsCount!: number;
}

export class TrackDetailDto extends TrackSummaryDto {
  @ApiProperty({ type: [CourseCardDto] })
  courses!: CourseCardDto[];
}

export class LessonOutlineDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'variables' })
  slug!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: Number, nullable: true, example: 15 })
  minutes!: number | null;

  @ApiProperty()
  isPreview!: boolean;

  @ApiProperty()
  isFallback!: boolean;

  @ApiProperty({
    enum: LessonState,
    enumName: 'LessonState',
    nullable: true,
    description: 'Null for a guest: states exist only for signed-in users',
  })
  state!: LessonState | null;
}

export class ModuleOutlineDto {
  @ApiProperty({ example: 'first-steps' })
  slug!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  isFallback!: boolean;

  @ApiProperty({ type: [LessonOutlineDto] })
  lessons!: LessonOutlineDto[];
}

export class CourseDetailDto extends CourseCardDto {
  @ApiProperty({ description: 'Markdown' })
  description!: string;

  @ApiProperty({
    description:
      'The whole course is open to this reader: free course or purchased',
  })
  hasAccess!: boolean;

  @ApiProperty({ type: [ModuleOutlineDto] })
  modules!: ModuleOutlineDto[];
}

export class LessonLinkDto {
  @ApiProperty()
  slug!: string;

  @ApiProperty()
  title!: string;
}

export class ParentRefDto {
  @ApiProperty()
  slug!: string;

  @ApiProperty()
  title!: string;
}

export class ExerciseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ enum: Runtime, enumName: 'Runtime' })
  runtime!: Runtime;

  @ApiProperty()
  title!: string;

  @ApiProperty({ description: 'Markdown' })
  statement!: string;

  @ApiProperty({
    type: [String],
    description: 'From a light hint to an almost-solution',
  })
  hints!: string[];

  @ApiProperty()
  starterCode!: string;

  @ApiProperty({
    description:
      'Tests run in the browser by the runner (CONTENT-FORMAT-SHARED.md, section 6)',
  })
  tests!: string;

  @ApiProperty()
  isFallback!: boolean;
}

export class LessonDetailDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ description: 'Markdown' })
  body!: string;

  @ApiProperty()
  isFallback!: boolean;

  @ApiProperty({ type: Number, nullable: true })
  minutes!: number | null;

  @ApiProperty()
  isPreview!: boolean;

  @ApiProperty({ enum: LessonState, enumName: 'LessonState', nullable: true })
  state!: LessonState | null;

  @ApiProperty({ type: ParentRefDto })
  course!: ParentRefDto;

  @ApiProperty({ type: ParentRefDto })
  module!: ParentRefDto;

  @ApiProperty({ type: LessonLinkDto, nullable: true })
  prev!: LessonLinkDto | null;

  @ApiProperty({ type: LessonLinkDto, nullable: true })
  next!: LessonLinkDto | null;

  @ApiProperty({ type: [ExerciseDto] })
  exercises!: ExerciseDto[];
}

export class SitemapCourseDto {
  @ApiProperty()
  slug!: string;

  @ApiProperty({
    type: [String],
    description: 'Slugs of lessons a guest can read',
  })
  lessons!: string[];
}

export class SitemapDto {
  @ApiProperty({ type: [String] })
  tracks!: string[];

  @ApiProperty({ type: [SitemapCourseDto] })
  courses!: SitemapCourseDto[];
}
