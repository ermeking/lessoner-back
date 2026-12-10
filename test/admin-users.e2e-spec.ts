import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import { SessionService } from '../src/modules/auth/session.service';
import { SESSION_COOKIE } from '../src/modules/auth/session.rules';
import type {
  AdminGrantResponseDto,
  AdminUserDetailResponseDto,
  AdminUserResponseDto,
  AdminUsersPageResponseDto,
} from '../src/modules/admin-users/dto/admin-users-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons, createUser } from './factories';
import { createTestApp, loginAs, ORIGIN, resetDb } from './setup';

type Method = 'get' | 'post' | 'delete';

const PASSWORD = 'Passw0rd!';
const SOME_ID = '00000000-0000-4000-8000-000000000000';
const errorOf = (res: { body: unknown }) =>
  res.body as { code: string; details?: { field: string; rule: string }[] };

describe('admin-users: пользователи и ручные доступы (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let admin: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    app = await createTestApp();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    await resetDb(app);
    admin = await loginAs(app, 'ADMIN');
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
  const asAdmin = (method: Method, path: string, body?: object) =>
    call(method, path, admin.cookie, body);

  const readLesson = (
    cookie: string,
    course: { slug: string },
    lesson = 'lesson-1',
  ) =>
    request(server)
      .get(`/api/v1/catalog/courses/${course.slug}/lessons/${lesson}`)
      .set('Cookie', cookie);

  describe('права ролей', () => {
    // The body is always listed: with a shorter row Jest would pass its `done` callback in its place.
    const endpoints: [Method, string, object | undefined][] = [
      ['get', '/admin/users', undefined],
      ['get', `/admin/users/${SOME_ID}`, undefined],
      ['post', `/admin/users/${SOME_ID}/block`, undefined],
      ['post', `/admin/users/${SOME_ID}/unblock`, undefined],
      ['post', `/admin/users/${SOME_ID}/grants`, { courseId: SOME_ID }],
      ['delete', `/admin/users/${SOME_ID}/grants/${SOME_ID}`, undefined],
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

    it.each(endpoints)('REVIEWER: %s %s → 403 FORBIDDEN', async (m, p, b) => {
      const { cookie } = await loginAs(app, 'REVIEWER');
      const res = await call(m, p, cookie, b).expect(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    });

    it('изменение с чужого Origin отклоняется ORIGIN_FORBIDDEN, пользователь не заблокирован', async () => {
      const victim = await createUser(app);

      const res = await request(server)
        .post(`/api/v1/admin/users/${victim.id}/block`)
        .set('Origin', 'https://evil.example')
        .set('Cookie', admin.cookie)
        .expect(403);

      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: victim.id } }))
          .blockedAt,
      ).toBeNull();
    });
  });

  describe('GET /admin/users', () => {
    it('отдаёт страницу: новые первыми, всего, без хешей и токенов', async () => {
      await createUser(app, {
        email: 'old@test.local',
        password: PASSWORD,
        emailVerified: true,
      });
      await new Promise((r) => setTimeout(r, 5));
      await createUser(app, { email: 'new@test.local', locale: 'ky' });

      const res = await asAdmin('get', '/admin/users').expect(200);
      const page = res.body as AdminUsersPageResponseDto;

      expect(page).toMatchObject({ total: 3, page: 1, pageSize: 20 });
      expect(page.items.map((u) => u.email)).toEqual([
        'new@test.local',
        'old@test.local',
        admin.user.email,
      ]);
      expect(page.items[0]).toEqual({
        id: expect.any(String) as string,
        email: 'new@test.local',
        name: expect.any(String) as string,
        role: 'STUDENT',
        locale: 'ky',
        emailVerified: false,
        isBlocked: false,
        createdAt: expect.any(String) as string,
      });
      expect(page.items[1].emailVerified).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|tokenHash|argon2/,
      );
    });

    it('делит на страницы и считает всего по всему списку', async () => {
      for (let i = 0; i < 4; i++) await createUser(app);

      const first = (
        await asAdmin('get', '/admin/users?page=1&pageSize=2').expect(200)
      ).body as AdminUsersPageResponseDto;
      const second = (
        await asAdmin('get', '/admin/users?page=2&pageSize=2').expect(200)
      ).body as AdminUsersPageResponseDto;
      const beyond = (
        await asAdmin('get', '/admin/users?page=9&pageSize=2').expect(200)
      ).body as AdminUsersPageResponseDto;

      expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2 });
      expect(first.items).toHaveLength(2);
      expect(second.items).toHaveLength(2);
      expect(beyond.items).toHaveLength(0);
      const ids = [...first.items, ...second.items].map((u) => u.id);
      expect(new Set(ids).size).toBe(4);
    });

    it('ищет по части email и имени без учёта регистра', async () => {
      await createUser(app, { email: 'aibek@test.local', name: 'Айбек' });
      await createUser(app, {
        email: 'nur@test.local',
        name: 'Нурбек Aibekov',
      });
      await createUser(app, { email: 'other@test.local', name: 'Другой' });

      const byEmail = (
        await asAdmin('get', '/admin/users?search=AIBEK').expect(200)
      ).body as AdminUsersPageResponseDto;
      const byName = (
        await asAdmin(
          'get',
          `/admin/users?search=${encodeURIComponent('нурбек')}`,
        ).expect(200)
      ).body as AdminUsersPageResponseDto;

      expect(byEmail.items.map((u) => u.email).sort()).toEqual([
        'aibek@test.local',
        'nur@test.local',
      ]);
      expect(byEmail.total).toBe(2);
      expect(byName.items.map((u) => u.email)).toEqual(['nur@test.local']);
    });

    it('показывает заблокированных с isBlocked: true', async () => {
      await createUser(app, { email: 'bad@test.local', blocked: true });

      const page = (
        await asAdmin('get', '/admin/users?search=bad@').expect(200)
      ).body as AdminUsersPageResponseDto;

      expect(page.items[0].isBlocked).toBe(true);
    });

    it.each([
      ['page=0'],
      ['page=-1'],
      ['page=abc'],
      ['pageSize=0'],
      ['pageSize=101'],
      [`search=${'a'.repeat(101)}`],
      ['unknown=1'],
    ])('?%s → 400 VALIDATION_ERROR', async (query) => {
      const res = await asAdmin('get', `/admin/users?${query}`).expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('GET /admin/users/:id', () => {
    it('собирает прогресс по курсам, число сдач и выданные доступы', async () => {
      const student = await createUser(app, { password: PASSWORD });
      const free = await createCourseWithLessons(app, { lessons: 3 });
      const paid = await createCourseWithLessons(app, { access: 'PAID' });
      await prisma.lessonProgress.createMany({
        data: [
          {
            userId: student.id,
            lessonId: free.lessons[0].id,
            status: 'COMPLETED',
            completedAt: new Date(),
          },
          {
            userId: student.id,
            lessonId: free.lessons[1].id,
            status: 'IN_PROGRESS',
          },
        ],
      });
      await prisma.submission.createMany({
        data: [
          {
            userId: student.id,
            exerciseId: free.exercises[0].id,
            code: 'a',
            passed: false,
            testsPassed: 0,
            testsTotal: 1,
          },
          {
            userId: student.id,
            exerciseId: free.exercises[0].id,
            code: 'b',
            passed: true,
            testsPassed: 1,
            testsTotal: 1,
          },
        ],
      });
      await asAdmin('post', `/admin/users/${student.id}/grants`, {
        courseId: paid.course.id,
        note: 'Победитель конкурса',
      }).expect(201);

      const res = await asAdmin('get', `/admin/users/${student.id}`).expect(
        200,
      );
      const detail = res.body as AdminUserDetailResponseDto;

      expect(detail).toMatchObject({
        id: student.id,
        email: student.email,
        submissionsCount: 2,
        completedLessonsCount: 1,
      });
      expect(detail.courses).toEqual([
        {
          courseId: free.course.id,
          slug: free.course.slug,
          title: expect.any(String) as string,
          startedLessons: 2,
          completedLessons: 1,
          totalLessons: 3,
        },
      ]);
      expect(detail.grants).toHaveLength(1);
      expect(detail.grants[0]).toMatchObject({
        courseId: paid.course.id,
        courseSlug: paid.course.slug,
        source: 'MANUAL',
        note: 'Победитель конкурса',
        grantedById: admin.user.id,
      });
      expect(JSON.stringify(res.body)).not.toMatch(
        /passwordHash|tokenHash|argon2/,
      );
    });

    it('новичок без активности: нули и пустые списки', async () => {
      const student = await createUser(app);

      const detail = (
        await asAdmin('get', `/admin/users/${student.id}`).expect(200)
      ).body as AdminUserDetailResponseDto;

      expect(detail).toMatchObject({
        submissionsCount: 0,
        completedLessonsCount: 0,
        courses: [],
        grants: [],
      });
    });

    it('чужого пользователя нет → 404 NOT_FOUND', async () => {
      const res = await asAdmin('get', `/admin/users/${SOME_ID}`).expect(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    });

    it('id не UUID → 400 VALIDATION_ERROR', async () => {
      const res = await asAdmin('get', '/admin/users/not-a-uuid').expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('блокировка', () => {
    it('закрывает все сессии: старая кука больше не работает, вход закрыт USER_BLOCKED', async () => {
      const victim = await createUser(app, {
        email: 'victim@test.local',
        password: PASSWORD,
      });
      const sessions = app.get(SessionService);
      const first = await sessions.create(victim.id);
      const second = await sessions.create(victim.id);

      const res = await asAdmin(
        'post',
        `/admin/users/${victim.id}/block`,
      ).expect(200);

      expect((res.body as AdminUserResponseDto).isBlocked).toBe(true);
      expect(await prisma.session.count({ where: { userId: victim.id } })).toBe(
        0,
      );
      for (const { token } of [first, second]) {
        const me = await request(server)
          .get('/api/v1/auth/me')
          .set('Cookie', `${SESSION_COOKIE}=${token}`)
          .expect(401);
        expect(errorOf(me).code).toBe('UNAUTHORIZED');
      }
      const login = await request(server)
        .post('/api/v1/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: 'victim@test.local', password: PASSWORD })
        .expect(403);
      expect(errorOf(login).code).toBe('USER_BLOCKED');
    });

    it('сессия, оставшаяся после блокировки, тоже даёт USER_BLOCKED', async () => {
      const victim = await createUser(app);
      await asAdmin('post', `/admin/users/${victim.id}/block`).expect(200);
      const { token } = await app.get(SessionService).create(victim.id);

      const res = await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', `${SESSION_COOKIE}=${token}`)
        .expect(403);

      expect(errorOf(res).code).toBe('USER_BLOCKED');
    });

    it('не трогает сессии других пользователей', async () => {
      const victim = await createUser(app);
      const bystander = await loginAs(app, 'STUDENT');

      await asAdmin('post', `/admin/users/${victim.id}/block`).expect(200);

      await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', bystander.cookie)
        .expect(200);
      await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', admin.cookie)
        .expect(200);
    });

    it('себя заблокировать нельзя: 403 FORBIDDEN, сессия жива', async () => {
      const res = await asAdmin(
        'post',
        `/admin/users/${admin.user.id}/block`,
      ).expect(403);

      expect(errorOf(res).code).toBe('FORBIDDEN');
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } }))
          .blockedAt,
      ).toBeNull();
      await asAdmin('get', '/admin/users').expect(200);
    });

    it('другого администратора заблокировать можно', async () => {
      const other = await loginAs(app, 'ADMIN');

      await asAdmin('post', `/admin/users/${other.user.id}/block`).expect(200);

      await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', other.cookie)
        .expect(401);
    });

    it('повторная блокировка сохраняет первую дату', async () => {
      const victim = await createUser(app);
      await asAdmin('post', `/admin/users/${victim.id}/block`).expect(200);
      const first = (
        await prisma.user.findUniqueOrThrow({ where: { id: victim.id } })
      ).blockedAt;
      await new Promise((r) => setTimeout(r, 5));

      await asAdmin('post', `/admin/users/${victim.id}/block`).expect(200);

      const second = (
        await prisma.user.findUniqueOrThrow({ where: { id: victim.id } })
      ).blockedAt;
      expect(second?.getTime()).toBe(first?.getTime());
    });

    it('неизвестный пользователь → 404 NOT_FOUND', async () => {
      const res = await asAdmin('post', `/admin/users/${SOME_ID}/block`).expect(
        404,
      );
      expect(errorOf(res).code).toBe('NOT_FOUND');
    });

    it('разблокировка возвращает вход', async () => {
      const victim = await createUser(app, {
        email: 'victim@test.local',
        password: PASSWORD,
        blocked: true,
      });

      const res = await asAdmin(
        'post',
        `/admin/users/${victim.id}/unblock`,
      ).expect(200);

      expect((res.body as AdminUserResponseDto).isBlocked).toBe(false);
      await request(server)
        .post('/api/v1/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: 'victim@test.local', password: PASSWORD })
        .expect(200);
    });

    it('разблокировка неизвестного пользователя → 404 NOT_FOUND', async () => {
      const res = await asAdmin(
        'post',
        `/admin/users/${SOME_ID}/unblock`,
      ).expect(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    });
  });

  describe('ручные доступы', () => {
    it('выдача открывает платный урок, отзыв закрывает снова', async () => {
      const student = await loginAs(app, 'STUDENT');
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
        lessons: 2,
      });
      const denied = await readLesson(student.cookie, course).expect(403);
      expect(errorOf(denied).code).toBe('COURSE_NOT_PURCHASED');

      const granted = await asAdmin(
        'post',
        `/admin/users/${student.user.id}/grants`,
        { courseId: course.id },
      ).expect(201);
      const grant = granted.body as AdminGrantResponseDto;

      expect(grant).toMatchObject({
        courseId: course.id,
        courseSlug: course.slug,
        source: 'MANUAL',
        note: null,
        grantedById: admin.user.id,
      });
      await readLesson(student.cookie, course).expect(200);

      await asAdmin(
        'delete',
        `/admin/users/${student.user.id}/grants/${grant.id}`,
      ).expect(204);

      const again = await readLesson(student.cookie, course).expect(403);
      expect(errorOf(again).code).toBe('COURSE_NOT_PURCHASED');
      expect(await prisma.accessGrant.count()).toBe(0);
    });

    it('запись в базе: источник MANUAL, выдал текущий администратор, заметка обрезана по краям', async () => {
      const student = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });

      await asAdmin('post', `/admin/users/${student.id}/grants`, {
        courseId: course.id,
        note: '  Стипендия  ',
      }).expect(201);

      expect(await prisma.accessGrant.findFirstOrThrow()).toMatchObject({
        userId: student.id,
        courseId: course.id,
        source: 'MANUAL',
        grantedById: admin.user.id,
        note: 'Стипендия',
      });
    });

    it('тело не может подменить источник или того, кто выдал', async () => {
      const student = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });

      const res = await asAdmin('post', `/admin/users/${student.id}/grants`, {
        courseId: course.id,
        source: 'PURCHASE',
        grantedById: student.id,
      }).expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      expect(await prisma.accessGrant.count()).toBe(0);
    });

    it('бесплатный курс выдавать незачем: VALIDATION_ERROR courseId/notPaid', async () => {
      const student = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'FREE',
      });

      const res = await asAdmin('post', `/admin/users/${student.id}/grants`, {
        courseId: course.id,
      }).expect(400);

      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ field: 'courseId', rule: 'notPaid' }],
      });
    });

    it('курса нет: VALIDATION_ERROR courseId/notFound', async () => {
      const student = await createUser(app);

      const res = await asAdmin('post', `/admin/users/${student.id}/grants`, {
        courseId: SOME_ID,
      }).expect(400);

      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ field: 'courseId', rule: 'notFound' }],
      });
    });

    it('повторная выдача: VALIDATION_ERROR courseId/alreadyGranted, запись одна', async () => {
      const student = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });
      const grant = () =>
        asAdmin('post', `/admin/users/${student.id}/grants`, {
          courseId: course.id,
        });
      await grant().expect(201);

      const res = await grant().expect(400);

      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ field: 'courseId', rule: 'alreadyGranted' }],
      });
      expect(await prisma.accessGrant.count()).toBe(1);
    });

    it('два одновременных запроса дают одну выдачу', async () => {
      const student = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });

      const results = await Promise.all(
        [1, 2, 3].map(() =>
          asAdmin('post', `/admin/users/${student.id}/grants`, {
            courseId: course.id,
          }),
        ),
      );

      expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400]);
      expect(await prisma.accessGrant.count()).toBe(1);
    });

    it('неизвестный пользователь → 404 NOT_FOUND', async () => {
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });

      const res = await asAdmin('post', `/admin/users/${SOME_ID}/grants`, {
        courseId: course.id,
      }).expect(404);

      expect(errorOf(res).code).toBe('NOT_FOUND');
    });

    it.each([
      ['courseId не UUID', { courseId: 'abc' }],
      ['без courseId', {}],
      ['пустая заметка', { courseId: SOME_ID, note: '   ' }],
      ['заметка null', { courseId: SOME_ID, note: null }],
      ['заметка длиннее 500', { courseId: SOME_ID, note: 'я'.repeat(501) }],
    ])('%s → 400 VALIDATION_ERROR', async (_name, body) => {
      const student = await createUser(app);

      const res = await asAdmin(
        'post',
        `/admin/users/${student.id}/grants`,
        body,
      ).expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('чужой grantId по пути другого пользователя → 404, доступ цел', async () => {
      const owner = await createUser(app);
      const stranger = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });
      const grant = (
        await asAdmin('post', `/admin/users/${owner.id}/grants`, {
          courseId: course.id,
        }).expect(201)
      ).body as AdminGrantResponseDto;

      const res = await asAdmin(
        'delete',
        `/admin/users/${stranger.id}/grants/${grant.id}`,
      ).expect(404);

      expect(errorOf(res).code).toBe('NOT_FOUND');
      expect(await prisma.accessGrant.count()).toBe(1);
    });

    it('несуществующий grantId → 404 NOT_FOUND', async () => {
      const student = await createUser(app);

      const res = await asAdmin(
        'delete',
        `/admin/users/${student.id}/grants/${SOME_ID}`,
      ).expect(404);

      expect(errorOf(res).code).toBe('NOT_FOUND');
    });

    it('после отзыва доступ можно выдать снова', async () => {
      const student = await createUser(app);
      const { course } = await createCourseWithLessons(app, {
        access: 'PAID',
      });
      const first = (
        await asAdmin('post', `/admin/users/${student.id}/grants`, {
          courseId: course.id,
        }).expect(201)
      ).body as AdminGrantResponseDto;
      await asAdmin(
        'delete',
        `/admin/users/${student.id}/grants/${first.id}`,
      ).expect(204);

      const again = await asAdmin('post', `/admin/users/${student.id}/grants`, {
        courseId: course.id,
      }).expect(201);

      expect((again.body as AdminGrantResponseDto).id).not.toBe(first.id);
    });
  });
});
