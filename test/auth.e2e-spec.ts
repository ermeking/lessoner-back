import { Controller, Get, INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Server } from 'http';
import request from 'supertest';
import { Roles } from '../src/common/decorators/roles.decorator';
import { OptionalAuth } from '../src/common/decorators/optional-auth.decorator';
import {
  CurrentUser,
  type AuthUser,
} from '../src/common/decorators/current-user.decorator';
import type { MeResponseDto } from '../src/common/dto/me-response.dto';
import { SessionService } from '../src/modules/auth/session.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createUser } from './factories';
import { createTestApp, loginAs, ORIGIN, resetDb, settle } from './setup';

// Endpoints that exist only in tests, to check the guards on routes the app does not have yet.
@Controller('test-guards')
class TestGuardsController {
  @Get('staff')
  @Roles('REVIEWER', 'ADMIN')
  staff() {
    return { ok: true };
  }

  @Get('optional')
  @OptionalAuth()
  optional(@CurrentUser() user: AuthUser | null) {
    return { userId: user?.id ?? null };
  }
}

const PASSWORD = 'Passw0rd!';

interface ErrorBody {
  code: string;
  details?: { field: string; rule: string }[];
}
const errorOf = (res: { body: unknown }) => res.body as ErrorBody;
const meOf = (res: { body: unknown }) => res.body as MeResponseDto;
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('auth (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp({ controllers: [TestGuardsController] });
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    await resetDb(app);
  });
  afterAll(async () => {
    // Registration sends a letter in the background; do not close the app under it.
    await settle(app);
    await app.close();
  });

  const post = (path: string) =>
    request(server).post(`/api/v1${path}`).set('Origin', ORIGIN);
  const get = (path: string) => request(server).get(`/api/v1${path}`);

  const register = (overrides: Record<string, unknown> = {}) =>
    post('/auth/register').send({
      name: 'Айбек',
      email: 'aibek@test.local',
      password: PASSWORD,
      locale: 'ky',
      ...overrides,
    });

  const sessionCookie = (res: request.Response): string => {
    const header = res.headers['set-cookie'] as unknown as string[];
    return header.find((c) => c.startsWith('sid='))!;
  };
  const tokenOf = (setCookie: string) => setCookie.split(';')[0].slice(4);

  describe('регистрация, me и выход', () => {
    it('регистрация → me → выход → me возвращает 401', async () => {
      const registered = await register().expect(201);
      expect(registered.body).toEqual({
        id: expect.any(String) as string,
        name: 'Айбек',
        email: 'aibek@test.local',
        role: 'STUDENT',
        locale: 'ky',
        emailVerified: false,
        hasPassword: true,
      });
      const cookie = sessionCookie(registered).split(';')[0];

      const me = await get('/auth/me').set('Cookie', cookie).expect(200);
      expect(me.body).toEqual(registered.body);

      await post('/auth/logout').set('Cookie', cookie).expect(204);

      const after = await get('/auth/me').set('Cookie', cookie).expect(401);
      expect(errorOf(after).code).toBe('UNAUTHORIZED');
    });

    it('me без входа возвращает 401 UNAUTHORIZED', async () => {
      const res = await get('/auth/me').expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it('ответы не содержат passwordHash и tokenHash', async () => {
      const res = await register().expect(201);
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/passwordHash|tokenHash|argon2/i);
    });

    it('email приводится к нижнему регистру, имя обрезается', async () => {
      const res = await register({
        email: '  Aibek@Test.LOCAL ',
        name: '  Айбек  ',
      }).expect(201);
      expect(meOf(res).email).toBe('aibek@test.local');
      expect(meOf(res).name).toBe('Айбек');
    });

    it('выход удаляет куку в браузере', async () => {
      const { cookie } = await loginAs(app);
      const res = await post('/auth/logout').set('Cookie', cookie).expect(204);
      expect(sessionCookie(res)).toMatch(/^sid=;.*Expires=Thu, 01 Jan 1970/);
    });

    it('выход без входа возвращает 401', async () => {
      const res = await post('/auth/logout').expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });
  });

  describe('кука и хранение сессии', () => {
    it('кука httpOnly, SameSite=Lax, Path=/, без Secure вне продакшна', async () => {
      const res = await register().expect(201);
      const cookie = sessionCookie(res);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\//);
      expect(cookie).toMatch(/Max-Age=2592000/);
      expect(cookie).not.toMatch(/Secure/i);
    });

    it('в БД лежит SHA-256 хеш токена, а не сам токен', async () => {
      const res = await register().expect(201);
      const token = tokenOf(sessionCookie(res));
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const sessions = await prisma.session.findMany();
      expect(sessions).toHaveLength(1);
      expect(sessions[0].tokenHash).toBe(sha256(token));
      expect(JSON.stringify(sessions[0])).not.toContain(token);
    });

    it('пароль хранится как argon2id-хеш', async () => {
      await register().expect(201);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'aibek@test.local' },
      });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.passwordHash).not.toContain(PASSWORD);
    });

    it('вход создаёт новую сессию, у каждой свой токен', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      const first = await post('/auth/login')
        .send({ email: 'a@test.local', password: PASSWORD })
        .expect(200);
      const second = await post('/auth/login')
        .send({ email: 'a@test.local', password: PASSWORD })
        .expect(200);
      expect(tokenOf(sessionCookie(first))).not.toBe(
        tokenOf(sessionCookie(second)),
      );
      expect(await prisma.session.count()).toBe(2);
    });
  });

  describe('вход', () => {
    it('верные данные дают пользователя и куку; email не чувствителен к регистру', async () => {
      await createUser(app, {
        email: 'a@test.local',
        password: PASSWORD,
        name: 'Асан',
        locale: 'en',
      });
      const res = await post('/auth/login')
        .send({ email: 'A@Test.Local', password: PASSWORD })
        .expect(200);
      expect(res.body).toMatchObject({
        email: 'a@test.local',
        name: 'Асан',
        locale: 'en',
      });
      await get('/auth/me')
        .set('Cookie', sessionCookie(res).split(';')[0])
        .expect(200);
    });

    it('неверный email и неверный пароль дают одинаковый ответ INVALID_CREDENTIALS', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });

      const wrongEmail = await post('/auth/login')
        .send({ email: 'nobody@test.local', password: PASSWORD })
        .expect(401);
      const wrongPassword = await post('/auth/login')
        .send({ email: 'a@test.local', password: 'wrong-password' })
        .expect(401);

      expect(wrongEmail.body).toEqual(wrongPassword.body);
      expect(errorOf(wrongEmail).code).toBe('INVALID_CREDENTIALS');
      expect(wrongEmail.headers['set-cookie']).toBeUndefined();
      expect(wrongPassword.headers['set-cookie']).toBeUndefined();
    });

    it('аккаунт без пароля (Google) не пускает по паролю, тот же ответ', async () => {
      await createUser(app, { email: 'g@test.local' });
      const res = await post('/auth/login')
        .send({ email: 'g@test.local', password: PASSWORD })
        .expect(401);
      expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
    });

    it('заблокированный пользователь с верным паролем получает USER_BLOCKED без сессии', async () => {
      await createUser(app, {
        email: 'b@test.local',
        password: PASSWORD,
        blocked: true,
      });
      const res = await post('/auth/login')
        .send({ email: 'b@test.local', password: PASSWORD })
        .expect(403);
      expect(errorOf(res).code).toBe('USER_BLOCKED');
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await prisma.session.count()).toBe(0);
    });

    it('заблокированному с неверным паролем статус блокировки не раскрывается', async () => {
      await createUser(app, {
        email: 'b@test.local',
        password: PASSWORD,
        blocked: true,
      });
      const res = await post('/auth/login')
        .send({ email: 'b@test.local', password: 'wrong-password' })
        .expect(401);
      expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
    });
  });

  describe('повторная регистрация и валидация', () => {
    it('повторная регистрация с тем же email даёт EMAIL_TAKEN', async () => {
      await register().expect(201);
      const res = await register({ name: 'Другой' }).expect(409);
      expect(errorOf(res).code).toBe('EMAIL_TAKEN');
      expect(await prisma.user.count()).toBe(1);
    });

    it('email сравнивается без учёта регистра', async () => {
      await register().expect(201);
      const res = await register({ email: 'AIBEK@test.local' }).expect(409);
      expect(errorOf(res).code).toBe('EMAIL_TAKEN');
    });

    it('две одновременные регистрации с одним email: одна успешна, вторая EMAIL_TAKEN', async () => {
      const results = await Promise.all([register(), register()]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(errorOf(results.find((r) => r.status === 409)!).code).toBe(
        'EMAIL_TAKEN',
      );
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['короткий пароль', { password: 'short' }, 'password'],
      ['невалидный email', { email: 'not-an-email' }, 'email'],
      ['пустое имя', { name: '   ' }, 'name'],
      ['неизвестный язык', { locale: 'de' }, 'locale'],
      ['лишнее поле', { role: 'ADMIN' }, 'role'],
    ])('%s даёт VALIDATION_ERROR', async (_name, override, field) => {
      const res = await register(override).expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      expect(errorOf(res).details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field })]),
      );
    });

    it('роль нельзя задать при регистрации', async () => {
      await register({ role: 'ADMIN' }).expect(400);
      expect(await prisma.user.count()).toBe(0);
    });
  });

  describe('проверка Origin', () => {
    it('POST с чужим Origin даёт 403 ORIGIN_FORBIDDEN', async () => {
      const res = await request(server)
        .post('/api/v1/auth/login')
        .set('Origin', 'https://evil.example')
        .send({ email: 'a@test.local', password: PASSWORD })
        .expect(403);
      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
    });

    it('POST без Origin даёт 403 ORIGIN_FORBIDDEN', async () => {
      const res = await request(server)
        .post('/api/v1/auth/register')
        .send({
          name: 'A',
          email: 'a@test.local',
          password: PASSWORD,
          locale: 'ru',
        })
        .expect(403);
      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
      expect(await prisma.user.count()).toBe(0);
    });

    it('выход с чужим Origin не удаляет сессию', async () => {
      const { cookie } = await loginAs(app);
      await request(server)
        .post('/api/v1/auth/logout')
        .set('Origin', 'https://evil.example')
        .set('Cookie', cookie)
        .expect(403);
      await get('/auth/me').set('Cookie', cookie).expect(200);
    });

    it('GET не требует Origin', async () => {
      await get('/health').expect(200);
    });
  });

  describe('выход со всех устройств', () => {
    it('logout-all удаляет все сессии пользователя, но не чужие', async () => {
      const a = await loginAs(app, 'STUDENT', { email: 'a@test.local' });
      const { token: secondToken } = await app
        .get(SessionService)
        .create(a.user.id);
      const other = await loginAs(app, 'STUDENT', { email: 'b@test.local' });

      expect(await prisma.session.count({ where: { userId: a.user.id } })).toBe(
        2,
      );
      await post('/auth/logout-all').set('Cookie', a.cookie).expect(204);

      expect(await prisma.session.count({ where: { userId: a.user.id } })).toBe(
        0,
      );
      await get('/auth/me').set('Cookie', `sid=${secondToken}`).expect(401);
      await get('/auth/me').set('Cookie', other.cookie).expect(200);
    });
  });

  describe('продление и истечение сессии', () => {
    const sessionOf = (userId: string) =>
      prisma.session.findFirstOrThrow({ where: { userId } });
    const DAY = 24 * 60 * 60 * 1000;

    it('сессия, не использованная больше суток, продлевается и кука выдаётся заново', async () => {
      const { user, cookie } = await loginAs(app);
      const old = new Date(Date.now() - 2 * DAY);
      await prisma.session.updateMany({
        where: { userId: user.id },
        data: { lastUsedAt: old, expiresAt: new Date(Date.now() + 28 * DAY) },
      });

      const res = await get('/auth/me').set('Cookie', cookie).expect(200);

      const session = await sessionOf(user.id);
      expect(session.lastUsedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
      expect(session.expiresAt.getTime()).toBeGreaterThan(
        Date.now() + 29.9 * DAY,
      );
      expect(sessionCookie(res)).toContain(cookie);
      expect(sessionCookie(res)).toMatch(/Max-Age=2592000/);
    });

    it('свежая сессия не меняется и куку не переставляет', async () => {
      const { user, cookie } = await loginAs(app);
      const before = await sessionOf(user.id);

      const res = await get('/auth/me').set('Cookie', cookie).expect(200);

      const after = await sessionOf(user.id);
      expect(after.lastUsedAt).toEqual(before.lastUsedAt);
      expect(after.expiresAt).toEqual(before.expiresAt);
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('просроченная сессия: 401, запись удалена, кука сбрасывается', async () => {
      const { user, cookie } = await loginAs(app);
      await prisma.session.updateMany({
        where: { userId: user.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await get('/auth/me').set('Cookie', cookie).expect(401);

      expect(errorOf(res).code).toBe('UNAUTHORIZED');
      expect(sessionCookie(res)).toMatch(/^sid=;/);
      expect(await prisma.session.count()).toBe(0);
    });

    it('кука с неизвестным токеном: 401', async () => {
      const res = await get('/auth/me')
        .set('Cookie', 'sid=totally-unknown-token')
        .expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });
  });

  describe('блокировка', () => {
    it('заблокированный получает 403 USER_BLOCKED, все его сессии удаляются', async () => {
      const { user, cookie } = await loginAs(app);
      await loginAs(app, 'STUDENT', { email: 'second@test.local' });
      await prisma.session.create({
        data: {
          userId: user.id,
          tokenHash: sha256('another-device'),
          expiresAt: new Date(Date.now() + 1e9),
        },
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });

      const res = await get('/auth/me').set('Cookie', cookie).expect(403);

      expect(errorOf(res).code).toBe('USER_BLOCKED');
      expect(sessionCookie(res)).toMatch(/^sid=;/);
      expect(await prisma.session.count({ where: { userId: user.id } })).toBe(
        0,
      );
      // Другие пользователи не затронуты.
      expect(await prisma.session.count()).toBe(1);

      await get('/auth/me').set('Cookie', cookie).expect(401);
    });

    it('USER_BLOCKED возвращается и на эндпоинтах с @OptionalAuth', async () => {
      const { user, cookie } = await loginAs(app);
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });
      const res = await get('/catalog/tracks')
        .set('Cookie', cookie)
        .expect(403);
      expect(errorOf(res).code).toBe('USER_BLOCKED');
    });
  });

  describe('роли и публичные эндпоинты', () => {
    it('гость на эндпоинте с @Roles получает 401 UNAUTHORIZED', async () => {
      const res = await get('/test-guards/staff').expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });

    it('STUDENT на эндпоинте для персонала получает 403 FORBIDDEN', async () => {
      const { cookie } = await loginAs(app, 'STUDENT');
      const res = await get('/test-guards/staff')
        .set('Cookie', cookie)
        .expect(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    });

    it.each(['REVIEWER', 'ADMIN'] as const)(
      '%s проходит на эндпоинт для персонала',
      async (role) => {
        const { cookie } = await loginAs(app, role);
        await get('/test-guards/staff').set('Cookie', cookie).expect(200);
      },
    );

    it('@OptionalAuth: гость получает null, вошедший — свой id', async () => {
      const guest = await get('/test-guards/optional').expect(200);
      expect(guest.body).toEqual({ userId: null });

      const { user, cookie } = await loginAs(app);
      const signedIn = await get('/test-guards/optional')
        .set('Cookie', cookie)
        .expect(200);
      expect(signedIn.body).toEqual({ userId: user.id });
    });

    it('@OptionalAuth: просроченная кука не мешает гостю', async () => {
      const res = await get('/test-guards/optional')
        .set('Cookie', 'sid=stale-token')
        .expect(200);
      expect(res.body).toEqual({ userId: null });
    });

    it('@Public: health отвечает, даже если сессия заблокированного пользователя в куке', async () => {
      const { user, cookie } = await loginAs(app);
      await prisma.user.update({
        where: { id: user.id },
        data: { blockedAt: new Date() },
      });
      await get('/health').set('Cookie', cookie).expect(200);
    });
  });

  describe('лимиты запросов', () => {
    it('11-й запрос входа с одного IP за минуту получает 429 RATE_LIMITED', async () => {
      const attempt = () =>
        post('/auth/login').send({
          email: 'nobody@test.local',
          password: PASSWORD,
        });
      for (let i = 0; i < 10; i++) {
        await attempt().expect(401);
      }
      const res = await attempt().expect(429);
      expect(errorOf(res).code).toBe('RATE_LIMITED');
    });

    it('лимит регистрации считается отдельно от входа', async () => {
      for (let i = 0; i < 10; i++) {
        await post('/auth/login')
          .send({ email: 'nobody@test.local', password: PASSWORD })
          .expect(401);
      }
      await register().expect(201);
    });

    it('me не попадает под строгий лимит входа', async () => {
      const { cookie } = await loginAs(app);
      for (let i = 0; i < 15; i++) {
        await get('/auth/me').set('Cookie', cookie).expect(200);
      }
    });
  });

  describe('заголовки безопасности', () => {
    it('helmet выставляет базовые заголовки и скрывает X-Powered-By', async () => {
      const res = await get('/health').expect(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });
  });
});
