import { INestApplication } from '@nestjs/common';
import type {
  CourseAccess,
  Locale,
  TranslationStatus,
} from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service';

let counter = 0;
const next = () => ++counter;

export interface CourseFixtureOptions {
  lessons?: number;
  access?: CourseAccess;
  price?: number;
  isPublished?: boolean;
  /** Indexes of lessons marked as preview. */
  previewLessons?: number[];
  /** Extra translations of the first lesson, e.g. an English one. */
  firstLessonExtra?: { locale: Locale; status: TranslationStatus }[];
}

/**
 * A course with one module, N lessons in order and one exercise per lesson.
 * Everything gets a published Russian translation, so it is visible in the catalog.
 */
export async function createCourseWithLessons(
  app: INestApplication,
  options: CourseFixtureOptions = {},
) {
  const prisma = app.get(PrismaService);
  const n = next();
  const access = options.access ?? 'FREE';
  const published = { status: 'PUBLISHED' as const, locale: 'ru' as const };

  const course = await prisma.course.create({
    data: {
      slug: `course-${n}`,
      level: 'JUNIOR',
      access,
      price: options.price ?? (access === 'PAID' ? 100 : 0),
      isPublished: options.isPublished ?? true,
      translations: {
        create: {
          ...published,
          title: `Курс ${n}`,
          shortDescription: 'Кратко',
          description: 'Описание',
        },
      },
    },
  });
  const module = await prisma.module.create({
    data: {
      courseId: course.id,
      slug: 'module-1',
      position: 1,
      translations: { create: { ...published, title: 'Модуль 1' } },
    },
  });

  const lessons = [];
  const exercises = [];
  for (let i = 0; i < (options.lessons ?? 2); i++) {
    const lesson = await prisma.lesson.create({
      data: {
        moduleId: module.id,
        courseId: course.id,
        slug: `lesson-${i + 1}`,
        position: i + 1,
        isPreview: options.previewLessons?.includes(i) ?? false,
        translations: {
          create: [
            {
              ...published,
              title: `Урок ${i + 1}`,
              body: `Текст урока ${i + 1}`,
            },
            ...(i === 0 ? (options.firstLessonExtra ?? []) : []).map((t) => ({
              ...t,
              title: `Lesson ${i + 1} (${t.locale})`,
              body: `Body ${i + 1} (${t.locale})`,
            })),
          ],
        },
      },
    });
    const exercise = await prisma.exercise.create({
      data: {
        lessonId: lesson.id,
        slug: `exercise-${i + 1}`,
        position: 1,
        starterCode: 'function f() {}',
        solution: 'SECRET_SOLUTION_MARKER',
        tests: "test({ ru: 'тест' }, () => {});",
        translations: {
          create: {
            ...published,
            title: 'Задание',
            statement: 'Условие',
            hints: ['1', '2', '3'],
          },
        },
      },
    });
    lessons.push(lesson);
    exercises.push(exercise);
  }

  return { course, module, lessons, exercises };
}

export async function createTrack(
  app: INestApplication,
  courseIds: string[],
  options: { isPublished?: boolean } = {},
) {
  const prisma = app.get(PrismaService);
  const n = next();
  return prisma.track.create({
    data: {
      slug: `track-${n}`,
      position: n,
      isPublished: options.isPublished ?? true,
      translations: {
        create: {
          locale: 'ru',
          status: 'PUBLISHED',
          title: `Направление ${n}`,
          description: 'Описание',
        },
      },
      courses: {
        create: courseIds.map((courseId, index) => ({
          courseId,
          position: index + 1,
        })),
      },
    },
  });
}
