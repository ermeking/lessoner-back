import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import type {
  AdminExerciseStatResponseDto,
  AdminOverviewResponseDto,
} from '../src/modules/stats/dto/stats-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons, createUser } from './factories';
import { createTestApp, loginAs, resetDb } from './setup';

const SOME_ID = '00000000-0000-4000-8000-000000000000';
const DAY = 24 * 60 * 60 * 1000;
const errorOf = (res: { body: unknown }) =>
  res.body as { code: string; details?: { field: string; rule: string }[] };

describe('stats: статистика заданий и обзор (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let reviewer: string; // cookie

  beforeAll(async () => {
    app = await createTestApp();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    await resetDb(app);
    reviewer = (await loginAs(app, 'REVIEWER')).cookie;
  });
  afterAll(async () => {
    await app.close();
  });

  const get = (path: string, cookie?: string) => {
    const req = request(server).get(`/api/v1/admin/stats${path}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const exerciseStats = async (query = '') =>
    (await get(`/exercises${query}`, reviewer).expect(200))
      .body as AdminExerciseStatResponseDto[];

  /**
   * Submissions of one user to one exercise in the order given: `true` is a passed attempt.
   * Times are set explicitly, so "the first success" does not depend on how fast the test runs.
   */
  let clock = Date.now() - 3 * DAY;
  const attempts = async (
    userId: string,
    exerciseId: string,
    results: boolean[],
    at?: Date,
  ) => {
    for (const passed of results) {
      clock += 1000;
      await prisma.submission.create({
        data: {
          userId,
          exerciseId,
          code: 'code',
          passed,
          testsPassed: passed ? 1 : 0,
          testsTotal: 1,
          createdAt: at ?? new Date(clock),
        },
      });
    }
  };

  /**
   * Course A: exercises a1, a2, a3. Course B: b1.
   *   a1: u1 F F P (3 to success), u2 P (1), u3 F F (never), u4 F P P (2; later passes don't count)
   *       → 4 tried, 3 passed, 9 submissions, rate 0.75, median of [3, 1, 2] = 2
   *   a2: u1 P (1), u2 F F F P (4), u3 F F → 3 tried, 2 passed, 7 submissions, rate 2/3, median of [1, 4] = 2.5
   *   a3: nobody
   *   b1: u1 F → 1 tried, 0 passed, rate 0, no median
   */
  const seedScenario = async () => {
    const a = await createCourseWithLessons(app, { lessons: 3 });
    const b = await createCourseWithLessons(app, { lessons: 1 });
    const [u1, u2, u3, u4] = await Promise.all(
      [1, 2, 3, 4].map(() => createUser(app)),
    );
    const [a1, a2, a3] = a.exercises;
    const [b1] = b.exercises;
    await attempts(u1.id, a1.id, [false, false, true]);
    await attempts(u2.id, a1.id, [true]);
    await attempts(u3.id, a1.id, [false, false]);
    await attempts(u4.id, a1.id, [false, true, true]);
    await attempts(u1.id, a2.id, [true]);
    await attempts(u2.id, a2.id, [false, false, false, true]);
    await attempts(u3.id, a2.id, [false, false]);
    await attempts(u1.id, b1.id, [false]);
    return { a, b, a1, a2, a3, b1 };
  };

  describe('права ролей', () => {
    const paths = ['/exercises', '/overview'];

    it.each(paths)('гость: GET %s → 401 UNAUTHORIZED', async (path) => {
      const res = await get(path).expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it.each(paths)('STUDENT: GET %s → 403 FORBIDDEN', async (path) => {
      const { cookie } = await loginAs(app, 'STUDENT');
      const res = await get(path, cookie).expect(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    });

    it.each(paths)('REVIEWER и ADMIN: GET %s → 200', async (path) => {
      await get(path, reviewer).expect(200);
      const { cookie } = await loginAs(app, 'ADMIN');
      await get(path, cookie).expect(200);
    });
  });

  describe('GET /admin/stats/exercises', () => {
    it('считает пользователей, долю успеха и медиану попыток до первой сдачи', async () => {
      const { a, b, a1, a2, a3, b1 } = await seedScenario();

      const items = await exerciseStats();
      const byId = new Map(items.map((i) => [i.exerciseId, i]));

      expect(items).toHaveLength(4);
      expect(byId.get(a1.id)).toMatchObject({
        exerciseSlug: 'exercise-1',
        lessonSlug: 'lesson-1',
        courseSlug: a.course.slug,
        attemptedUsers: 4,
        succeededUsers: 3,
        totalSubmissions: 9,
        successRate: 0.75,
        medianAttemptsToSuccess: 2,
      });
      expect(byId.get(a2.id)).toMatchObject({
        attemptedUsers: 3,
        succeededUsers: 2,
        totalSubmissions: 7,
        medianAttemptsToSuccess: 2.5,
      });
      expect(byId.get(a2.id)?.successRate).toBeCloseTo(2 / 3, 10);
      expect(byId.get(b1.id)).toMatchObject({
        courseSlug: b.course.slug,
        attemptedUsers: 1,
        succeededUsers: 0,
        totalSubmissions: 1,
        successRate: 0,
        medianAttemptsToSuccess: null,
      });
      expect(byId.get(a3.id)).toMatchObject({
        attemptedUsers: 0,
        succeededUsers: 0,
        totalSubmissions: 0,
        successRate: null,
        medianAttemptsToSuccess: null,
      });
    });

    it('по умолчанию самые трудные первыми, задания без попыток в конце', async () => {
      const { a1, a2, a3, b1 } = await seedScenario();

      const items = await exerciseStats();

      expect(items.map((i) => i.exerciseId)).toEqual([
        b1.id,
        a2.id,
        a1.id,
        a3.id,
      ]);
    });

    it('order=desc ставит самые лёгкие первыми, без попыток всё равно в конце', async () => {
      const { a1, a2, a3, b1 } = await seedScenario();

      const items = await exerciseStats('?order=desc');

      expect(items.map((i) => i.exerciseId)).toEqual([
        a1.id,
        a2.id,
        b1.id,
        a3.id,
      ]);
    });

    it('courseId оставляет задания одного курса и не берёт чужие сдачи', async () => {
      const { a, b, a1, a2, a3, b1 } = await seedScenario();

      const onlyA = await exerciseStats(`?courseId=${a.course.id}`);
      const onlyB = await exerciseStats(`?courseId=${b.course.id}`);

      expect(onlyA.map((i) => i.exerciseId)).toEqual([a2.id, a1.id, a3.id]);
      expect(onlyA.find((i) => i.exerciseId === a1.id)?.totalSubmissions).toBe(
        9,
      );
      expect(onlyB.map((i) => i.exerciseId)).toEqual([b1.id]);
    });

    it('неизвестный курс — пустой список', async () => {
      await seedScenario();

      expect(await exerciseStats(`?courseId=${SOME_ID}`)).toEqual([]);
    });

    it('пока сдач нет, задания всё равно перечислены, без доли и медианы', async () => {
      const { exercises } = await createCourseWithLessons(app, { lessons: 2 });

      const items = await exerciseStats();

      expect(items.map((i) => i.exerciseId).sort()).toEqual(
        exercises.map((e) => e.id).sort(),
      );
      expect(items.every((i) => i.successRate === null)).toBe(true);
      expect(items.every((i) => i.medianAttemptsToSuccess === null)).toBe(true);
    });

    it('один пользователь считается один раз, сколько бы сдач ни сделал', async () => {
      const { exercises } = await createCourseWithLessons(app, { lessons: 1 });
      const user = await createUser(app);
      await attempts(user.id, exercises[0].id, [
        false,
        false,
        false,
        true,
        true,
        true,
      ]);

      const [item] = await exerciseStats();

      expect(item).toMatchObject({
        attemptedUsers: 1,
        succeededUsers: 1,
        totalSubmissions: 6,
        successRate: 1,
        medianAttemptsToSuccess: 4,
      });
    });

    it('«первая сдача» определяется временем, а не порядком записи', async () => {
      const { exercises } = await createCourseWithLessons(app, { lessons: 1 });
      const user = await createUser(app);
      const t = Date.now() - DAY;
      // Written out of order: the pass is stored first but happened third.
      await attempts(user.id, exercises[0].id, [true], new Date(t + 3000));
      await attempts(user.id, exercises[0].id, [false], new Date(t + 1000));
      await attempts(user.id, exercises[0].id, [false], new Date(t + 2000));

      const [item] = await exerciseStats();

      expect(item.medianAttemptsToSuccess).toBe(3);
    });

    it('название берётся любое доступное: ru, затем ky, затем en; нет переводов — null', async () => {
      const { exercises } = await createCourseWithLessons(app, { lessons: 3 });
      const [ru, ky, none] = exercises;
      await prisma.exerciseTranslation.create({
        data: {
          exerciseId: ky.id,
          locale: 'ky',
          status: 'DRAFT',
          title: 'Тапшырма',
          statement: 'x',
          hints: [],
        },
      });
      await prisma.exerciseTranslation.deleteMany({
        where: { exerciseId: { in: [ky.id, none.id] }, locale: 'ru' },
      });
      await prisma.exerciseTranslation.create({
        data: {
          exerciseId: ky.id,
          locale: 'en',
          status: 'PUBLISHED',
          title: 'English title',
          statement: 'x',
          hints: [],
        },
      });
      await prisma.exerciseTranslation.deleteMany({
        where: { exerciseId: none.id },
      });

      const items = await exerciseStats();
      const title = (id: string) =>
        items.find((i) => i.exerciseId === id)?.exerciseTitle;

      expect(title(ru.id)).toBe('Задание');
      expect(title(ky.id)).toBe('Тапшырма');
      expect(title(none.id)).toBeNull();
    });

    it('в ответе нет решений, кода сдач и данных пользователей', async () => {
      await seedScenario();

      const res = await get('/exercises', reviewer).expect(200);

      expect(JSON.stringify(res.body)).not.toMatch(
        /SECRET_SOLUTION_MARKER|code|email|userId|passwordHash/,
      );
    });

    it.each([['courseId=abc'], ['order=up'], ['order=ASC'], ['unknown=1']])(
      '?%s → 400 VALIDATION_ERROR',
      async (query) => {
        const res = await get(`/exercises?${query}`, reviewer).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      },
    );
  });

  describe('GET /admin/stats/overview', () => {
    it('нули на пустой базе (кроме самого редактора)', async () => {
      const res = await get('/overview', reviewer).expect(200);

      expect(res.body).toEqual({
        usersTotal: 1,
        newUsersLast7Days: 1,
        submissionsLast7Days: 0,
        completedLessonsTotal: 0,
      });
    });

    it('считает пользователей, сдачи и завершённые уроки; окно — 7 суток', async () => {
      const { exercises, lessons } = await createCourseWithLessons(app, {
        lessons: 3,
      });
      const old = await createUser(app);
      const fresh = await createUser(app);
      await prisma.user.update({
        where: { id: old.id },
        data: { createdAt: new Date(Date.now() - 10 * DAY) },
      });
      await attempts(fresh.id, exercises[0].id, [false, true]);
      await attempts(old.id, exercises[1].id, [true]);
      await attempts(
        old.id,
        exercises[0].id,
        [false, false],
        new Date(Date.now() - 8 * DAY),
      );
      await prisma.lessonProgress.createMany({
        data: [
          {
            userId: fresh.id,
            lessonId: lessons[0].id,
            status: 'COMPLETED',
            completedAt: new Date(),
          },
          {
            userId: old.id,
            lessonId: lessons[0].id,
            status: 'COMPLETED',
            completedAt: new Date(Date.now() - 20 * DAY),
          },
          {
            userId: old.id,
            lessonId: lessons[1].id,
            status: 'IN_PROGRESS',
          },
        ],
      });

      const res = await get('/overview', reviewer).expect(200);

      expect(res.body as AdminOverviewResponseDto).toEqual({
        usersTotal: 3, // the reviewer, old and fresh
        newUsersLast7Days: 2, // the reviewer and fresh
        submissionsLast7Days: 3,
        completedLessonsTotal: 2,
      });
    });
  });
});
