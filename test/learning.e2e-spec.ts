import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import type {
  CourseDetailDto,
  LessonDetailDto,
} from '../src/modules/catalog/dto/catalog-response.dto';
import type {
  DashboardResponseDto,
  HintResponseDto,
  LessonProgressResponseDto,
  LessonStateResponseDto,
  SolutionResponseDto,
} from '../src/modules/learning/dto/learning-response.dto';
import {
  MAX_CODE_BYTES,
  progressLockKey,
} from '../src/modules/learning/learning.rules';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons } from './factories';
import { createTestApp, loginAs, ORIGIN, resetDb } from './setup';

const SOLUTION_MARKER = 'SECRET_SOLUTION_MARKER';
const errorOf = (res: { body: unknown }) =>
  res.body as { code: string; details?: { field: string; rule: string }[] };

describe('learning: сдачи, прогресс, подсказки, эталоны, кабинет (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    await resetDb(app);
  });
  afterAll(async () => {
    await app.close();
  });

  const post = (path: string, cookie?: string) => {
    const req = request(server)
      .post(`/api/v1/learning${path}`)
      .set('Origin', ORIGIN);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const get = (path: string, cookie?: string) => {
    const req = request(server).get(`/api/v1/learning${path}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const result = {
    pass: { code: 'return 1;', passed: true, testsPassed: 3, testsTotal: 3 },
    fail: { code: 'return 0;', passed: false, testsPassed: 1, testsTotal: 3 },
  };
  const submit = (
    cookie: string,
    exerciseId: string,
    body: Record<string, unknown> = result.pass,
  ) => post(`/exercises/${exerciseId}/submissions`, cookie).send(body);
  const openHint = (cookie: string, exerciseId: string, level: number) =>
    post(`/exercises/${exerciseId}/hints`, cookie).send({ level });
  const progressOf = (userId: string, lessonId: string) =>
    prisma.lessonProgress.findUnique({
      where: { userId_lessonId: { userId, lessonId } },
    });

  /** One more exercise in a lesson (the factory makes one per lesson). */
  const addExercise = (
    lessonId: string,
    position: number,
    options: { published?: boolean; hints?: string[] } = {},
  ) =>
    prisma.exercise.create({
      data: {
        lessonId,
        slug: `extra-${position}`,
        position,
        starterCode: '',
        solution: SOLUTION_MARKER,
        tests: '',
        translations: {
          create: {
            locale: 'ru',
            status: options.published === false ? 'DRAFT' : 'PUBLISHED',
            title: `Задание ${position}`,
            statement: 'Условие',
            hints: options.hints ?? ['1', '2', '3'],
          },
        },
      },
    });

  /** A lesson without exercises, at the end of the course's only module. */
  const addTextLesson = (
    courseId: string,
    moduleId: string,
    position: number,
    options: { published?: boolean } = {},
  ) =>
    prisma.lesson.create({
      data: {
        courseId,
        moduleId,
        slug: `text-${position}`,
        position,
        translations: {
          create: {
            locale: 'ru',
            status: options.published === false ? 'DRAFT' : 'PUBLISHED',
            title: `Текстовый урок ${position}`,
            body: 'Только чтение',
          },
        },
      },
    });

  const grant = (userId: string, courseId: string) =>
    prisma.accessGrant.create({
      data: { userId, courseId, source: 'MANUAL' },
    });

  describe('доступ к эндпоинтам', () => {
    const ID = '00000000-0000-4000-8000-000000000000';
    it.each([
      ['POST', `/exercises/${ID}/submissions`],
      ['POST', `/lessons/${ID}/complete`],
      ['POST', `/exercises/${ID}/hints`],
      ['GET', `/exercises/${ID}/solution`],
      ['GET', `/lessons/${ID}/state`],
      ['GET', '/dashboard'],
    ])('гость получает 401 UNAUTHORIZED: %s %s', async (method, path) => {
      const req =
        method === 'POST'
          ? post(path).send(result.pass)
          : request(server).get(`/api/v1/learning${path}`);
      const res = await req.expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it('несуществующее задание и урок — 404 NOT_FOUND', async () => {
      const { cookie } = await loginAs(app);
      for (const res of [
        await submit(cookie, ID).expect(404),
        await post(`/lessons/${ID}/complete`, cookie).expect(404),
        await openHint(cookie, ID, 1).expect(404),
        await get(`/exercises/${ID}/solution`, cookie).expect(404),
        await get(`/lessons/${ID}/state`, cookie).expect(404),
      ]) {
        expect(errorOf(res).code).toBe('NOT_FOUND');
      }
    });

    it('id не в формате uuid — VALIDATION_ERROR', async () => {
      const { cookie } = await loginAs(app);
      const res = await submit(cookie, 'not-a-uuid').expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      expect(errorOf(res).details?.map((d) => d.field)).toContain('id');
    });

    it('запрос с чужого Origin отклоняется ORIGIN_FORBIDDEN, ничего не сохраняется', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      const res = await request(server)
        .post(`/api/v1/learning/exercises/${exercises[0].id}/submissions`)
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie)
        .send(result.pass)
        .expect(403);

      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
      expect(await prisma.submission.count()).toBe(0);
    });

    it('заблокированный пользователь получает 403 USER_BLOCKED', async () => {
      const { user, cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });

      const res = await submit(cookie, exercises[0].id).expect(403);

      expect(errorOf(res).code).toBe('USER_BLOCKED');
      expect(await prisma.submission.count()).toBe(0);
    });
  });

  describe('POST /learning/exercises/:id/submissions', () => {
    it('успешная сдача единственного задания завершает урок и называет следующий', async () => {
      const { user, cookie } = await loginAs(app);
      const { course, lessons, exercises } = await createCourseWithLessons(
        app,
        { lessons: 2 },
      );

      const res = await submit(cookie, exercises[0].id).expect(201);

      expect(res.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: true,
        nextLesson: { courseSlug: course.slug, slug: 'lesson-2' },
      });
      const progress = await progressOf(user.id, lessons[0].id);
      expect(progress?.status).toBe('COMPLETED');
      expect(progress?.completedAt).not.toBeNull();
      const saved = await prisma.submission.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(saved).toMatchObject({
        exerciseId: exercises[0].id,
        code: result.pass.code,
        passed: true,
        testsPassed: 3,
        testsTotal: 3,
      });
    });

    it('последний урок курса завершается без следующего', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app, { lessons: 1 });

      const res = await submit(cookie, exercises[0].id).expect(201);

      expect(res.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: true,
        nextLesson: null,
      });
    });

    it('неуспешная сдача сохраняется, урок остаётся начатым, следующий не называется', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app, {
        lessons: 2,
      });

      const res = await submit(cookie, exercises[0].id, result.fail).expect(
        201,
      );

      expect(res.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: false,
        nextLesson: null,
      });
      expect((await progressOf(user.id, lessons[0].id))?.status).toBe(
        'IN_PROGRESS',
      );
      expect(
        await prisma.submission.findFirstOrThrow({
          where: { userId: user.id },
        }),
      ).toMatchObject({ passed: false, testsPassed: 1, testsTotal: 3 });
    });

    it('хранятся все попытки, а не только последняя', async () => {
      const { user, cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      await submit(cookie, exercises[0].id, result.fail).expect(201);
      await submit(cookie, exercises[0].id, result.fail).expect(201);
      await submit(cookie, exercises[0].id, result.pass).expect(201);
      await submit(cookie, exercises[0].id, result.pass).expect(201);

      expect(
        await prisma.submission.count({ where: { userId: user.id } }),
      ).toBe(4);
    });

    it('урок с двумя заданиями завершается только после обоих', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app, {
        lessons: 2,
      });
      const second = await addExercise(lessons[0].id, 2);

      const first = await submit(cookie, exercises[0].id).expect(201);
      expect((first.body as LessonProgressResponseDto).lessonCompleted).toBe(
        false,
      );
      expect((await progressOf(user.id, lessons[0].id))?.status).toBe(
        'IN_PROGRESS',
      );

      const last = await submit(cookie, second.id).expect(201);
      expect((last.body as LessonProgressResponseDto).lessonCompleted).toBe(
        true,
      );
      expect((await progressOf(user.id, lessons[0].id))?.status).toBe(
        'COMPLETED',
      );
    });

    it('неуспешная сдача второго задания не завершает урок', async () => {
      const { cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      const second = await addExercise(lessons[0].id, 2);

      await submit(cookie, exercises[0].id).expect(201);
      const res = await submit(cookie, second.id, result.fail).expect(201);

      expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
        false,
      );
    });

    it('много заданий одного урока, сданных одновременно, не теряют завершение урока', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      const all = [exercises[0]];
      for (let position = 2; position <= 8; position++) {
        all.push(await addExercise(lessons[0].id, position));
      }

      const responses = await Promise.all(
        all.map((exercise) => submit(cookie, exercise.id)),
      );

      expect(responses.map((r) => r.status)).toEqual(all.map(() => 201));
      // Each request alone could miss the others' results; the lesson must still end up completed.
      expect((await progressOf(user.id, lessons[0].id))?.status).toBe(
        'COMPLETED',
      );
      expect(
        responses.some(
          (r) => (r.body as LessonProgressResponseDto).lessonCompleted,
        ),
      ).toBe(true);
    });

    it('сдачи одного ученика в одном уроке идут по одной, чужие и в другом уроке не ждут', async () => {
      const { user, cookie } = await loginAs(app);
      const other = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);

      // Hold the lock of this user's lesson, as a request in the middle of its work would.
      let release!: () => void;
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      const holder = prisma.$transaction(
        async (tx) => {
          const key = progressLockKey(user.id, lessons[0].id);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}::text))`;
          held();
          await released;
        },
        { timeout: 20_000 },
      );
      await holding;

      const blocked = submit(cookie, exercises[0].id).then((res) => res);
      // Another learner is not held up by it.
      await submit(other.cookie, exercises[0].id).expect(201);
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(
        await prisma.submission.count({ where: { userId: user.id } }),
      ).toBe(0);

      release();
      await holder;
      expect((await blocked).status).toBe(201);
      expect(
        await prisma.submission.count({ where: { userId: user.id } }),
      ).toBe(1);
    });

    it('повторная успешная сдача завершённого урока не меняет дату завершения', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      await submit(cookie, exercises[0].id).expect(201);
      const before = await progressOf(user.id, lessons[0].id);

      const res = await submit(cookie, exercises[0].id).expect(201);

      expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
        true,
      );
      const after = await progressOf(user.id, lessons[0].id);
      expect(after?.status).toBe('COMPLETED');
      expect(after?.completedAt).toEqual(before?.completedAt);
    });

    it('неуспешная сдача завершённого урока его не «откатывает»', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      await submit(cookie, exercises[0].id).expect(201);

      const res = await submit(cookie, exercises[0].id, result.fail).expect(
        201,
      );

      expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
        true,
      );
      expect((await progressOf(user.id, lessons[0].id))?.status).toBe(
        'COMPLETED',
      );
    });

    describe('порядок уроков (DOMAIN 5.3.3)', () => {
      it('сдача во второй урок при незавершённом первом — 403 LESSON_LOCKED, ничего не сохраняется', async () => {
        const { user, cookie } = await loginAs(app);
        const { lessons, exercises } = await createCourseWithLessons(app, {
          lessons: 2,
        });

        const res = await submit(cookie, exercises[1].id).expect(403);

        expect(errorOf(res).code).toBe('LESSON_LOCKED');
        expect(await prisma.submission.count()).toBe(0);
        expect(await progressOf(user.id, lessons[1].id)).toBeNull();
      });

      it('после завершения первого урока второй принимает сдачи', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app, {
          lessons: 2,
        });

        await submit(cookie, exercises[0].id).expect(201);
        await submit(cookie, exercises[1].id).expect(201);
      });

      it('неуспешные сдачи первого урока не открывают второй', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app, {
          lessons: 2,
        });

        await submit(cookie, exercises[0].id, result.fail).expect(201);
        const res = await submit(cookie, exercises[1].id).expect(403);

        expect(errorOf(res).code).toBe('LESSON_LOCKED');
      });

      it('порядок считается по модулям, затем по урокам', async () => {
        const { cookie } = await loginAs(app);
        const { course, module, exercises } = await createCourseWithLessons(
          app,
          { lessons: 1 },
        );
        // A second module that comes before the first one.
        const earlier = await prisma.module.create({
          data: {
            courseId: course.id,
            slug: 'module-0',
            position: 0,
            translations: {
              create: { locale: 'ru', status: 'PUBLISHED', title: 'Модуль 0' },
            },
          },
        });
        const lesson = await prisma.lesson.create({
          data: {
            courseId: course.id,
            moduleId: earlier.id,
            slug: 'intro',
            position: 1,
            translations: {
              create: {
                locale: 'ru',
                status: 'PUBLISHED',
                title: 'Введение',
                body: '.',
              },
            },
          },
        });
        const introExercise = await prisma.exercise.create({
          data: {
            lessonId: lesson.id,
            slug: 'intro-1',
            position: 1,
            starterCode: '',
            solution: '',
            tests: '',
            translations: {
              create: {
                locale: 'ru',
                status: 'PUBLISHED',
                title: 'З',
                statement: 'У',
                hints: ['1'],
              },
            },
          },
        });
        expect(module.position).toBe(1);

        const locked = await submit(cookie, exercises[0].id).expect(403);
        expect(errorOf(locked).code).toBe('LESSON_LOCKED');

        await submit(cookie, introExercise.id).expect(201);
        await submit(cookie, exercises[0].id).expect(201);
      });

      it('скрытый урок посреди курса не блокирует следующий', async () => {
        const { cookie } = await loginAs(app);
        const { course, module, exercises } = await createCourseWithLessons(
          app,
          { lessons: 2 },
        );
        // Lesson 2 gets no published text: it is hidden; the old second becomes the third.
        await prisma.lessonTranslation.updateMany({
          where: { lesson: { slug: 'lesson-2' } },
          data: { status: 'DRAFT' },
        });
        const third = await addTextLesson(course.id, module.id, 3);

        await submit(cookie, exercises[0].id).expect(201);
        const res = await post(`/lessons/${third.id}/complete`, cookie).expect(
          200,
        );

        expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
          true,
        );
      });
    });

    describe('платные курсы (DOMAIN 5.2)', () => {
      it('обычный урок платного курса без доступа — 403 COURSE_NOT_PURCHASED', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app, {
          access: 'PAID',
          lessons: 2,
        });

        const res = await submit(cookie, exercises[0].id).expect(403);

        expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
        expect(await prisma.submission.count()).toBe(0);
      });

      it('превью-урок платного курса принимает сдачи и без доступа, следующий — нет', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app, {
          access: 'PAID',
          lessons: 2,
          previewLessons: [0],
        });

        const first = await submit(cookie, exercises[0].id).expect(201);
        expect((first.body as LessonProgressResponseDto).lessonCompleted).toBe(
          true,
        );
        const second = await submit(cookie, exercises[1].id).expect(403);
        expect(errorOf(second).code).toBe('COURSE_NOT_PURCHASED');
      });

      it('с доступом к курсу сдачи принимаются по порядку', async () => {
        const { user, cookie } = await loginAs(app);
        const { course, exercises } = await createCourseWithLessons(app, {
          access: 'PAID',
          lessons: 2,
        });
        await grant(user.id, course.id);

        await submit(cookie, exercises[0].id).expect(201);
        await submit(cookie, exercises[1].id).expect(201);
      });

      it('доступ к чужому курсу не открывает этот', async () => {
        const { user, cookie } = await loginAs(app);
        const owned = await createCourseWithLessons(app, { access: 'PAID' });
        const other = await createCourseWithLessons(app, { access: 'PAID' });
        await grant(user.id, owned.course.id);

        const res = await submit(cookie, other.exercises[0].id).expect(403);

        expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
      });

      it('доступ другого пользователя не помогает', async () => {
        const { cookie } = await loginAs(app);
        const buyer = await loginAs(app);
        const { course, exercises } = await createCourseWithLessons(app, {
          access: 'PAID',
        });
        await grant(buyer.user.id, course.id);

        const res = await submit(cookie, exercises[0].id).expect(403);

        expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
      });
    });

    describe('что не видно, того нет — 404', () => {
      it('курс не опубликован', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app, {
          isPublished: false,
        });
        const res = await submit(cookie, exercises[0].id).expect(404);
        expect(errorOf(res).code).toBe('NOT_FOUND');
      });

      it('у урока нет опубликованного русского текста', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);
        await prisma.lessonTranslation.updateMany({
          data: { status: 'DRAFT' },
        });
        const res = await submit(cookie, exercises[0].id).expect(404);
        expect(errorOf(res).code).toBe('NOT_FOUND');
      });

      it('у задания нет опубликованного русского текста', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);
        await prisma.exerciseTranslation.updateMany({
          data: { status: 'REVIEW' },
        });
        const res = await submit(cookie, exercises[0].id).expect(404);
        expect(errorOf(res).code).toBe('NOT_FOUND');
      });

      it('скрытое задание не мешает завершить урок', async () => {
        const { cookie } = await loginAs(app);
        const { lessons, exercises } = await createCourseWithLessons(app);
        await addExercise(lessons[0].id, 2, { published: false });

        const res = await submit(cookie, exercises[0].id).expect(201);

        expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
          true,
        );
      });
    });

    describe('проверка входных данных', () => {
      it.each([
        ['код не строка', { ...result.pass, code: 42 }, 'code'],
        ['нет кода', { passed: true, testsPassed: 1, testsTotal: 1 }, 'code'],
        ['passed не boolean', { ...result.pass, passed: 'yes' }, 'passed'],
        [
          'testsPassed отрицательный',
          { ...result.pass, testsPassed: -1 },
          'testsPassed',
        ],
        [
          'testsPassed дробный',
          { ...result.pass, testsPassed: 1.5 },
          'testsPassed',
        ],
        [
          'testsTotal слишком большой',
          { ...result.pass, testsTotal: 10_001 },
          'testsTotal',
        ],
        [
          'testsPassed больше testsTotal',
          { ...result.pass, testsPassed: 4, testsTotal: 3 },
          'testsPassed',
        ],
      ])(
        '%s: VALIDATION_ERROR, ничего не сохраняется',
        async (_, body, field) => {
          const { cookie } = await loginAs(app);
          const { exercises } = await createCourseWithLessons(app);

          const res = await submit(cookie, exercises[0].id, body).expect(400);

          expect(errorOf(res).code).toBe('VALIDATION_ERROR');
          expect(errorOf(res).details?.map((d) => d.field)).toContain(field);
          expect(await prisma.submission.count()).toBe(0);
        },
      );

      it('лишние поля (userId, lessonCompleted) отклоняются', async () => {
        const { cookie } = await loginAs(app);
        const other = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        const res = await submit(cookie, exercises[0].id, {
          ...result.pass,
          userId: other.user.id,
          lessonCompleted: true,
        }).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        expect(await prisma.submission.count()).toBe(0);
      });
    });

    describe('размер кода (DOMAIN 6: 50 КБ)', () => {
      it('код ровно в 50 КБ принимается', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        await submit(cookie, exercises[0].id, {
          ...result.pass,
          code: 'a'.repeat(MAX_CODE_BYTES),
        }).expect(201);
      });

      it('код на байт больше — 413 PAYLOAD_TOO_LARGE, ничего не сохраняется', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        const res = await submit(cookie, exercises[0].id, {
          ...result.pass,
          code: 'a'.repeat(MAX_CODE_BYTES + 1),
        }).expect(413);

        expect(errorOf(res).code).toBe('PAYLOAD_TOO_LARGE');
        expect(await prisma.submission.count()).toBe(0);
      });

      it('размер считается в байтах: кириллица занимает два байта на букву', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        const res = await submit(cookie, exercises[0].id, {
          ...result.pass,
          code: 'я'.repeat(MAX_CODE_BYTES / 2 + 1),
        }).expect(413);

        expect(errorOf(res).code).toBe('PAYLOAD_TOO_LARGE');
      });

      it('тело запроса сильно больше лимита парсера — тоже 413 PAYLOAD_TOO_LARGE в JSON', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        const res = await submit(cookie, exercises[0].id, {
          ...result.pass,
          code: 'a'.repeat(300_000),
        }).expect(413);

        expect(errorOf(res).code).toBe('PAYLOAD_TOO_LARGE');
        expect(await prisma.submission.count()).toBe(0);
      });

      it('битый JSON — 400 VALIDATION_ERROR, а не 500', async () => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        const res = await post(
          `/exercises/${exercises[0].id}/submissions`,
          cookie,
        )
          .set('Content-Type', 'application/json')
          .send('{"code": ')
          .expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      });
    });

    describe('лимит 60 сдач в минуту на пользователя', () => {
      const fillMinute = (userId: string, exerciseId: string, count: number) =>
        prisma.submission.createMany({
          data: Array.from({ length: count }, () => ({
            userId,
            exerciseId,
            code: '',
            passed: false,
            testsPassed: 0,
            testsTotal: 1,
          })),
        });

      it('61-я сдача за минуту — 429 RATE_LIMITED и не сохраняется', async () => {
        const { user, cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);
        await fillMinute(user.id, exercises[0].id, 60);

        const res = await submit(cookie, exercises[0].id).expect(429);

        expect(errorOf(res).code).toBe('RATE_LIMITED');
        expect(await prisma.submission.count()).toBe(60);
      });

      it('59 сдач за минуту ещё не мешают', async () => {
        const { user, cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);
        await fillMinute(user.id, exercises[0].id, 59);

        await submit(cookie, exercises[0].id).expect(201);
      });

      it('сдачи старше минуты не считаются', async () => {
        const { user, cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);
        await fillMinute(user.id, exercises[0].id, 60);
        await prisma.submission.updateMany({
          data: { createdAt: new Date(Date.now() - 120_000) },
        });

        await submit(cookie, exercises[0].id).expect(201);
      });

      it('лимит у каждого пользователя свой', async () => {
        const busy = await loginAs(app);
        const other = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);
        await fillMinute(busy.user.id, exercises[0].id, 60);

        await submit(busy.cookie, exercises[0].id).expect(429);
        await submit(other.cookie, exercises[0].id).expect(201);
      });
    });

    it('прогресс и сдачи одного пользователя не видны другому', async () => {
      const first = await loginAs(app);
      const second = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app, {
        lessons: 2,
      });

      await submit(first.cookie, exercises[0].id).expect(201);

      expect(await progressOf(second.user.id, lessons[0].id)).toBeNull();
      // The second user still has a locked second lesson.
      const res = await submit(second.cookie, exercises[1].id).expect(403);
      expect(errorOf(res).code).toBe('LESSON_LOCKED');
    });

    it('в ответе нет эталонного решения', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      const res = await submit(cookie, exercises[0].id).expect(201);

      expect(JSON.stringify(res.body)).not.toContain(SOLUTION_MARKER);
    });
  });

  describe('POST /learning/lessons/:id/complete', () => {
    it('урок без заданий завершается кнопкой и называет следующий', async () => {
      const { user, cookie } = await loginAs(app);
      const { course, module, lessons } = await createCourseWithLessons(app, {
        lessons: 1,
      });
      const text = await addTextLesson(course.id, module.id, 2);
      const after = await addTextLesson(course.id, module.id, 3);
      await prisma.lessonProgress.create({
        data: {
          userId: user.id,
          lessonId: lessons[0].id,
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });

      const res = await post(`/lessons/${text.id}/complete`, cookie).expect(
        200,
      );

      expect(res.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: true,
        nextLesson: { courseSlug: course.slug, slug: after.slug },
      });
      expect((await progressOf(user.id, text.id))?.status).toBe('COMPLETED');
    });

    it('повторное нажатие ничего не ломает', async () => {
      const { user, cookie } = await loginAs(app);
      const { course, module } = await createCourseWithLessons(app, {
        lessons: 0,
      });
      const text = await addTextLesson(course.id, module.id, 1);

      await post(`/lessons/${text.id}/complete`, cookie).expect(200);
      const before = await progressOf(user.id, text.id);
      const res = await post(`/lessons/${text.id}/complete`, cookie).expect(
        200,
      );

      expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
        true,
      );
      expect((await progressOf(user.id, text.id))?.completedAt).toEqual(
        before?.completedAt,
      );
    });

    it('урок с заданиями кнопкой не завершается: задания не пропустить', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app);

      const res = await post(
        `/lessons/${lessons[0].id}/complete`,
        cookie,
      ).expect(200);

      expect(res.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: false,
        nextLesson: null,
      });
      expect((await progressOf(user.id, lessons[0].id))?.status).toBe(
        'IN_PROGRESS',
      );
    });

    it('урок с заданиями, уже пройденными, завершается', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      // Passed through the exercise but the lesson is still open (e.g. the exercise was added later).
      await prisma.submission.create({
        data: {
          userId: user.id,
          exerciseId: exercises[0].id,
          code: '',
          passed: true,
          testsPassed: 1,
          testsTotal: 1,
        },
      });

      const res = await post(
        `/lessons/${lessons[0].id}/complete`,
        cookie,
      ).expect(200);

      expect((res.body as LessonProgressResponseDto).lessonCompleted).toBe(
        true,
      );
    });

    it('не по порядку — 403 LESSON_LOCKED', async () => {
      const { cookie } = await loginAs(app);
      const { course, module } = await createCourseWithLessons(app, {
        lessons: 1,
      });
      const text = await addTextLesson(course.id, module.id, 2);

      const res = await post(`/lessons/${text.id}/complete`, cookie).expect(
        403,
      );

      expect(errorOf(res).code).toBe('LESSON_LOCKED');
      expect(await prisma.lessonProgress.count()).toBe(0);
    });

    it('платный курс без доступа — 403 COURSE_NOT_PURCHASED', async () => {
      const { cookie } = await loginAs(app);
      const { course, module } = await createCourseWithLessons(app, {
        access: 'PAID',
        lessons: 0,
      });
      const text = await addTextLesson(course.id, module.id, 1);

      const res = await post(`/lessons/${text.id}/complete`, cookie).expect(
        403,
      );

      expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
    });

    it('скрытый урок — 404', async () => {
      const { cookie } = await loginAs(app);
      const { course, module } = await createCourseWithLessons(app, {
        lessons: 0,
      });
      const hidden = await addTextLesson(course.id, module.id, 1, {
        published: false,
      });

      const res = await post(`/lessons/${hidden.id}/complete`, cookie).expect(
        404,
      );

      expect(errorOf(res).code).toBe('NOT_FOUND');
    });
  });

  describe('POST /learning/exercises/:id/hints', () => {
    it('запоминает наибольший открытый уровень и не понижает его', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      const open = async (level: number) =>
        (await openHint(cookie, exercises[0].id, level).expect(200))
          .body as HintResponseDto;

      expect(await open(2)).toEqual({ openedLevel: 2 });
      expect(await open(1)).toEqual({ openedLevel: 2 });
      expect(await open(3)).toEqual({ openedLevel: 3 });
      expect(await open(3)).toEqual({ openedLevel: 3 });
    });

    it('несколько запросов одновременно дают наибольший уровень', async () => {
      const { user, cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      const responses = await Promise.all(
        [1, 3, 2, 1, 3, 2].map((level) =>
          openHint(cookie, exercises[0].id, level),
        ),
      );

      expect(responses.map((r) => r.status)).toEqual([
        200, 200, 200, 200, 200, 200,
      ]);
      expect(
        (
          await prisma.exerciseHintUsage.findUniqueOrThrow({
            where: {
              userId_exerciseId: {
                userId: user.id,
                exerciseId: exercises[0].id,
              },
            },
          })
        ).maxLevel,
      ).toBe(3);
    });

    it.each([
      ['больше числа подсказок', 4],
      ['ноль', 0],
      ['отрицательный', -1],
      ['дробный', 1.5],
    ])(
      'уровень %s — VALIDATION_ERROR, ничего не запоминается',
      async (_, level) => {
        const { cookie } = await loginAs(app);
        const { exercises } = await createCourseWithLessons(app);

        const res = await openHint(cookie, exercises[0].id, level).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        expect(errorOf(res).details?.map((d) => d.field)).toContain('level');
        expect(await prisma.exerciseHintUsage.count()).toBe(0);
      },
    );

    it('у задания без подсказок открыть нечего', async () => {
      const { cookie } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app);
      const bare = await addExercise(lessons[0].id, 2, { hints: [] });

      const res = await openHint(cookie, bare.id, 1).expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('читать можно и не по порядку: подсказка в закрытом по порядку уроке открывается', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app, { lessons: 2 });

      const res = await openHint(cookie, exercises[1].id, 1).expect(200);

      expect((res.body as HintResponseDto).openedLevel).toBe(1);
    });

    it('платный курс без доступа — 403 COURSE_NOT_PURCHASED', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app, {
        access: 'PAID',
      });

      const res = await openHint(cookie, exercises[0].id, 1).expect(403);

      expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
    });

    it('у каждого пользователя свои открытые подсказки', async () => {
      const first = await loginAs(app);
      const second = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      await openHint(first.cookie, exercises[0].id, 3).expect(200);
      const res = await openHint(second.cookie, exercises[0].id, 1).expect(200);

      expect((res.body as HintResponseDto).openedLevel).toBe(1);
    });
  });

  describe('GET /learning/exercises/:id/solution (DOMAIN 5.3.5)', () => {
    const solutionOf = (cookie: string, exerciseId: string) =>
      get(`/exercises/${exerciseId}/solution`, cookie);

    it('без сдач и подсказок — 403 SOLUTION_LOCKED, решения в ответе нет', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      const res = await solutionOf(cookie, exercises[0].id).expect(403);

      expect(errorOf(res).code).toBe('SOLUTION_LOCKED');
      expect(JSON.stringify(res.body)).not.toContain(SOLUTION_MARKER);
    });

    it('после успешной сдачи решение выдаётся', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);
      await submit(cookie, exercises[0].id).expect(201);

      const res = await solutionOf(cookie, exercises[0].id).expect(200);

      expect(res.body as SolutionResponseDto).toEqual({
        solution: SOLUTION_MARKER,
      });
    });

    it('неуспешные сдачи решение не открывают', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);
      await submit(cookie, exercises[0].id, result.fail).expect(201);
      await submit(cookie, exercises[0].id, result.fail).expect(201);

      const res = await solutionOf(cookie, exercises[0].id).expect(403);

      expect(errorOf(res).code).toBe('SOLUTION_LOCKED');
    });

    it('открыты не все подсказки — решение закрыто, открыты все — выдаётся', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);

      await openHint(cookie, exercises[0].id, 2).expect(200);
      const locked = await solutionOf(cookie, exercises[0].id).expect(403);
      expect(errorOf(locked).code).toBe('SOLUTION_LOCKED');

      await openHint(cookie, exercises[0].id, 3).expect(200);
      const res = await solutionOf(cookie, exercises[0].id).expect(200);
      expect((res.body as SolutionResponseDto).solution).toBe(SOLUTION_MARKER);
    });

    it('успешная сдача и открытые подсказки другого пользователя не помогают', async () => {
      const { cookie } = await loginAs(app);
      const other = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);
      await submit(other.cookie, exercises[0].id).expect(201);
      await openHint(other.cookie, exercises[0].id, 3).expect(200);

      const res = await solutionOf(cookie, exercises[0].id).expect(403);

      expect(errorOf(res).code).toBe('SOLUTION_LOCKED');
    });

    it('успешная сдача по одному заданию не открывает решение другого', async () => {
      const { cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      const second = await addExercise(lessons[0].id, 2);
      await submit(cookie, exercises[0].id).expect(201);

      const res = await solutionOf(cookie, second.id).expect(403);

      expect(errorOf(res).code).toBe('SOLUTION_LOCKED');
    });

    it('платный курс без доступа — 403 COURSE_NOT_PURCHASED, даже если сдача уже есть', async () => {
      const { user, cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app, {
        access: 'PAID',
      });
      await prisma.submission.create({
        data: {
          userId: user.id,
          exerciseId: exercises[0].id,
          code: '',
          passed: true,
          testsPassed: 1,
          testsTotal: 1,
        },
      });

      const res = await solutionOf(cookie, exercises[0].id).expect(403);

      expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
      expect(JSON.stringify(res.body)).not.toContain(SOLUTION_MARKER);
    });

    it('эталон не попадает в другие ответы API', async () => {
      const { cookie } = await loginAs(app);
      const { course, lessons, exercises } = await createCourseWithLessons(app);
      await submit(cookie, exercises[0].id).expect(201);
      await openHint(cookie, exercises[0].id, 3).expect(200);

      const responses = [
        await get(`/lessons/${lessons[0].id}/state`, cookie).expect(200),
        await get('/dashboard', cookie).expect(200),
        await request(server)
          .get(`/api/v1/catalog/courses/${course.slug}/lessons/lesson-1`)
          .set('Cookie', cookie)
          .expect(200),
      ];

      for (const res of responses) {
        expect(JSON.stringify(res.body)).not.toContain(SOLUTION_MARKER);
      }
    });
  });

  describe('GET /learning/lessons/:id/state', () => {
    it('без активности: задания по порядку, ничего не пройдено', async () => {
      const { cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      const second = await addExercise(lessons[0].id, 2);

      const res = await get(`/lessons/${lessons[0].id}/state`, cookie).expect(
        200,
      );

      expect(res.body as LessonStateResponseDto).toEqual({
        exercises: [
          {
            exerciseId: exercises[0].id,
            passed: false,
            openedHints: 0,
            lastCode: null,
          },
          {
            exerciseId: second.id,
            passed: false,
            openedHints: 0,
            lastCode: null,
          },
        ],
      });
    });

    it('показывает пройдено, открытые подсказки и код последней сдачи', async () => {
      const { cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      const second = await addExercise(lessons[0].id, 2);

      await submit(cookie, exercises[0].id, {
        ...result.pass,
        code: 'первая',
      }).expect(201);
      await submit(cookie, exercises[0].id, {
        ...result.fail,
        code: 'последняя, неуспешная',
      }).expect(201);
      await openHint(cookie, exercises[0].id, 2).expect(200);
      await submit(cookie, second.id, {
        ...result.fail,
        code: 'вторая',
      }).expect(201);

      const res = await get(`/lessons/${lessons[0].id}/state`, cookie).expect(
        200,
      );

      expect((res.body as LessonStateResponseDto).exercises).toEqual([
        {
          exerciseId: exercises[0].id,
          // One passed attempt is enough, even though the last one failed.
          passed: true,
          openedHints: 2,
          lastCode: 'последняя, неуспешная',
        },
        {
          exerciseId: second.id,
          passed: false,
          openedHints: 0,
          lastCode: 'вторая',
        },
      ]);
    });

    it('чужие сдачи и подсказки не видны', async () => {
      const { cookie } = await loginAs(app);
      const other = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      await submit(other.cookie, exercises[0].id, {
        ...result.pass,
        code: 'чужой код',
      }).expect(201);
      await openHint(other.cookie, exercises[0].id, 3).expect(200);

      const res = await get(`/lessons/${lessons[0].id}/state`, cookie).expect(
        200,
      );

      expect((res.body as LessonStateResponseDto).exercises).toEqual([
        {
          exerciseId: exercises[0].id,
          passed: false,
          openedHints: 0,
          lastCode: null,
        },
      ]);
    });

    it('скрытые задания не показываются', async () => {
      const { cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);
      await addExercise(lessons[0].id, 2, { published: false });

      const res = await get(`/lessons/${lessons[0].id}/state`, cookie).expect(
        200,
      );

      expect(
        (res.body as LessonStateResponseDto).exercises.map((e) => e.exerciseId),
      ).toEqual([exercises[0].id]);
    });

    it('урок, закрытый по порядку, читать можно', async () => {
      const { cookie } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app, { lessons: 2 });

      await get(`/lessons/${lessons[1].id}/state`, cookie).expect(200);
    });

    it('платный курс без доступа — 403 COURSE_NOT_PURCHASED', async () => {
      const { cookie } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app, {
        access: 'PAID',
      });

      const res = await get(`/lessons/${lessons[0].id}/state`, cookie).expect(
        403,
      );

      expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
    });
  });

  describe('GET /learning/dashboard', () => {
    const dashboard = async (cookie: string, locale = 'ru') =>
      (await get(`/dashboard?locale=${locale}`, cookie).expect(200))
        .body as DashboardResponseDto;

    it('у нового пользователя продолжать нечего и курсов нет', async () => {
      const { cookie } = await loginAs(app);
      await createCourseWithLessons(app);

      expect(await dashboard(cookie)).toEqual({ continue: null, courses: [] });
    });

    it('после первой сдачи курс виден, продолжить можно с текущего урока', async () => {
      const { cookie } = await loginAs(app);
      const { course, exercises } = await createCourseWithLessons(app, {
        lessons: 3,
      });
      await submit(cookie, exercises[0].id, result.fail).expect(201);

      const body = await dashboard(cookie);

      expect(body.continue).toEqual({
        courseSlug: course.slug,
        courseTitle: expect.stringContaining('Курс') as string,
        lessonSlug: 'lesson-1',
        lessonTitle: 'Урок 1',
      });
      expect(body.courses).toEqual([
        {
          slug: course.slug,
          title: expect.stringContaining('Курс') as string,
          isFallback: false,
          completedLessons: 0,
          totalLessons: 3,
          percent: 0,
          lastActivityAt: expect.any(String) as string,
        },
      ]);
      expect(new Date(body.courses[0].lastActivityAt).toISOString()).toBe(
        body.courses[0].lastActivityAt,
      );
    });

    it('после завершения урока продолжение переходит к следующему, процент растёт', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app, { lessons: 3 });
      await submit(cookie, exercises[0].id).expect(201);

      const body = await dashboard(cookie);

      expect(body.continue?.lessonSlug).toBe('lesson-2');
      expect(body.courses[0]).toMatchObject({
        completedLessons: 1,
        totalLessons: 3,
        percent: 33,
      });
    });

    it('когда курс пройден, продолжать нечего, процент 100', async () => {
      const { cookie } = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app, { lessons: 2 });
      await submit(cookie, exercises[0].id).expect(201);
      await submit(cookie, exercises[1].id).expect(201);

      const body = await dashboard(cookie);

      expect(body.continue).toBeNull();
      expect(body.courses[0]).toMatchObject({
        completedLessons: 2,
        totalLessons: 2,
        percent: 100,
      });
    });

    it('курсы идут от самого свежего, продолжение берётся из самого свежего', async () => {
      const { cookie } = await loginAs(app);
      const older = await createCourseWithLessons(app, { lessons: 2 });
      const newer = await createCourseWithLessons(app, { lessons: 2 });
      await submit(cookie, older.exercises[0].id).expect(201);
      await submit(cookie, newer.exercises[0].id).expect(201);

      const body = await dashboard(cookie);

      expect(body.courses.map((c) => c.slug)).toEqual([
        newer.course.slug,
        older.course.slug,
      ]);
      expect(body.continue?.courseSlug).toBe(newer.course.slug);

      // New activity in the older course brings it to the top.
      await submit(cookie, older.exercises[1].id).expect(201);
      const after = await dashboard(cookie);
      expect(after.courses[0].slug).toBe(older.course.slug);
    });

    it('если свежий курс пройден, продолжение берётся из другого', async () => {
      const { cookie } = await loginAs(app);
      const unfinished = await createCourseWithLessons(app, { lessons: 2 });
      const done = await createCourseWithLessons(app, { lessons: 1 });
      await submit(cookie, unfinished.exercises[0].id).expect(201);
      await submit(cookie, done.exercises[0].id).expect(201);

      const body = await dashboard(cookie);

      expect(body.courses[0].slug).toBe(done.course.slug);
      expect(body.continue?.courseSlug).toBe(unfinished.course.slug);
      expect(body.continue?.lessonSlug).toBe('lesson-2');
    });

    it('скрытые уроки не входят в общее число', async () => {
      const { cookie } = await loginAs(app);
      const { course, module, exercises } = await createCourseWithLessons(app, {
        lessons: 1,
      });
      await addTextLesson(course.id, module.id, 2);
      await addTextLesson(course.id, module.id, 3, { published: false });
      await submit(cookie, exercises[0].id).expect(201);

      const body = await dashboard(cookie);

      expect(body.courses[0]).toMatchObject({
        completedLessons: 1,
        totalLessons: 2,
        percent: 50,
      });
    });

    it('название на запрошенном языке или русское с isFallback', async () => {
      const { cookie } = await loginAs(app);
      const { course, exercises } = await createCourseWithLessons(app, {
        lessons: 1,
      });
      await submit(cookie, exercises[0].id).expect(201);

      const fallback = await dashboard(cookie, 'en');
      expect(fallback.courses[0]).toMatchObject({
        title: expect.stringContaining('Курс') as string,
        isFallback: true,
      });

      await prisma.courseTranslation.create({
        data: {
          courseId: course.id,
          locale: 'en',
          status: 'PUBLISHED',
          title: 'English course',
          shortDescription: 's',
          description: 'd',
        },
      });
      const own = await dashboard(cookie, 'en');
      expect(own.courses[0]).toMatchObject({
        title: 'English course',
        isFallback: false,
      });
    });

    it('прогресс другого пользователя не виден', async () => {
      const { cookie } = await loginAs(app);
      const other = await loginAs(app);
      const { exercises } = await createCourseWithLessons(app);
      await submit(other.cookie, exercises[0].id).expect(201);

      expect(await dashboard(cookie)).toEqual({ continue: null, courses: [] });
    });

    it('курс, снятый с публикации, пропадает из кабинета', async () => {
      const { cookie } = await loginAs(app);
      const { course, exercises } = await createCourseWithLessons(app);
      await submit(cookie, exercises[0].id).expect(201);
      await prisma.course.update({
        where: { id: course.id },
        data: { isPublished: false },
      });

      expect(await dashboard(cookie)).toEqual({ continue: null, courses: [] });
    });

    it('неизвестный язык — VALIDATION_ERROR', async () => {
      const { cookie } = await loginAs(app);
      const res = await get('/dashboard?locale=fr', cookie).expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('полное прохождение демо-курса (DOMAIN 5.3, 5.4)', () => {
    it('от первого урока до последнего: порядок, подсказки, эталон, кнопка «прочитан», кабинет', async () => {
      const { user, cookie } = await loginAs(app);
      // Lesson 1: two exercises; lesson 2: one exercise; lesson 3: text only.
      const { course, module, lessons, exercises } =
        await createCourseWithLessons(app, { lessons: 2 });
      const secondOfFirst = await addExercise(lessons[0].id, 2);
      const text = await addTextLesson(course.id, module.id, 3);

      const catalogStates = async () =>
        (
          (
            await request(server)
              .get(`/api/v1/catalog/courses/${course.slug}`)
              .set('Cookie', cookie)
              .expect(200)
          ).body as CourseDetailDto
        ).modules
          .flatMap((m) => m.lessons)
          .map((l) => l.state);

      // Start: only the first lesson is open.
      expect(await catalogStates()).toEqual(['AVAILABLE', 'LOCKED', 'LOCKED']);
      expect(
        (await submit(cookie, exercises[1].id).expect(403)).body,
      ).toMatchObject({
        code: 'LESSON_LOCKED',
      });
      expect(
        (await post(`/lessons/${text.id}/complete`, cookie).expect(403)).body,
      ).toMatchObject({
        code: 'LESSON_LOCKED',
      });

      // Lesson 1: a failed run, hints, the solution, then both exercises passed.
      await submit(cookie, exercises[0].id, result.fail).expect(201);
      await get(`/exercises/${exercises[0].id}/solution`, cookie).expect(403);
      await openHint(cookie, exercises[0].id, 1).expect(200);
      await openHint(cookie, exercises[0].id, 2).expect(200);
      await openHint(cookie, exercises[0].id, 3).expect(200);
      await get(`/exercises/${exercises[0].id}/solution`, cookie).expect(200);

      const afterFirst = await submit(cookie, exercises[0].id).expect(201);
      expect(
        (afterFirst.body as LessonProgressResponseDto).lessonCompleted,
      ).toBe(false);
      expect(await catalogStates()).toEqual(['AVAILABLE', 'LOCKED', 'LOCKED']);

      const afterBoth = await submit(cookie, secondOfFirst.id).expect(201);
      expect(afterBoth.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: true,
        nextLesson: { courseSlug: course.slug, slug: 'lesson-2' },
      });
      expect(await catalogStates()).toEqual([
        'COMPLETED',
        'AVAILABLE',
        'LOCKED',
      ]);

      // Lesson 2: the text lesson is still closed, the exercise opens it.
      await post(`/lessons/${text.id}/complete`, cookie).expect(403);
      const afterSecond = await submit(cookie, exercises[1].id).expect(201);
      expect(afterSecond.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: true,
        nextLesson: { courseSlug: course.slug, slug: 'text-3' },
      });
      expect(await catalogStates()).toEqual([
        'COMPLETED',
        'COMPLETED',
        'AVAILABLE',
      ]);

      // Where to continue before the last lesson.
      expect((await get('/dashboard', cookie).expect(200)).body).toMatchObject({
        continue: { lessonSlug: 'text-3' },
        courses: [{ completedLessons: 2, totalLessons: 3, percent: 67 }],
      });

      // Lesson 3: the "read" button finishes the course.
      const last = await post(`/lessons/${text.id}/complete`, cookie).expect(
        200,
      );
      expect(last.body as LessonProgressResponseDto).toEqual({
        lessonCompleted: true,
        nextLesson: null,
      });
      expect(await catalogStates()).toEqual([
        'COMPLETED',
        'COMPLETED',
        'COMPLETED',
      ]);
      expect((await get('/dashboard', cookie).expect(200)).body).toMatchObject({
        continue: null,
        courses: [{ completedLessons: 3, totalLessons: 3, percent: 100 }],
      });

      // The lesson page for the signed-in user agrees.
      const lesson = (
        await request(server)
          .get(`/api/v1/catalog/courses/${course.slug}/lessons/lesson-1`)
          .set('Cookie', cookie)
          .expect(200)
      ).body as LessonDetailDto;
      expect(lesson.state).toBe('COMPLETED');

      // All attempts are stored: 1 failed + 1 passed + 1 + 1.
      expect(
        await prisma.submission.count({ where: { userId: user.id } }),
      ).toBe(4);
    });
  });
});
