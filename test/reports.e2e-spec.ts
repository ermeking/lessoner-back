import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import type {
  AdminReportResponseDto,
  AdminReportsPageResponseDto,
} from '../src/modules/reports/dto/reports-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons, createUser } from './factories';
import { createTestApp, loginAs, ORIGIN, resetDb } from './setup';

type Method = 'get' | 'post' | 'patch';

const SOME_ID = '00000000-0000-4000-8000-000000000000';
const HOUR = 60 * 60 * 1000;
const errorOf = (res: { body: unknown }) =>
  res.body as { code: string; details?: { field: string; rule: string }[] };

describe('reports: обращения учеников (e2e)', () => {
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

  const call = (
    method: Method,
    path: string,
    cookie?: string,
    body?: object,
  ) => {
    let req = request(server)[method](`/api/v1${path}`).set('Origin', ORIGIN);
    if (cookie) req = req.set('Cookie', cookie);
    return body === undefined ? req : req.send(body);
  };

  const report = (
    cookie: string | undefined,
    lessonId: string,
    extra: Record<string, unknown> = {},
  ) =>
    call('post', '/reports', cookie, {
      lessonId,
      message: 'В условии опечатка',
      locale: 'ru',
      ...extra,
    });

  /** A stored report, bypassing the API (for lists, limits and status changes). */
  const seed = (
    userId: string,
    lessonId: string,
    extra: Partial<{
      createdAt: Date;
      status: 'OPEN' | 'RESOLVED' | 'DISMISSED';
      exerciseId: string;
      message: string;
    }> = {},
  ) =>
    prisma.problemReport.create({
      data: {
        userId,
        lessonId,
        locale: 'ru',
        message: extra.message ?? 'Непонятно',
        status: extra.status ?? 'OPEN',
        exerciseId: extra.exerciseId,
        createdAt: extra.createdAt,
      },
    });

  describe('POST /reports', () => {
    it('гость получает 401 UNAUTHORIZED', async () => {
      const { lessons } = await createCourseWithLessons(app);

      const res = await report(undefined, lessons[0].id).expect(401);

      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it.each(['STUDENT', 'REVIEWER', 'ADMIN'] as const)(
      '%s может сообщить о проблеме',
      async (role) => {
        const { cookie } = await loginAs(app, role);
        const { lessons } = await createCourseWithLessons(app);

        await report(cookie, lessons[0].id).expect(201);
      },
    );

    it('сохраняет обращение от имени владельца сессии: открыто, с языком и заданием', async () => {
      const { user, cookie } = await loginAs(app);
      const { lessons, exercises } = await createCourseWithLessons(app);

      const res = await report(cookie, lessons[0].id, {
        exerciseId: exercises[0].id,
        message: '  Тест ждёт другой ответ  ',
        locale: 'en',
      }).expect(201);

      const { id } = res.body as { id: string };
      expect(Object.keys(res.body as object)).toEqual(['id']);
      expect(
        await prisma.problemReport.findUniqueOrThrow({ where: { id } }),
      ).toMatchObject({
        userId: user.id,
        lessonId: lessons[0].id,
        exerciseId: exercises[0].id,
        locale: 'en',
        message: 'Тест ждёт другой ответ',
        status: 'OPEN',
        resolvedById: null,
        resolvedAt: null,
      });
    });

    it('обращение без задания хранит exerciseId = null', async () => {
      const { cookie } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app);

      const res = await report(cookie, lessons[0].id).expect(201);

      expect(
        (
          await prisma.problemReport.findUniqueOrThrow({
            where: { id: (res.body as { id: string }).id },
          })
        ).exerciseId,
      ).toBeNull();
    });

    it('чужого автора в теле не принимает: userId в теле → 400', async () => {
      const { cookie } = await loginAs(app);
      const other = await createUser(app);
      const { lessons } = await createCourseWithLessons(app);

      const res = await report(cookie, lessons[0].id, {
        userId: other.id,
      }).expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      expect(await prisma.problemReport.count()).toBe(0);
    });

    it('заблокированный пользователь получает 403 USER_BLOCKED', async () => {
      const { cookie, user } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app);
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });

      const res = await report(cookie, lessons[0].id).expect(403);

      expect(errorOf(res).code).toBe('USER_BLOCKED');
    });

    it('изменение с чужого Origin отклоняется ORIGIN_FORBIDDEN', async () => {
      const { cookie } = await loginAs(app);
      const { lessons } = await createCourseWithLessons(app);

      const res = await request(server)
        .post('/api/v1/reports')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie)
        .send({ lessonId: lessons[0].id, message: 'x', locale: 'ru' })
        .expect(403);

      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
    });

    describe('к какому уроку можно написать', () => {
      it('урока нет → 404 NOT_FOUND', async () => {
        const { cookie } = await loginAs(app);

        const res = await report(cookie, SOME_ID).expect(404);

        expect(errorOf(res).code).toBe('NOT_FOUND');
      });

      it('урок неопубликованного курса не виден: 404 NOT_FOUND', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app, {
          isPublished: false,
        });

        const res = await report(cookie, lessons[0].id).expect(404);

        expect(errorOf(res).code).toBe('NOT_FOUND');
        expect(await prisma.problemReport.count()).toBe(0);
      });

      it('обычный урок платного курса без доступа → 403 COURSE_NOT_PURCHASED', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app, {
          access: 'PAID',
        });

        const res = await report(cookie, lessons[0].id).expect(403);

        expect(errorOf(res).code).toBe('COURSE_NOT_PURCHASED');
        expect(await prisma.problemReport.count()).toBe(0);
      });

      it('превью-урок платного курса открыт всем', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app, {
          access: 'PAID',
          previewLessons: [0],
        });

        await report(cookie, lessons[0].id).expect(201);
      });

      it('платный курс с выданным доступом: можно', async () => {
        const { cookie, user } = await loginAs(app);
        const { course, lessons } = await createCourseWithLessons(app, {
          access: 'PAID',
        });
        await prisma.accessGrant.create({
          data: { userId: user.id, courseId: course.id, source: 'MANUAL' },
        });

        await report(cookie, lessons[1].id).expect(201);
      });

      it('закрытый по порядку урок читать можно, значит и писать про него можно', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app, {
          lessons: 3,
        });

        await report(cookie, lessons[2].id).expect(201);
      });

      it('задание другого урока: VALIDATION_ERROR exerciseId/notInLesson', async () => {
        const { cookie } = await loginAs(app);
        const { lessons, exercises } = await createCourseWithLessons(app);

        const res = await report(cookie, lessons[0].id, {
          exerciseId: exercises[1].id,
        }).expect(400);

        expect(errorOf(res)).toMatchObject({
          code: 'VALIDATION_ERROR',
          details: [{ field: 'exerciseId', rule: 'notInLesson' }],
        });
        expect(await prisma.problemReport.count()).toBe(0);
      });

      it('несуществующее задание: VALIDATION_ERROR exerciseId/notInLesson', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);

        const res = await report(cookie, lessons[0].id, {
          exerciseId: SOME_ID,
        }).expect(400);

        expect(errorOf(res).details).toEqual([
          { field: 'exerciseId', rule: 'notInLesson' },
        ]);
      });
    });

    describe('проверка тела', () => {
      it.each([
        ['пустое сообщение', { message: '' }],
        ['одни пробелы', { message: '   \n ' }],
        ['сообщение не строка', { message: 5 }],
        ['сообщение длиннее 2000', { message: 'я'.repeat(2001) }],
        ['lessonId не UUID', { lessonId: 'abc' }],
        ['exerciseId не UUID', { exerciseId: 'abc' }],
        ['неизвестный язык', { locale: 'de' }],
        ['без языка', { locale: undefined }],
        ['без сообщения', { message: undefined }],
        ['лишнее поле', { status: 'RESOLVED' }],
      ])('%s → 400 VALIDATION_ERROR', async (_name, extra) => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);

        const res = await report(cookie, lessons[0].id, extra).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        expect(await prisma.problemReport.count()).toBe(0);
      });

      it('ровно 2000 символов принимается', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);

        await report(cookie, lessons[0].id, {
          message: 'я'.repeat(2000),
        }).expect(201);
      });

      it('без lessonId → 400 VALIDATION_ERROR', async () => {
        const { cookie } = await loginAs(app);

        const res = await call('post', '/reports', cookie, {
          message: 'x',
          locale: 'ru',
        }).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      });
    });

    describe('лимит: не больше 5 обращений в час', () => {
      it('шестое подряд → 429 RATE_LIMITED, в базе пять', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);
        for (let i = 0; i < 5; i++) {
          await report(cookie, lessons[0].id).expect(201);
        }

        const res = await report(cookie, lessons[0].id).expect(429);

        expect(errorOf(res).code).toBe('RATE_LIMITED');
        expect(await prisma.problemReport.count()).toBe(5);
      });

      it('лимит у каждого пользователя свой', async () => {
        const first = await loginAs(app);
        const second = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);
        for (let i = 0; i < 5; i++) {
          await report(first.cookie, lessons[0].id).expect(201);
        }

        await report(first.cookie, lessons[0].id).expect(429);
        await report(second.cookie, lessons[0].id).expect(201);
      });

      it('обращения старше часа не считаются', async () => {
        const { cookie, user } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);
        for (let i = 0; i < 5; i++) {
          await seed(user.id, lessons[0].id, {
            createdAt: new Date(Date.now() - HOUR - 60_000),
          });
        }

        await report(cookie, lessons[0].id).expect(201);
      });

      it('пять обращений за последний час уже исчерпывают лимит', async () => {
        const { cookie, user } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);
        for (let i = 0; i < 5; i++) {
          await seed(user.id, lessons[0].id, {
            createdAt: new Date(Date.now() - HOUR + 60_000),
          });
        }

        const res = await report(cookie, lessons[0].id).expect(429);

        expect(errorOf(res).code).toBe('RATE_LIMITED');
      });

      it('отклонённые запросы лимит не тратят: после ошибки проверки можно отправить пять', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);
        for (let i = 0; i < 3; i++) {
          await report(cookie, lessons[0].id, { message: '' }).expect(400);
          await report(cookie, SOME_ID).expect(404);
        }

        for (let i = 0; i < 5; i++) {
          await report(cookie, lessons[0].id).expect(201);
        }
      });

      it('восемь одновременных запросов пропускают ровно пять', async () => {
        const { cookie } = await loginAs(app);
        const { lessons } = await createCourseWithLessons(app);

        const results = await Promise.all(
          Array.from({ length: 8 }, () => report(cookie, lessons[0].id)),
        );

        const statuses = results.map((r) => r.status);
        expect(statuses.filter((s) => s === 201)).toHaveLength(5);
        expect(statuses.filter((s) => s === 429)).toHaveLength(3);
        expect(await prisma.problemReport.count()).toBe(5);
      });
    });
  });

  describe('права на админские обращения', () => {
    const endpoints: [Method, string, object | undefined][] = [
      ['get', '/admin/reports', undefined],
      ['patch', `/admin/reports/${SOME_ID}`, { status: 'RESOLVED' }],
    ];

    it.each(endpoints)('гость: %s %s → 401 UNAUTHORIZED', async (m, p, b) => {
      const res = await call(m, p, undefined, b).expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it.each(endpoints)('STUDENT: %s %s → 403 FORBIDDEN', async (m, p, b) => {
      const { cookie } = await loginAs(app, 'STUDENT');
      const res = await call(m, p, cookie, b).expect(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    });

    it.each(['REVIEWER', 'ADMIN'] as const)(
      '%s видит список обращений',
      async (role) => {
        const { cookie } = await loginAs(app, role);
        await call('get', '/admin/reports', cookie).expect(200);
      },
    );

    it.each(['REVIEWER', 'ADMIN'] as const)(
      '%s меняет статус обращения',
      async (role) => {
        const { cookie } = await loginAs(app, role);
        const author = await createUser(app);
        const { lessons } = await createCourseWithLessons(app);
        const stored = await seed(author.id, lessons[0].id);

        await call('patch', `/admin/reports/${stored.id}`, cookie, {
          status: 'RESOLVED',
        }).expect(200);
      },
    );
  });

  describe('GET /admin/reports', () => {
    it('отдаёт автора, урок, задание: новые первыми, без лишних данных автора', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER');
      const author = await createUser(app, {
        email: 'aibek@test.local',
        name: 'Айбек',
        password: 'Passw0rd!',
      });
      const { course, lessons, exercises } = await createCourseWithLessons(app);
      await seed(author.id, lessons[0].id, {
        message: 'Старое',
        createdAt: new Date(Date.now() - 2 * HOUR),
      });
      const fresh = await seed(author.id, lessons[1].id, {
        message: 'Свежее',
        exerciseId: exercises[1].id,
        createdAt: new Date(Date.now() - 60_000),
      });

      const res = await call('get', '/admin/reports', cookie).expect(200);
      const page = res.body as AdminReportsPageResponseDto;

      expect(page).toMatchObject({ total: 2, page: 1, pageSize: 20 });
      expect(page.items.map((r) => r.message)).toEqual(['Свежее', 'Старое']);
      expect(page.items[0]).toEqual({
        id: fresh.id,
        status: 'OPEN',
        message: 'Свежее',
        locale: 'ru',
        createdAt: expect.any(String) as string,
        resolvedAt: null,
        user: { id: author.id, name: 'Айбек', email: 'aibek@test.local' },
        lesson: {
          id: lessons[1].id,
          slug: 'lesson-2',
          courseSlug: course.slug,
          title: 'Урок 2',
        },
        exercise: { id: exercises[1].id, slug: 'exercise-2' },
        resolvedBy: null,
      });
      expect(page.items[1].exercise).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|tokenHash|argon2/,
      );
    });

    it('фильтрует по статусу и считает total по фильтру', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER');
      const author = await createUser(app);
      const { lessons } = await createCourseWithLessons(app);
      await seed(author.id, lessons[0].id, { status: 'OPEN' });
      await seed(author.id, lessons[0].id, { status: 'OPEN' });
      await seed(author.id, lessons[0].id, { status: 'RESOLVED' });
      await seed(author.id, lessons[0].id, { status: 'DISMISSED' });

      const open = (
        await call('get', '/admin/reports?status=OPEN', cookie).expect(200)
      ).body as AdminReportsPageResponseDto;
      const resolved = (
        await call('get', '/admin/reports?status=RESOLVED', cookie).expect(200)
      ).body as AdminReportsPageResponseDto;
      const all = (await call('get', '/admin/reports', cookie).expect(200))
        .body as AdminReportsPageResponseDto;

      expect(open.total).toBe(2);
      expect(open.items.every((r) => r.status === 'OPEN')).toBe(true);
      expect(resolved.total).toBe(1);
      expect(all.total).toBe(4);
    });

    it('делит на страницы', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER');
      const author = await createUser(app);
      const { lessons } = await createCourseWithLessons(app);
      for (let i = 0; i < 5; i++) {
        await seed(author.id, lessons[0].id, {
          createdAt: new Date(Date.now() - i * 60_000),
        });
      }

      const second = (
        await call('get', '/admin/reports?page=2&pageSize=2', cookie).expect(
          200,
        )
      ).body as AdminReportsPageResponseDto;

      expect(second).toMatchObject({ total: 5, page: 2, pageSize: 2 });
      expect(second.items).toHaveLength(2);
    });

    it('пустой список — пустая страница', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER');

      const res = await call('get', '/admin/reports', cookie).expect(200);

      expect(res.body).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
    });

    it.each([
      ['status=DONE'],
      ['status=open'],
      ['page=0'],
      ['pageSize=101'],
      ['unknown=1'],
    ])('?%s → 400 VALIDATION_ERROR', async (query) => {
      const { cookie } = await loginAs(app, 'REVIEWER');

      const res = await call('get', `/admin/reports?${query}`, cookie).expect(
        400,
      );

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('PATCH /admin/reports/:id', () => {
    const setup = async () => {
      const author = await createUser(app);
      const { lessons } = await createCourseWithLessons(app);
      const stored = await seed(author.id, lessons[0].id);
      return { stored };
    };
    const patch = (cookie: string, id: string, body: object) =>
      call('patch', `/admin/reports/${id}`, cookie, body);

    it.each(['RESOLVED', 'DISMISSED'] as const)(
      'OPEN → %s запоминает, кто и когда решил',
      async (status) => {
        const reviewer = await loginAs(app, 'REVIEWER', { name: 'Редактор' });
        const { stored } = await setup();

        const res = await patch(reviewer.cookie, stored.id, { status }).expect(
          200,
        );
        const body = res.body as AdminReportResponseDto;

        expect(body.status).toBe(status);
        expect(body.resolvedBy).toEqual({
          id: reviewer.user.id,
          name: 'Редактор',
        });
        expect(body.resolvedAt).toEqual(expect.any(String));
        expect(
          await prisma.problemReport.findUniqueOrThrow({
            where: { id: stored.id },
          }),
        ).toMatchObject({ status, resolvedById: reviewer.user.id });
      },
    );

    it('повторное открытие стирает автора решения и время', async () => {
      const reviewer = await loginAs(app, 'REVIEWER');
      const { stored } = await setup();
      await patch(reviewer.cookie, stored.id, { status: 'RESOLVED' }).expect(
        200,
      );

      const res = await patch(reviewer.cookie, stored.id, {
        status: 'OPEN',
      }).expect(200);

      expect(res.body).toMatchObject({
        status: 'OPEN',
        resolvedBy: null,
        resolvedAt: null,
      });
    });

    it('тот же статус от другого редактора не перезаписывает первого', async () => {
      const first = await loginAs(app, 'REVIEWER');
      const second = await loginAs(app, 'ADMIN');
      const { stored } = await setup();
      const before = (
        await patch(first.cookie, stored.id, { status: 'RESOLVED' }).expect(200)
      ).body as AdminReportResponseDto;

      const after = (
        await patch(second.cookie, stored.id, { status: 'RESOLVED' }).expect(
          200,
        )
      ).body as AdminReportResponseDto;

      expect(after.resolvedBy?.id).toBe(first.user.id);
      expect(after.resolvedAt).toBe(before.resolvedAt);
    });

    it('смена решения RESOLVED → DISMISSED записывает нового редактора', async () => {
      const first = await loginAs(app, 'REVIEWER');
      const second = await loginAs(app, 'ADMIN');
      const { stored } = await setup();
      await patch(first.cookie, stored.id, { status: 'RESOLVED' }).expect(200);

      const res = await patch(second.cookie, stored.id, {
        status: 'DISMISSED',
      }).expect(200);

      expect((res.body as AdminReportResponseDto).resolvedBy?.id).toBe(
        second.user.id,
      );
    });

    it('неизвестное обращение → 404 NOT_FOUND', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER');

      const res = await patch(cookie, SOME_ID, { status: 'RESOLVED' }).expect(
        404,
      );

      expect(errorOf(res).code).toBe('NOT_FOUND');
    });

    it.each([
      ['id не UUID', 'abc', { status: 'RESOLVED' }],
      ['без статуса', SOME_ID, {}],
      ['неизвестный статус', SOME_ID, { status: 'DONE' }],
      ['статус null', SOME_ID, { status: null }],
      ['лишнее поле', SOME_ID, { status: 'RESOLVED', message: 'подмена' }],
    ])('%s → 400 VALIDATION_ERROR', async (_name, id, body) => {
      const { cookie } = await loginAs(app, 'REVIEWER');

      const res = await patch(cookie, id, body).expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('текст обращения и автора менять нельзя', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER');
      const { stored } = await setup();

      await patch(cookie, stored.id, {
        status: 'RESOLVED',
        message: 'подмена',
        userId: SOME_ID,
      }).expect(400);

      expect(
        await prisma.problemReport.findUniqueOrThrow({
          where: { id: stored.id },
        }),
      ).toMatchObject({ message: 'Непонятно', status: 'OPEN' });
    });
  });
});
