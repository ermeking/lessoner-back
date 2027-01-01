import { INestApplication } from '@nestjs/common';
import argon2 from 'argon2';
import type { Server } from 'http';
import request from 'supertest';
import type { MeResponseDto } from '../src/common/dto/me-response.dto';
import { SESSION_COOKIE } from '../src/modules/auth/session.rules';
import { SessionService } from '../src/modules/auth/session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons, createUser } from './factories';
import { createTestApp, loginAs, ORIGIN, resetDb, settle } from './setup';

const PASSWORD = 'Passw0rd!';
const NEW_PASSWORD = 'NewPassw0rd!';
const errorOf = (res: { body: unknown }) =>
  res.body as { code: string; details?: { field: string; rule: string }[] };

describe('users: профиль и смена пароля (e2e)', () => {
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
    await settle(app);
    await app.close();
  });

  const patchMe = (cookie?: string) => {
    const req = request(server).patch('/api/v1/users/me').set('Origin', ORIGIN);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const postPassword = (cookie?: string) => {
    const req = request(server)
      .post('/api/v1/users/me/password')
      .set('Origin', ORIGIN);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const meRequest = (cookie: string) =>
    request(server).get('/api/v1/auth/me').set('Cookie', cookie);
  const meOf = async (cookie: string) =>
    (await meRequest(cookie).expect(200)).body as MeResponseDto;
  const login = (email: string, password: string) =>
    request(server)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email, password });
  const sessionCount = (userId: string) =>
    prisma.session.count({ where: { userId } });
  /** One more live session of the same user (another device). */
  const openAnotherSession = async (userId: string): Promise<string> => {
    const { token } = await app.get(SessionService).create(userId);
    return `${SESSION_COOKIE}=${token}`;
  };

  describe('PATCH /users/me', () => {
    it('гость получает 401 UNAUTHORIZED', async () => {
      const res = await patchMe().send({ name: 'Новое' }).expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it('меняет имя и язык и возвращает обновлённый профиль', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        name: 'Старое',
        locale: 'ru',
        password: PASSWORD,
      });

      const res = await patchMe(cookie)
        .send({ name: 'Айбек', locale: 'ky' })
        .expect(200);

      const body = res.body as MeResponseDto;
      expect(body).toEqual({
        id: user.id,
        name: 'Айбек',
        email: user.email,
        role: 'STUDENT',
        locale: 'ky',
        emailVerified: false,
        hasPassword: true,
      });
      // Not just echoed: the next request reads the same thing from the database.
      expect(await meOf(cookie)).toEqual(body);
    });

    it('присланное только имя не трогает язык, и наоборот', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', {
        name: 'Старое',
        locale: 'en',
      });

      await patchMe(cookie).send({ name: 'Только имя' }).expect(200);
      expect(await meOf(cookie)).toMatchObject({
        name: 'Только имя',
        locale: 'en',
      });

      await patchMe(cookie).send({ locale: 'ky' }).expect(200);
      expect(await meOf(cookie)).toMatchObject({
        name: 'Только имя',
        locale: 'ky',
      });
    });

    it('пустое тело ничего не меняет и отвечает 200', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', {
        name: 'Как было',
        locale: 'en',
      });
      const before = await meOf(cookie);

      const res = await patchMe(cookie).send({}).expect(200);

      expect(res.body).toEqual(before);
    });

    it('имя обрезается по краям', async () => {
      const { cookie } = await loginAs(app);
      await patchMe(cookie).send({ name: '  Айбек  ' }).expect(200);
      expect((await meOf(cookie)).name).toBe('Айбек');
    });

    it.each([
      ['пустое имя', { name: '' }, 'name'],
      ['имя из пробелов', { name: '   ' }, 'name'],
      ['имя длиннее 100 символов', { name: 'я'.repeat(101) }, 'name'],
      ['имя не строка', { name: 42 }, 'name'],
      ['имя null', { name: null }, 'name'],
      ['неизвестный язык', { locale: 'fr' }, 'locale'],
      ['язык null', { locale: null }, 'locale'],
    ])(
      '%s даёт VALIDATION_ERROR и ничего не меняет',
      async (_, body, field) => {
        const { cookie } = await loginAs(app, 'STUDENT', {
          name: 'Как было',
          locale: 'ru',
        });

        const res = await patchMe(cookie).send(body).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        expect(errorOf(res).details?.map((d) => d.field)).toContain(field);
        expect(await meOf(cookie)).toMatchObject({
          name: 'Как было',
          locale: 'ru',
        });
      },
    );

    it.each([
      ['role', { role: 'ADMIN' }],
      ['email', { email: 'hijack@test.local' }],
      ['passwordHash', { passwordHash: 'x' }],
      ['emailVerified', { emailVerified: true }],
      ['id', { id: '00000000-0000-0000-0000-000000000000' }],
    ])('поле %s в теле не принимается и не меняется', async (_, extra) => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });

      const res = await patchMe(cookie)
        .send({ name: 'Новое', ...extra })
        .expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      const stored = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(stored).toMatchObject({
        id: user.id,
        role: 'STUDENT',
        email: user.email,
        name: user.name,
        passwordHash: user.passwordHash,
        emailVerifiedAt: null,
      });
    });

    it('меняет только профиль владельца сессии', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', { name: 'Первый' });
      const other = await createUser(app, { name: 'Чужой', locale: 'en' });

      await patchMe(cookie).send({ name: 'Новое', locale: 'ky' }).expect(200);

      expect(
        await prisma.user.findUniqueOrThrow({ where: { id: other.id } }),
      ).toMatchObject({ name: 'Чужой', locale: 'en' });
    });

    it('запрос с чужого Origin отклоняется ORIGIN_FORBIDDEN', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', { name: 'Как было' });

      const res = await request(server)
        .patch('/api/v1/users/me')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie)
        .send({ name: 'Взлом' })
        .expect(403);

      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
      expect((await meOf(cookie)).name).toBe('Как было');
    });

    it('заблокированный пользователь получает 403 USER_BLOCKED', async () => {
      const { user, cookie } = await loginAs(app);
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });

      const res = await patchMe(cookie).send({ name: 'Новое' }).expect(403);

      expect(errorOf(res).code).toBe('USER_BLOCKED');
    });
  });

  describe('POST /users/me/password', () => {
    it('гость получает 401 UNAUTHORIZED', async () => {
      const res = await postPassword()
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it('с верным текущим паролем меняет пароль: новый работает, старый нет', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });

      await postPassword(cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      await login(user.email, NEW_PASSWORD).expect(200);
      const old = await login(user.email, PASSWORD).expect(401);
      expect(errorOf(old).code).toBe('INVALID_CREDENTIALS');
    });

    it('новый пароль хранится как argon2id-хеш, а не открытым текстом', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });

      await postPassword(cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      const { passwordHash } = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(passwordHash).toMatch(/^\$argon2id\$/);
      expect(passwordHash).not.toContain(NEW_PASSWORD);
      expect(await argon2.verify(passwordHash!, NEW_PASSWORD)).toBe(true);
    });

    it('неверный текущий пароль даёт 401 INVALID_CREDENTIALS и ничего не меняет', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });
      const anotherCookie = await openAnotherSession(user.id);

      const res = await postPassword(cookie)
        .send({ currentPassword: 'WrongPassw0rd', newPassword: NEW_PASSWORD })
        .expect(401);

      expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
      await login(user.email, NEW_PASSWORD).expect(401);
      // A failed attempt closes nothing: both sessions of the user still work.
      await meOf(cookie);
      await meOf(anotherCookie);
    });

    it('без текущего пароля у пользователя с паролем — тоже INVALID_CREDENTIALS', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });

      const res = await postPassword(cookie)
        .send({ newPassword: NEW_PASSWORD })
        .expect(401);

      expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
      await login(user.email, NEW_PASSWORD).expect(401);
      await login(user.email, PASSWORD).expect(200);
    });

    it('после смены закрываются все остальные сессии, текущая остаётся', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });
      const anotherCookie = await openAnotherSession(user.id);
      const thirdCookie = await openAnotherSession(user.id);
      expect(await sessionCount(user.id)).toBe(3);

      await postPassword(cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      expect(await sessionCount(user.id)).toBe(1);
      await meOf(cookie);
      await meRequest(anotherCookie).expect(401);
      await meRequest(thirdCookie).expect(401);
    });

    it('сессии других пользователей не затрагиваются', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', { password: PASSWORD });
      const other = await loginAs(app, 'STUDENT', { password: PASSWORD });

      await postPassword(cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      await meOf(other.cookie);
      await login(other.user.email, PASSWORD).expect(200);
    });

    it('неиспользованная ссылка сброса пароля после смены перестаёт работать', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });
      const other = await createUser(app, { password: PASSWORD });
      const issueResetToken = (userId: string, tokenHash: string) =>
        prisma.userToken.create({
          data: {
            userId,
            type: 'PASSWORD_RESET',
            tokenHash,
            expiresAt: new Date(Date.now() + 3_600_000),
          },
        });
      await issueResetToken(user.id, 'mine');
      await issueResetToken(other.id, 'theirs');

      await postPassword(cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(204);

      expect(await prisma.userToken.count({ where: { userId: user.id } })).toBe(
        0,
      );
      expect(
        await prisma.userToken.count({ where: { userId: other.id } }),
      ).toBe(1);
    });

    describe('пользователь без пароля (вход только через Google)', () => {
      it('задаёт первый пароль без текущего и затем входит по нему', async () => {
        const { user, cookie } = await loginAs(app, 'STUDENT', {
          emailVerified: true,
        });
        expect((await meOf(cookie)).hasPassword).toBe(false);
        await login(user.email, NEW_PASSWORD).expect(401);

        await postPassword(cookie)
          .send({ newPassword: NEW_PASSWORD })
          .expect(204);

        expect((await meOf(cookie)).hasPassword).toBe(true);
        await login(user.email, NEW_PASSWORD).expect(200);
      });

      it('присланный текущий пароль игнорируется', async () => {
        const { user, cookie } = await loginAs(app, 'STUDENT', {
          emailVerified: true,
        });

        await postPassword(cookie)
          .send({ currentPassword: 'anything', newPassword: NEW_PASSWORD })
          .expect(204);

        await login(user.email, NEW_PASSWORD).expect(200);
      });

      it('остальные сессии тоже закрываются', async () => {
        const { user, cookie } = await loginAs(app, 'STUDENT', {
          emailVerified: true,
        });
        const anotherCookie = await openAnotherSession(user.id);

        await postPassword(cookie)
          .send({ newPassword: NEW_PASSWORD })
          .expect(204);

        await meOf(cookie);
        await meRequest(anotherCookie).expect(401);
      });
    });

    it.each([
      [
        'короче 8 символов',
        { currentPassword: PASSWORD, newPassword: 'short' },
      ],
      [
        'длиннее 128 символов',
        { currentPassword: PASSWORD, newPassword: 'a'.repeat(129) },
      ],
      ['не строка', { currentPassword: PASSWORD, newPassword: 12345678 }],
      ['не прислан', { currentPassword: PASSWORD }],
    ])(
      'новый пароль %s: VALIDATION_ERROR, пароль и сессии не меняются',
      async (_, body) => {
        const { user, cookie } = await loginAs(app, 'STUDENT', {
          password: PASSWORD,
        });
        const anotherCookie = await openAnotherSession(user.id);

        const res = await postPassword(cookie).send(body).expect(400);

        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        expect(errorOf(res).details?.map((d) => d.field)).toContain(
          'newPassword',
        );
        await login(user.email, PASSWORD).expect(200);
        await meOf(anotherCookie);
      },
    );

    it('слишком длинный текущий пароль отклоняется до проверки хеша', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', { password: PASSWORD });

      const res = await postPassword(cookie)
        .send({ currentPassword: 'a'.repeat(129), newPassword: NEW_PASSWORD })
        .expect(400);

      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('запрос с чужого Origin отклоняется ORIGIN_FORBIDDEN', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });

      const res = await request(server)
        .post('/api/v1/users/me/password')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(403);

      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
      await login(user.email, PASSWORD).expect(200);
    });

    it('заблокированный пользователь получает 403 USER_BLOCKED', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });

      const res = await postPassword(cookie)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
        .expect(403);

      expect(errorOf(res).code).toBe('USER_BLOCKED');
    });

    it('11-я попытка за минуту с одного IP получает 429 RATE_LIMITED (перебор текущего пароля)', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', { password: PASSWORD });
      const attempt = () =>
        postPassword(cookie).send({
          currentPassword: 'WrongPassw0rd',
          newPassword: NEW_PASSWORD,
        });

      for (let i = 0; i < 10; i++) {
        await attempt().expect(401);
      }
      const res = await attempt().expect(429);

      expect(errorOf(res).code).toBe('RATE_LIMITED');
    });
  });

  describe('POST /users/me/delete', () => {
    const deleteMe = (cookie?: string) => {
      const req = request(server)
        .post('/api/v1/users/me/delete')
        .set('Origin', ORIGIN);
      return cookie ? req.set('Cookie', cookie) : req;
    };
    const exists = async (id: string) =>
      (await prisma.user.count({ where: { id } })) === 1;

    it('гость получает 401 UNAUTHORIZED', async () => {
      const res = await deleteMe().send({}).expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it('удаляет аккаунт с прогрессом и сдачами, чужие данные остаются', async () => {
      const { lessons, exercises } = await createCourseWithLessons(app);
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });
      const other = await loginAs(app, 'STUDENT');
      for (const userId of [user.id, other.user.id]) {
        await prisma.lessonProgress.create({
          data: { userId, lessonId: lessons[0].id },
        });
        await prisma.submission.create({
          data: {
            userId,
            exerciseId: exercises[0].id,
            code: 'x',
            passed: true,
            testsPassed: 1,
            testsTotal: 1,
          },
        });
      }

      const res = await deleteMe(cookie)
        .send({ currentPassword: PASSWORD })
        .expect(204);

      expect(String(res.headers['set-cookie'])).toMatch(/^sid=;/);
      expect(await exists(user.id)).toBe(false);
      await meRequest(cookie).expect(401);
      await login(user.email, PASSWORD).expect(401);
      expect(await prisma.submission.findMany()).toMatchObject([
        { userId: other.user.id },
      ]);
      expect(await prisma.lessonProgress.findMany()).toMatchObject([
        { userId: other.user.id },
      ]);
      await meOf(other.cookie);
    });

    it('неверный или пропущенный пароль даёт 401 INVALID_CREDENTIALS, аккаунт остаётся', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT', {
        password: PASSWORD,
      });
      for (const body of [{ currentPassword: 'WrongPassw0rd' }, {}]) {
        const res = await deleteMe(cookie).send(body).expect(401);
        expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
      }
      expect(await exists(user.id)).toBe(true);
    });

    it('пользователь без пароля (вход через Google) удаляется без него', async () => {
      const { user, cookie } = await loginAs(app, 'STUDENT');
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: null },
      });
      await deleteMe(cookie).send({}).expect(204);
      expect(await exists(user.id)).toBe(false);
    });

    it('администратор получает 403 FORBIDDEN', async () => {
      const { user, cookie } = await loginAs(app, 'ADMIN', {
        password: PASSWORD,
      });
      const res = await deleteMe(cookie)
        .send({ currentPassword: PASSWORD })
        .expect(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
      expect(await exists(user.id)).toBe(true);
    });
  });
});
