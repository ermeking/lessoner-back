import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCode } from '../../common/error-codes';
import { translationWhere } from '../../common/translations';
import { PrismaService } from '../../prisma/prisma.service';
import {
  canReadLesson,
  canSeeSolution,
  canSubmit,
  CourseAccessInput,
  getCourseLessonStates,
  hasCourseAccess,
  LessonState,
  orderCourseLessons,
} from './access.rules';

/** A lesson of a course as the order rules see it. */
export interface OrderedLesson {
  id: string;
  slug: string;
  isPreview: boolean;
  position: number;
  module: { position: number };
}

/** Everything the access decisions about one lesson need, loaded once. */
export interface LessonContext {
  lessonId: string;
  isPreview: boolean;
  course: { id: string; slug: string; access: 'FREE' | 'PAID' };
  access: CourseAccessInput & { hasAccess: boolean };
  /** Visible lessons of the course in course order. */
  ordered: OrderedLesson[];
  /** Position of the lesson in `ordered`. */
  index: number;
  completedIds: Set<string>;
  state: LessonState;
}

// Learning endpoints take no `locale`, so what counts as shown is decided by the
// original language: an entity without a published `ru` text is not shown (DOMAIN 3).
const visibleInRu = { some: translationWhere('ru') };

/**
 * Loads what the access rules need and applies them.
 * Every access decision in the API goes through this service.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  async getCourseAccess(
    user: AuthUser | null,
    course: { id: string; access: 'FREE' | 'PAID' },
  ): Promise<CourseAccessInput & { hasAccess: boolean }> {
    const isFreeCourse = course.access === 'FREE';
    let hasGrant = false;
    if (user && !isFreeCourse) {
      const grant = await this.prisma.accessGrant.findUnique({
        where: { userId_courseId: { userId: user.id, courseId: course.id } },
        select: { id: true },
      });
      hasGrant = grant !== null;
    }
    const input = { isFreeCourse, hasGrant };
    return { ...input, hasAccess: hasCourseAccess(input) };
  }

  /**
   * States of the given lessons (already in course order) for a signed-in user.
   * Returns null for a guest: states only exist for signed-in users (DOMAIN 5.4).
   */
  async getLessonStates(
    user: AuthUser | null,
    course: CourseAccessInput,
    orderedLessons: readonly { id: string; isPreview: boolean }[],
  ): Promise<Map<string, LessonState> | null> {
    if (!user) return null;
    const completed = await this.prisma.lessonProgress.findMany({
      where: {
        userId: user.id,
        status: 'COMPLETED',
        lessonId: { in: orderedLessons.map((l) => l.id) },
      },
      select: { lessonId: true },
    });
    return getCourseLessonStates(
      orderedLessons,
      course,
      new Set(completed.map((p) => p.lessonId)),
    );
  }

  /**
   * Lessons of a course that are shown to learners, in course order (DOMAIN 5.3.3).
   * A lesson or module without a published original text is hidden and does not
   * block the lessons after it.
   */
  async loadCourseLessons(courseId: string): Promise<OrderedLesson[]> {
    const lessons = await this.prisma.lesson.findMany({
      where: {
        courseId,
        translations: visibleInRu,
        module: { translations: visibleInRu },
      },
      select: {
        id: true,
        slug: true,
        isPreview: true,
        position: true,
        module: { select: { position: true } },
      },
    });
    return orderCourseLessons(lessons);
  }

  /** Null when the lesson does not exist or is not shown (the caller answers NOT_FOUND). */
  async getLessonContext(
    user: AuthUser,
    lessonId: string,
  ): Promise<LessonContext | null> {
    const lesson = await this.prisma.lesson.findFirst({
      where: {
        id: lessonId,
        translations: visibleInRu,
        module: { translations: visibleInRu },
        course: { isPublished: true, translations: visibleInRu },
      },
      select: {
        id: true,
        isPreview: true,
        course: { select: { id: true, slug: true, access: true } },
      },
    });
    if (!lesson) return null;

    const access = await this.getCourseAccess(user, lesson.course);
    const ordered = await this.loadCourseLessons(lesson.course.id);
    const index = ordered.findIndex((l) => l.id === lesson.id);
    if (index === -1) return null;

    const completed = await this.prisma.lessonProgress.findMany({
      where: {
        userId: user.id,
        status: 'COMPLETED',
        lessonId: { in: ordered.map((l) => l.id) },
      },
      select: { lessonId: true },
    });
    const completedIds = new Set(completed.map((p) => p.lessonId));
    const state = getCourseLessonStates(ordered, access, completedIds).get(
      lesson.id,
    )!;

    return {
      lessonId: lesson.id,
      isPreview: lesson.isPreview,
      course: lesson.course,
      access,
      ordered,
      index,
      completedIds,
      state,
    };
  }

  /** DOMAIN 5.2: reading needs a free course, a preview lesson or a grant. */
  assertCanRead(ctx: LessonContext): void {
    if (!canReadLesson({ ...ctx.access, isPreview: ctx.isPreview })) {
      throw new AppException(
        ErrorCode.COURSE_NOT_PURCHASED,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  /** DOMAIN 5.3.3: reading first, then the order of lessons. */
  assertCanSubmit(ctx: LessonContext): void {
    this.assertCanRead(ctx);
    const previous = ctx.ordered[ctx.index - 1];
    const allowed = canSubmit({
      ...ctx.access,
      isPreview: ctx.isPreview,
      isFirstInCourse: ctx.index === 0,
      previousCompleted: previous ? ctx.completedIds.has(previous.id) : false,
    });
    if (!allowed) {
      throw new AppException(ErrorCode.LESSON_LOCKED, HttpStatus.FORBIDDEN);
    }
  }

  /** DOMAIN 5.3.5: a passed submission or every hint opened. */
  async assertCanSeeSolution(
    user: AuthUser,
    exerciseId: string,
    totalHints: number,
  ): Promise<void> {
    const [passed, usage] = await Promise.all([
      this.prisma.submission.findFirst({
        where: { userId: user.id, exerciseId, passed: true },
        select: { id: true },
      }),
      this.prisma.exerciseHintUsage.findUnique({
        where: { userId_exerciseId: { userId: user.id, exerciseId } },
        select: { maxLevel: true },
      }),
    ]);
    const allowed = canSeeSolution({
      hasPassedSubmission: passed !== null,
      openedHints: usage?.maxLevel ?? 0,
      totalHints,
    });
    if (!allowed) {
      throw new AppException(ErrorCode.SOLUTION_LOCKED, HttpStatus.FORBIDDEN);
    }
  }
}
