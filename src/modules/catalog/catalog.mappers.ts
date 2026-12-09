import type { PickedTranslation } from '../../common/translations';
import type {
  CourseCardDto,
  ExerciseDto,
  LessonLinkDto,
  TrackSummaryDto,
} from './dto/catalog-response.dto';

export interface VisibleLesson {
  id: string;
  slug: string;
  position: number;
  minutes: number | null;
  isPreview: boolean;
  moduleId: string;
  module: { position: number };
  title: string;
  isFallback: boolean;
}

export function toTrackSummary(
  track: { slug: string; icon: string | null },
  picked: PickedTranslation<{ title: string; description: string }>,
): TrackSummaryDto {
  return {
    slug: track.slug,
    icon: track.icon,
    title: picked.translation.title,
    description: picked.translation.description,
    isFallback: picked.isFallback,
  };
}

export function toCourseCard(
  course: Pick<
    CourseCardDto,
    'slug' | 'level' | 'access' | 'price' | 'currency' | 'coverUrl'
  >,
  picked: PickedTranslation<{ title: string; shortDescription: string }>,
  lessonsCount: number,
): CourseCardDto {
  return {
    slug: course.slug,
    level: course.level,
    access: course.access,
    price: course.price,
    currency: course.currency,
    coverUrl: course.coverUrl,
    title: picked.translation.title,
    shortDescription: picked.translation.shortDescription,
    isFallback: picked.isFallback,
    lessonsCount,
  };
}

export function toLessonLink(lesson: VisibleLesson): LessonLinkDto {
  return { slug: lesson.slug, title: lesson.title };
}

export function toExercise(
  exercise: Pick<
    ExerciseDto,
    'id' | 'slug' | 'runtime' | 'starterCode' | 'tests'
  >,
  picked: PickedTranslation<{
    title: string;
    statement: string;
    hints: string[];
  }>,
): ExerciseDto {
  return {
    id: exercise.id,
    slug: exercise.slug,
    runtime: exercise.runtime,
    starterCode: exercise.starterCode,
    tests: exercise.tests,
    title: picked.translation.title,
    statement: picked.translation.statement,
    hints: picked.translation.hints,
    isFallback: picked.isFallback,
  };
}
