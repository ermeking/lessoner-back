import { Injectable } from '@nestjs/common';
import type {
  Course,
  Exercise,
  Lesson,
  Module,
  Track,
} from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveCoursePricing, validateOrder } from './admin-content.rules';
import {
  guardWrite,
  hasSubmissions,
  invalid,
  isPrismaError,
  notFound,
} from './admin-errors';
import { ReorderParent } from './content-entity';
import {
  AdminTreeResponseDto,
  pickTreeTitle,
  toTranslationStatuses,
  type TreeTranslation,
} from './dto/admin-content-response.dto';
import {
  CreateCourseDto,
  CreateExerciseDto,
  CreateLessonDto,
  CreateModuleDto,
  CreateTrackDto,
  UpdateCourseDto,
  UpdateExerciseDto,
  UpdateLessonDto,
  UpdateModuleDto,
  UpdateTrackDto,
} from './dto/admin-content-request.dto';

const TRACK_INCLUDE = {
  courses: { orderBy: { position: 'asc' }, select: { courseId: true } },
} satisfies Prisma.TrackInclude;

export type TrackWithCourses = Track & { courses: { courseId: string }[] };

const TREE_TRANSLATION = {
  select: { locale: true, status: true, title: true },
} as const;

/**
 * CRUD of the content structure, order and track–course links.
 * Texts live in translations (AdminTranslationsService). Returns Prisma models: mapping to DTOs is the controller's job.
 */
@Injectable()
export class AdminContentService {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────────────────── Tracks ─────────────────────────

  listTracks(): Promise<TrackWithCourses[]> {
    return this.prisma.track.findMany({
      include: TRACK_INCLUDE,
      orderBy: [{ position: 'asc' }, { slug: 'asc' }],
    });
  }

  async getTrack(id: string): Promise<TrackWithCourses> {
    const track = await this.prisma.track.findUnique({
      where: { id },
      include: TRACK_INCLUDE,
    });
    if (!track) throw notFound();
    return track;
  }

  async createTrack(dto: CreateTrackDto): Promise<TrackWithCourses> {
    const position =
      dto.position ??
      ((await this.prisma.track.aggregate({ _max: { position: true } }))._max
        .position ?? 0) + 1;
    return guardWrite(() =>
      this.prisma.track.create({
        data: {
          slug: dto.slug,
          icon: dto.icon ?? null,
          isPublished: dto.isPublished ?? false,
          position,
        },
        include: TRACK_INCLUDE,
      }),
    );
  }

  updateTrack(id: string, dto: UpdateTrackDto): Promise<TrackWithCourses> {
    return guardWrite(() =>
      this.prisma.track.update({
        where: { id },
        data: {
          slug: dto.slug,
          icon: dto.icon,
          isPublished: dto.isPublished,
          position: dto.position,
        },
        include: TRACK_INCLUDE,
      }),
    );
  }

  async deleteTrack(id: string): Promise<void> {
    // Courses are not deleted with their track: only the links go (onDelete: Cascade on TrackCourse).
    await guardWrite(() => this.prisma.track.delete({ where: { id } }));
  }

  /** Replaces the whole set of courses of a track; the array order is the display order. */
  setTrackCourses(id: string, courseIds: string[]): Promise<TrackWithCourses> {
    if (new Set(courseIds).size !== courseIds.length) {
      throw invalid({ field: 'courseIds', rule: 'duplicate' });
    }
    return this.prisma.$transaction(async (tx) => {
      if (!(await tx.track.count({ where: { id } }))) throw notFound();
      const existing = await tx.course.count({
        where: { id: { in: courseIds } },
      });
      if (existing !== courseIds.length) {
        throw invalid({ field: 'courseIds', rule: 'notFound' });
      }

      await tx.trackCourse.deleteMany({
        where: { trackId: id, courseId: { notIn: courseIds } },
      });
      for (const [index, courseId] of courseIds.entries()) {
        await tx.trackCourse.upsert({
          where: { trackId_courseId: { trackId: id, courseId } },
          create: { trackId: id, courseId, position: index + 1 },
          update: { position: index + 1 },
        });
      }
      return tx.track.findUniqueOrThrow({
        where: { id },
        include: TRACK_INCLUDE,
      });
    });
  }

  // ───────────────────────── Courses ─────────────────────────

  listCourses(): Promise<Course[]> {
    return this.prisma.course.findMany({ orderBy: { slug: 'asc' } });
  }

  async getCourse(id: string): Promise<Course> {
    const course = await this.prisma.course.findUnique({ where: { id } });
    if (!course) throw notFound();
    return course;
  }

  createCourse(dto: CreateCourseDto): Promise<Course> {
    const priced = resolveCoursePricing(
      { access: 'FREE', price: 0 },
      { access: dto.access, price: dto.price },
    );
    if (!priced.ok) throw invalid(...priced.violations);

    return guardWrite(() =>
      this.prisma.course.create({
        data: {
          slug: dto.slug,
          level: dto.level,
          access: priced.pricing.access,
          price: priced.pricing.price,
          coverUrl: dto.coverUrl ?? null,
          isPublished: dto.isPublished ?? false,
        },
      }),
    );
  }

  async updateCourse(id: string, dto: UpdateCourseDto): Promise<Course> {
    const current = await this.prisma.course.findUnique({
      where: { id },
      select: { access: true, price: true },
    });
    if (!current) throw notFound();

    const priced = resolveCoursePricing(current, {
      access: dto.access,
      price: dto.price,
    });
    if (!priced.ok) throw invalid(...priced.violations);

    return guardWrite(() =>
      this.prisma.course.update({
        where: { id },
        data: {
          slug: dto.slug,
          level: dto.level,
          access: priced.pricing.access,
          price: priced.pricing.price,
          coverUrl: dto.coverUrl,
          isPublished: dto.isPublished,
        },
      }),
    );
  }

  deleteCourse(id: string): Promise<void> {
    return this.deleteUnlessSubmitted(
      { exercise: { lesson: { courseId: id } } },
      () => this.prisma.course.delete({ where: { id } }),
    );
  }

  // ───────────────────────── Modules ─────────────────────────

  listModules(courseId?: string): Promise<Module[]> {
    return this.prisma.module.findMany({
      where: { courseId },
      orderBy: [{ courseId: 'asc' }, { position: 'asc' }],
    });
  }

  async getModule(id: string): Promise<Module> {
    const module = await this.prisma.module.findUnique({ where: { id } });
    if (!module) throw notFound();
    return module;
  }

  async createModule(dto: CreateModuleDto): Promise<Module> {
    if (!(await this.prisma.course.count({ where: { id: dto.courseId } }))) {
      throw invalid({ field: 'courseId', rule: 'notFound' });
    }
    const last = await this.prisma.module.aggregate({
      where: { courseId: dto.courseId },
      _max: { position: true },
    });
    return guardWrite(() =>
      this.prisma.module.create({
        data: {
          courseId: dto.courseId,
          slug: dto.slug,
          position: (last._max.position ?? 0) + 1,
        },
      }),
    );
  }

  updateModule(id: string, dto: UpdateModuleDto): Promise<Module> {
    return guardWrite(() =>
      this.prisma.module.update({ where: { id }, data: { slug: dto.slug } }),
    );
  }

  deleteModule(id: string): Promise<void> {
    return this.deleteUnlessSubmitted(
      { exercise: { lesson: { moduleId: id } } },
      () => this.prisma.module.delete({ where: { id } }),
    );
  }

  // ───────────────────────── Lessons ─────────────────────────

  listLessons(moduleId?: string): Promise<Lesson[]> {
    return this.prisma.lesson.findMany({
      where: { moduleId },
      orderBy: [{ moduleId: 'asc' }, { position: 'asc' }],
    });
  }

  async getLesson(id: string): Promise<Lesson> {
    const lesson = await this.prisma.lesson.findUnique({ where: { id } });
    if (!lesson) throw notFound();
    return lesson;
  }

  async createLesson(dto: CreateLessonDto): Promise<Lesson> {
    const module = await this.prisma.module.findUnique({
      where: { id: dto.moduleId },
      select: { courseId: true },
    });
    if (!module) throw invalid({ field: 'moduleId', rule: 'notFound' });

    const last = await this.prisma.lesson.aggregate({
      where: { moduleId: dto.moduleId },
      _max: { position: true },
    });
    return guardWrite(() =>
      this.prisma.lesson.create({
        data: {
          moduleId: dto.moduleId,
          // The course is denormalised onto the lesson: its slug is unique within the course.
          courseId: module.courseId,
          slug: dto.slug,
          position: (last._max.position ?? 0) + 1,
          isPreview: dto.isPreview ?? false,
          minutes: dto.minutes ?? null,
        },
      }),
    );
  }

  updateLesson(id: string, dto: UpdateLessonDto): Promise<Lesson> {
    return guardWrite(() =>
      this.prisma.lesson.update({
        where: { id },
        data: {
          slug: dto.slug,
          isPreview: dto.isPreview,
          minutes: dto.minutes,
        },
      }),
    );
  }

  deleteLesson(id: string): Promise<void> {
    return this.deleteUnlessSubmitted({ exercise: { lessonId: id } }, () =>
      this.prisma.lesson.delete({ where: { id } }),
    );
  }

  // ───────────────────────── Exercises ─────────────────────────

  listExercises(lessonId?: string): Promise<Exercise[]> {
    return this.prisma.exercise.findMany({
      where: { lessonId },
      orderBy: [{ lessonId: 'asc' }, { position: 'asc' }],
    });
  }

  async getExercise(id: string): Promise<Exercise> {
    const exercise = await this.prisma.exercise.findUnique({ where: { id } });
    if (!exercise) throw notFound();
    return exercise;
  }

  async createExercise(dto: CreateExerciseDto): Promise<Exercise> {
    if (!(await this.prisma.lesson.count({ where: { id: dto.lessonId } }))) {
      throw invalid({ field: 'lessonId', rule: 'notFound' });
    }
    const last = await this.prisma.exercise.aggregate({
      where: { lessonId: dto.lessonId },
      _max: { position: true },
    });
    return guardWrite(() =>
      this.prisma.exercise.create({
        data: {
          lessonId: dto.lessonId,
          slug: dto.slug,
          position: (last._max.position ?? 0) + 1,
          runtime: dto.runtime,
          starterCode: dto.starterCode,
          solution: dto.solution,
          tests: dto.tests,
          isInterview: dto.isInterview ?? false,
          timeLimitSec: dto.timeLimitSec ?? null,
        },
      }),
    );
  }

  updateExercise(id: string, dto: UpdateExerciseDto): Promise<Exercise> {
    return guardWrite(() =>
      this.prisma.exercise.update({
        where: { id },
        data: {
          slug: dto.slug,
          runtime: dto.runtime,
          starterCode: dto.starterCode,
          solution: dto.solution,
          tests: dto.tests,
          isInterview: dto.isInterview,
          timeLimitSec: dto.timeLimitSec,
        },
      }),
    );
  }

  deleteExercise(id: string): Promise<void> {
    return this.deleteUnlessSubmitted({ exerciseId: id }, () =>
      this.prisma.exercise.delete({ where: { id } }),
    );
  }

  // ───────────────────────── Order ─────────────────────────

  /** Sets positions 1..n for all children of a parent in the order of `ids`. */
  async reorder(
    parent: ReorderParent,
    id: string,
    ids: string[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const scope = await this.childrenOf(tx, parent, id);
      if (!scope) throw notFound();

      const violations = validateOrder(scope.childIds, ids);
      if (violations.length > 0) throw invalid(...violations);

      for (const [index, childId] of ids.entries()) {
        await scope.setPosition(childId, index + 1);
      }
    });
  }

  private async childrenOf(
    tx: Prisma.TransactionClient,
    parent: ReorderParent,
    id: string,
  ): Promise<{
    childIds: string[];
    setPosition: (childId: string, position: number) => Promise<unknown>;
  } | null> {
    switch (parent) {
      case ReorderParent.courses:
        if (!(await tx.course.count({ where: { id } }))) return null;
        return {
          childIds: (
            await tx.module.findMany({
              where: { courseId: id },
              select: { id: true },
            })
          ).map((row) => row.id),
          setPosition: (childId, position) =>
            tx.module.update({ where: { id: childId }, data: { position } }),
        };
      case ReorderParent.modules:
        if (!(await tx.module.count({ where: { id } }))) return null;
        return {
          childIds: (
            await tx.lesson.findMany({
              where: { moduleId: id },
              select: { id: true },
            })
          ).map((row) => row.id),
          setPosition: (childId, position) =>
            tx.lesson.update({ where: { id: childId }, data: { position } }),
        };
      case ReorderParent.lessons:
        if (!(await tx.lesson.count({ where: { id } }))) return null;
        return {
          childIds: (
            await tx.exercise.findMany({
              where: { lessonId: id },
              select: { id: true },
            })
          ).map((row) => row.id),
          setPosition: (childId, position) =>
            tx.exercise.update({ where: { id: childId }, data: { position } }),
        };
    }
  }

  // ───────────────────────── Tree ─────────────────────────

  async getTree(): Promise<AdminTreeResponseDto> {
    const [tracks, courses] = await Promise.all([
      this.prisma.track.findMany({
        orderBy: [{ position: 'asc' }, { slug: 'asc' }],
        select: {
          id: true,
          slug: true,
          position: true,
          isPublished: true,
          translations: TREE_TRANSLATION,
          courses: {
            orderBy: { position: 'asc' },
            select: { courseId: true },
          },
        },
      }),
      this.prisma.course.findMany({
        orderBy: { slug: 'asc' },
        select: {
          id: true,
          slug: true,
          level: true,
          access: true,
          price: true,
          isPublished: true,
          translations: TREE_TRANSLATION,
          modules: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              slug: true,
              position: true,
              translations: TREE_TRANSLATION,
              lessons: {
                orderBy: { position: 'asc' },
                select: {
                  id: true,
                  slug: true,
                  position: true,
                  isPreview: true,
                  translations: TREE_TRANSLATION,
                  exercises: {
                    orderBy: { position: 'asc' },
                    select: {
                      id: true,
                      slug: true,
                      position: true,
                      translations: TREE_TRANSLATION,
                    },
                  },
                },
              },
            },
          },
        },
      }),
    ]);

    const labelled = (node: { translations: readonly TreeTranslation[] }) => ({
      title: pickTreeTitle(node.translations),
      translations: toTranslationStatuses(node.translations),
    });

    return {
      tracks: tracks.map((track) => ({
        id: track.id,
        slug: track.slug,
        position: track.position,
        isPublished: track.isPublished,
        ...labelled(track),
        courseIds: track.courses.map((link) => link.courseId),
      })),
      courses: courses.map((course) => ({
        id: course.id,
        slug: course.slug,
        level: course.level,
        access: course.access,
        price: course.price,
        isPublished: course.isPublished,
        ...labelled(course),
        modules: course.modules.map((module) => ({
          id: module.id,
          slug: module.slug,
          position: module.position,
          ...labelled(module),
          lessons: module.lessons.map((lesson) => ({
            id: lesson.id,
            slug: lesson.slug,
            position: lesson.position,
            isPreview: lesson.isPreview,
            ...labelled(lesson),
            exercises: lesson.exercises.map((exercise) => ({
              id: exercise.id,
              slug: exercise.slug,
              position: exercise.position,
              ...labelled(exercise),
            })),
          })),
        })),
      })),
    };
  }

  // ───────────────────────── Helpers ─────────────────────────

  /**
   * Submissions are the students' history and are never deleted with content.
   * The explicit check gives a clean answer; the foreign key (Submission → Exercise, Restrict)
   * is the safety net when a submission appears between the check and the delete.
   */
  private async deleteUnlessSubmitted(
    submissions: Prisma.SubmissionWhereInput,
    remove: () => Promise<unknown>,
  ): Promise<void> {
    if ((await this.prisma.submission.count({ where: submissions })) > 0) {
      throw hasSubmissions();
    }
    try {
      await remove();
    } catch (error) {
      if (isPrismaError(error, 'P2003')) throw hasSubmissions();
      if (isPrismaError(error, 'P2025')) throw notFound();
      throw error;
    }
  }
}
