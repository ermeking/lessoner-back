import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCode } from '../../common/error-codes';
import { pickTranslation, translationWhere } from '../../common/translations';
import { Locale, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { getCourseLessonStates } from '../access/access.rules';
import { AccessService, LessonContext } from '../access/access.service';
import { SubmitDto } from './dto/learning-request.dto';
import {
  DashboardResponseDto,
  HintResponseDto,
  LessonProgressResponseDto,
  LessonStateResponseDto,
  SolutionResponseDto,
} from './dto/learning-response.dto';
import {
  isCodeTooLarge,
  isConsistentResult,
  isLessonDone,
  isValidHintLevel,
  nextLessonOf,
  pickContinueLesson,
  progressLockKey,
  progressPercent,
  SUBMISSIONS_PER_MINUTE,
} from './learning.rules';

const notFound = () =>
  new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);

const invalid = (field: string, rule: string) =>
  new AppException(ErrorCode.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, [
    { field, rule },
  ]);

// Same visibility as in AccessService: an exercise without a published original text is hidden.
const visibleInRu = { some: translationWhere('ru') };

@Injectable()
export class LearningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /** DOMAIN 5.3: every attempt is stored; the lesson completes when all exercises are passed. */
  async submit(
    user: AuthUser,
    exerciseId: string,
    dto: SubmitDto,
  ): Promise<LessonProgressResponseDto> {
    if (isCodeTooLarge(dto.code)) {
      throw new AppException(
        ErrorCode.PAYLOAD_TOO_LARGE,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    if (!isConsistentResult(dto.testsPassed, dto.testsTotal)) {
      throw invalid('testsPassed', 'max');
    }

    const { ctx } = await this.loadExercise(user, exerciseId);
    this.access.assertCanSubmit(ctx);
    await this.assertWithinSubmissionLimit(user.id);

    const completed = await this.prisma.$transaction(async (tx) => {
      await this.lockProgress(tx, user.id, ctx.lessonId);
      await tx.submission.create({
        data: {
          userId: user.id,
          exerciseId,
          code: dto.code,
          passed: dto.passed,
          testsPassed: dto.testsPassed,
          testsTotal: dto.testsTotal,
        },
      });
      return this.advance(tx, user.id, ctx.lessonId, {
        checkCompletion: dto.passed,
        markedRead: false,
      });
    });
    return this.progressResult(ctx, completed);
  }

  /** The "lesson read" button: finishes a lesson without exercises, never skips exercises. */
  async completeLesson(
    user: AuthUser,
    lessonId: string,
  ): Promise<LessonProgressResponseDto> {
    const ctx = await this.access.getLessonContext(user, lessonId);
    if (!ctx) throw notFound();
    this.access.assertCanSubmit(ctx);

    const completed = await this.prisma.$transaction(async (tx) => {
      await this.lockProgress(tx, user.id, ctx.lessonId);
      return this.advance(tx, user.id, ctx.lessonId, {
        checkCompletion: true,
        markedRead: true,
      });
    });
    return this.progressResult(ctx, completed);
  }

  /** Remembers the highest hint level the user has opened. Reading is enough, no order. */
  async openHint(
    user: AuthUser,
    exerciseId: string,
    level: number,
  ): Promise<HintResponseDto> {
    const { ctx } = await this.loadExercise(user, exerciseId);
    this.access.assertCanRead(ctx);
    if (!isValidHintLevel(level, await this.hintsCount(exerciseId))) {
      throw invalid('level', 'max');
    }

    const key = { userId_exerciseId: { userId: user.id, exerciseId } };
    const usage = await this.prisma.$transaction(async (tx) => {
      // "Insert if absent": two first requests at once must not collide on the primary key.
      await tx.exerciseHintUsage.createMany({
        data: [{ userId: user.id, exerciseId, maxLevel: level }],
        skipDuplicates: true,
      });
      // Conditional update: two requests at once can only raise the level, never lower it.
      await tx.exerciseHintUsage.updateMany({
        where: { userId: user.id, exerciseId, maxLevel: { lt: level } },
        data: { maxLevel: level },
      });
      return tx.exerciseHintUsage.findUniqueOrThrow({
        where: key,
        select: { maxLevel: true },
      });
    });
    return { openedLevel: usage.maxLevel };
  }

  async getSolution(
    user: AuthUser,
    exerciseId: string,
  ): Promise<SolutionResponseDto> {
    const { ctx } = await this.loadExercise(user, exerciseId);
    this.access.assertCanRead(ctx);
    await this.access.assertCanSeeSolution(
      user,
      exerciseId,
      await this.hintsCount(exerciseId),
    );
    // The only place besides the admin API where `solution` is selected.
    const { solution } = await this.prisma.exercise.findUniqueOrThrow({
      where: { id: exerciseId },
      select: { solution: true },
    });
    return { solution };
  }

  async getLessonState(
    user: AuthUser,
    lessonId: string,
  ): Promise<LessonStateResponseDto> {
    const ctx = await this.access.getLessonContext(user, lessonId);
    if (!ctx) throw notFound();
    this.access.assertCanRead(ctx);

    const exercises = await this.prisma.exercise.findMany({
      where: { lessonId, translations: visibleInRu },
      orderBy: { position: 'asc' },
      select: { id: true },
    });
    const ids = exercises.map((e) => e.id);
    const mine = { userId: user.id, exerciseId: { in: ids } };

    const [passed, last, hints] = await Promise.all([
      this.prisma.submission.findMany({
        where: { ...mine, passed: true },
        distinct: ['exerciseId'],
        select: { exerciseId: true },
      }),
      this.prisma.submission.findMany({
        where: mine,
        orderBy: { createdAt: 'desc' },
        distinct: ['exerciseId'],
        select: { exerciseId: true, code: true },
      }),
      this.prisma.exerciseHintUsage.findMany({
        where: mine,
        select: { exerciseId: true, maxLevel: true },
      }),
    ]);
    const passedIds = new Set(passed.map((s) => s.exerciseId));
    const codeById = new Map(last.map((s) => [s.exerciseId, s.code]));
    const levelById = new Map(hints.map((h) => [h.exerciseId, h.maxLevel]));

    return {
      exercises: ids.map((id) => ({
        exerciseId: id,
        passed: passedIds.has(id),
        openedHints: levelById.get(id) ?? 0,
        lastCode: codeById.get(id) ?? null,
      })),
    };
  }

  async getDashboard(
    user: AuthUser,
    locale: Locale,
  ): Promise<DashboardResponseDto> {
    const rows = await this.prisma.lessonProgress.findMany({
      where: { userId: user.id },
      select: {
        lessonId: true,
        status: true,
        updatedAt: true,
        lesson: { select: { courseId: true } },
      },
    });
    const byCourse = new Map<
      string,
      { lastActivity: Date; completedIds: Set<string> }
    >();
    for (const row of rows) {
      const entry = byCourse.get(row.lesson.courseId) ?? {
        lastActivity: row.updatedAt,
        completedIds: new Set<string>(),
      };
      if (row.updatedAt > entry.lastActivity) {
        entry.lastActivity = row.updatedAt;
      }
      if (row.status === 'COMPLETED') entry.completedIds.add(row.lessonId);
      byCourse.set(row.lesson.courseId, entry);
    }

    const courses = await this.prisma.course.findMany({
      where: {
        id: { in: [...byCourse.keys()] },
        isPublished: true,
        translations: visibleInRu,
      },
      select: {
        id: true,
        slug: true,
        access: true,
        translations: { where: translationWhere(locale) },
      },
    });

    const entries = [];
    for (const course of courses) {
      const picked = pickTranslation(course.translations, locale);
      const progress = byCourse.get(course.id);
      if (!picked || !progress) continue;

      const ordered = await this.access.loadCourseLessons(course.id);
      const completedLessons = ordered.filter((l) =>
        progress.completedIds.has(l.id),
      ).length;
      const courseAccess = await this.access.getCourseAccess(user, course);
      const states = getCourseLessonStates(
        ordered,
        courseAccess,
        progress.completedIds,
      );
      entries.push({
        card: {
          slug: course.slug,
          title: picked.translation.title,
          isFallback: picked.isFallback,
          completedLessons,
          totalLessons: ordered.length,
          percent: progressPercent(completedLessons, ordered.length),
          lastActivityAt: progress.lastActivity.toISOString(),
        },
        lastActivity: progress.lastActivity,
        continueLesson: pickContinueLesson(ordered, states),
      });
    }
    entries.sort((a, b) => b.lastActivity.getTime() - a.lastActivity.getTime());

    const next = entries.find((e) => e.continueLesson !== null);
    return {
      continue: next?.continueLesson
        ? {
            courseSlug: next.card.slug,
            courseTitle: next.card.title,
            lessonSlug: next.continueLesson.slug,
            lessonTitle: await this.lessonTitle(next.continueLesson.id, locale),
          }
        : null,
      courses: entries.map((e) => e.card),
    };
  }

  /** The exercise and the context of its lesson; NOT_FOUND for anything not shown. */
  private async loadExercise(user: AuthUser, exerciseId: string) {
    const exercise = await this.prisma.exercise.findFirst({
      where: { id: exerciseId, translations: visibleInRu },
      select: { id: true, lessonId: true },
    });
    if (!exercise) throw notFound();
    const ctx = await this.access.getLessonContext(user, exercise.lessonId);
    if (!ctx) throw notFound();
    return { exercise, ctx };
  }

  private async hintsCount(exerciseId: string): Promise<number> {
    const original = await this.prisma.exerciseTranslation.findFirst({
      where: { exerciseId, ...translationWhere('ru') },
      select: { hints: true },
    });
    return original?.hints.length ?? 0;
  }

  private async lessonTitle(lessonId: string, locale: Locale): Promise<string> {
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: {
        translations: {
          where: translationWhere(locale),
          select: { locale: true, status: true, title: true },
        },
      },
    });
    return (
      pickTranslation(lesson.translations, locale)?.translation.title ?? ''
    );
  }

  /** 60 submissions a minute per user (docs/ARCHITECTURE-BACKEND.md, section 12). */
  private async assertWithinSubmissionLimit(userId: string): Promise<void> {
    const recent = await this.prisma.submission.count({
      where: { userId, createdAt: { gte: new Date(Date.now() - 60_000) } },
    });
    if (recent >= SUBMISSIONS_PER_MINUTE) {
      throw new AppException(
        ErrorCode.RATE_LIMITED,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * One user's progress in one lesson changes one request at a time: two exercises
   * submitted at once must not both miss each other's result and leave the lesson open.
   */
  private async lockProgress(
    tx: Prisma.TransactionClient,
    userId: string,
    lessonId: string,
  ): Promise<void> {
    const key = progressLockKey(userId, lessonId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}::text))`;
  }

  /** Marks the lesson as started and, if asked, completed. Returns whether it is completed now. */
  private async advance(
    tx: Prisma.TransactionClient,
    userId: string,
    lessonId: string,
    options: { checkCompletion: boolean; markedRead: boolean },
  ): Promise<boolean> {
    const where = { userId_lessonId: { userId, lessonId } };
    const progress = await tx.lessonProgress.upsert({
      where,
      create: { userId, lessonId, status: 'IN_PROGRESS' },
      // Any activity moves "last activity" of the course on the dashboard.
      update: { updatedAt: new Date() },
      select: { status: true },
    });
    if (progress.status === 'COMPLETED') return true;
    if (!options.checkCompletion) return false;

    const exercises = await tx.exercise.findMany({
      where: { lessonId, translations: visibleInRu },
      select: { id: true },
    });
    const exerciseIds = exercises.map((e) => e.id);
    const passed = await tx.submission.findMany({
      where: { userId, exerciseId: { in: exerciseIds }, passed: true },
      distinct: ['exerciseId'],
      select: { exerciseId: true },
    });
    const done = isLessonDone({
      exerciseIds,
      passedExerciseIds: new Set(passed.map((s) => s.exerciseId)),
      markedRead: options.markedRead,
    });
    if (!done) return false;

    await tx.lessonProgress.update({
      where,
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    return true;
  }

  private progressResult(
    ctx: LessonContext,
    completed: boolean,
  ): LessonProgressResponseDto {
    const next = completed ? nextLessonOf(ctx.ordered, ctx.index) : null;
    return {
      lessonCompleted: completed,
      nextLesson: next
        ? { courseSlug: ctx.course.slug, slug: next.slug }
        : null,
    };
  }
}
