import type {
  Locale,
  TranslationStatus,
} from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service';
import type { TranslationInput } from './admin-content.rules';
import type { TranslationRow } from './dto/admin-content-response.dto';
import { ContentEntity } from './content-entity';

/**
 * The five `*Translation` tables differ in columns, so each entity gets a small adapter.
 * Everything else (checks, transitions, errors) lives in AdminTranslationsService.
 *
 * `upsert` writes the texts only: a new row starts as DRAFT, an existing row keeps its status
 * and its `contentHash` (an admin edit does not make the next import overwrite it).
 * Input is already validated: the fields an entity needs are present (see `validateTranslationInput`).
 */
export interface TranslationStore {
  entityExists(id: string): Promise<boolean>;
  find(id: string, locale: Locale): Promise<TranslationRow | null>;
  upsert(
    id: string,
    locale: Locale,
    input: TranslationInput,
  ): Promise<TranslationRow>;
  /** Moves the status only if it is still `from`; false when somebody changed it meanwhile. */
  transition(
    id: string,
    locale: Locale,
    from: TranslationStatus,
    to: TranslationStatus,
  ): Promise<boolean>;
}

const text = (value: string | undefined): string => value ?? '';

export function createTranslationStores(
  prisma: PrismaService,
): Record<ContentEntity, TranslationStore> {
  return {
    tracks: {
      entityExists: async (id) =>
        (await prisma.track.count({ where: { id } })) > 0,
      find: (id, locale) =>
        prisma.trackTranslation.findUnique({
          where: { trackId_locale: { trackId: id, locale } },
        }),
      upsert: (id, locale, input) => {
        const data = {
          title: text(input.title),
          description: text(input.description),
        };
        return prisma.trackTranslation.upsert({
          where: { trackId_locale: { trackId: id, locale } },
          create: { trackId: id, locale, ...data },
          update: data,
        });
      },
      transition: async (id, locale, from, to) =>
        (
          await prisma.trackTranslation.updateMany({
            where: { trackId: id, locale, status: from },
            data: { status: to },
          })
        ).count > 0,
    },

    courses: {
      entityExists: async (id) =>
        (await prisma.course.count({ where: { id } })) > 0,
      find: (id, locale) =>
        prisma.courseTranslation.findUnique({
          where: { courseId_locale: { courseId: id, locale } },
        }),
      upsert: (id, locale, input) => {
        const data = {
          title: text(input.title),
          shortDescription: text(input.shortDescription),
          description: text(input.description),
        };
        return prisma.courseTranslation.upsert({
          where: { courseId_locale: { courseId: id, locale } },
          create: { courseId: id, locale, ...data },
          update: data,
        });
      },
      transition: async (id, locale, from, to) =>
        (
          await prisma.courseTranslation.updateMany({
            where: { courseId: id, locale, status: from },
            data: { status: to },
          })
        ).count > 0,
    },

    modules: {
      entityExists: async (id) =>
        (await prisma.module.count({ where: { id } })) > 0,
      find: (id, locale) =>
        prisma.moduleTranslation.findUnique({
          where: { moduleId_locale: { moduleId: id, locale } },
        }),
      upsert: (id, locale, input) => {
        const data = { title: text(input.title) };
        return prisma.moduleTranslation.upsert({
          where: { moduleId_locale: { moduleId: id, locale } },
          create: { moduleId: id, locale, ...data },
          update: data,
        });
      },
      transition: async (id, locale, from, to) =>
        (
          await prisma.moduleTranslation.updateMany({
            where: { moduleId: id, locale, status: from },
            data: { status: to },
          })
        ).count > 0,
    },

    lessons: {
      entityExists: async (id) =>
        (await prisma.lesson.count({ where: { id } })) > 0,
      find: (id, locale) =>
        prisma.lessonTranslation.findUnique({
          where: { lessonId_locale: { lessonId: id, locale } },
        }),
      upsert: (id, locale, input) => {
        const data = { title: text(input.title), body: text(input.body) };
        return prisma.lessonTranslation.upsert({
          where: { lessonId_locale: { lessonId: id, locale } },
          create: { lessonId: id, locale, ...data },
          update: data,
        });
      },
      transition: async (id, locale, from, to) =>
        (
          await prisma.lessonTranslation.updateMany({
            where: { lessonId: id, locale, status: from },
            data: { status: to },
          })
        ).count > 0,
    },

    exercises: {
      entityExists: async (id) =>
        (await prisma.exercise.count({ where: { id } })) > 0,
      find: (id, locale) =>
        prisma.exerciseTranslation.findUnique({
          where: { exerciseId_locale: { exerciseId: id, locale } },
        }),
      upsert: (id, locale, input) => {
        const data = {
          title: text(input.title),
          statement: text(input.statement),
          hints: input.hints ?? [],
        };
        return prisma.exerciseTranslation.upsert({
          where: { exerciseId_locale: { exerciseId: id, locale } },
          create: { exerciseId: id, locale, ...data },
          update: data,
        });
      },
      transition: async (id, locale, from, to) =>
        (
          await prisma.exerciseTranslation.updateMany({
            where: { exerciseId: id, locale, status: from },
            data: { status: to },
          })
        ).count > 0,
    },
  };
}
