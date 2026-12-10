import { INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Server } from 'http';
import request from 'supertest';
import type { MeResponseDto } from '../src/modules/auth/dto/me-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createUser } from './factories';
import { FakeMailTransport, type SentMail } from './fake-mail-transport';
import {
  createTestApp,
  loginAs,
  mailbox,
  ORIGIN,
  resetDb,
  settle,
} from './setup';

const PASSWORD = 'Passw0rd!';
const NEW_PASSWORD = 'NewPassw0rd!';
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const errorOf = (res: { body: unknown }) => res.body as { code: string };

describe('auth: письма, подтверждение email и сброс пароля (e2e)', () => {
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

  const post = (path: string) =>
    request(server).post(`/api/v1${path}`).set('Origin', ORIGIN);
  const get = (path: string) => request(server).get(`/api/v1${path}`);

  const letters = (): SentMail[] => mailbox(app).sent;
  /** Letters for one address, after background work has finished. */
  const lettersTo = async (email: string): Promise<SentMail[]> => {
    await settle(app);
    return letters().filter((m) => m.to === email);
  };

  const register = (overrides: Record<string, unknown> = {}) =>
    post('/auth/register').send({
      name: 'Айбек',
      email: 'aibek@test.local',
      password: PASSWORD,
      locale: 'ru',
      ...overrides,
    });

  const forgot = (email: string) =>
    post('/auth/password/forgot').send({ email });

  const meOf = async (cookie: string) =>
    (await get('/auth/me').set('Cookie', cookie).expect(200))
      .body as MeResponseDto;

  describe('письмо после регистрации', () => {
    it.each([
      ['ru', 'Подтвердите email'],
      ['ky', 'почтаны ырастаңыз'],
      ['en', 'Confirm your email'],
    ] as const)(
      'пользователь с языком %s получает письмо подтверждения на своём языке',
      async (locale, subjectPart) => {
        await register({ locale }).expect(201);

        const [mail] = await lettersTo('aibek@test.local');
        expect(mail.subject).toContain(subjectPart);
        const link = FakeMailTransport.linkOf(mail);
        expect(link.origin).toBe(ORIGIN);
        expect(link.pathname).toBe(`/${locale}/verify-email`);
      },
    );

    it('в БД хранится хеш токена из письма, а не сам токен', async () => {
      await register().expect(201);
      const [mail] = await lettersTo('aibek@test.local');
      const token = FakeMailTransport.tokenOf(mail);

      const rows = await prisma.userToken.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: 'EMAIL_VERIFY',
        tokenHash: sha256(token),
        usedAt: null,
      });
      expect(JSON.stringify(rows[0])).not.toContain(token);
      const ttl = rows[0].expiresAt.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(23.9 * 3600_000);
      expect(ttl).toBeLessThanOrEqual(24 * 3600_000);
    });

    it('имя пользователя с разметкой не попадает в HTML письма как есть', async () => {
      await register({ name: '<img src=x onerror=alert(1)>' }).expect(201);
      const [mail] = await lettersTo('aibek@test.local');
      expect(mail.html).not.toContain('<img');
      expect(mail.html).toContain('&lt;img');
    });

    it('сбой почтового сервера не ломает регистрацию', async () => {
      const spy = jest
        .spyOn(mailbox(app), 'sendMail')
        .mockRejectedValue(new Error('SMTP down'));
      try {
        const res = await register().expect(201);
        await settle(app);
        expect((res.body as MeResponseDto).email).toBe('aibek@test.local');
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('подтверждение email', () => {
    it('токен из письма подтверждает email, повторное использование даёт TOKEN_INVALID', async () => {
      const registered = await register().expect(201);
      const cookie = (
        registered.headers['set-cookie'] as unknown as string[]
      )[0].split(';')[0];
      expect((registered.body as MeResponseDto).emailVerified).toBe(false);
      const token = FakeMailTransport.tokenOf(
        (await lettersTo('aibek@test.local'))[0],
      );

      await post('/auth/verify-email').send({ token }).expect(204);

      expect((await meOf(cookie)).emailVerified).toBe(true);
      const again = await post('/auth/verify-email')
        .send({ token })
        .expect(400);
      expect(errorOf(again).code).toBe('TOKEN_INVALID');
    });

    it('подтверждение работает и без входа в аккаунт (ссылку открывают в другом браузере)', async () => {
      await register().expect(201);
      const token = FakeMailTransport.tokenOf(
        (await lettersTo('aibek@test.local'))[0],
      );
      // Без Cookie: запрос от гостя.
      await post('/auth/verify-email').send({ token }).expect(204);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'aibek@test.local' },
      });
      expect(user.emailVerifiedAt).not.toBeNull();
    });

    it('истёкший токен даёт TOKEN_INVALID и не подтверждает email', async () => {
      await register().expect(201);
      const token = FakeMailTransport.tokenOf(
        (await lettersTo('aibek@test.local'))[0],
      );
      await prisma.userToken.updateMany({
        where: { tokenHash: sha256(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await post('/auth/verify-email').send({ token }).expect(400);

      expect(errorOf(res).code).toBe('TOKEN_INVALID');
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'aibek@test.local' },
      });
      expect(user.emailVerifiedAt).toBeNull();
    });

    it('неизвестный токен даёт TOKEN_INVALID', async () => {
      const res = await post('/auth/verify-email')
        .send({ token: 'unknown-token' })
        .expect(400);
      expect(errorOf(res).code).toBe('TOKEN_INVALID');
    });

    it('токен сброса пароля не подходит для подтверждения email', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      await forgot('a@test.local').expect(204);
      const token = FakeMailTransport.tokenOf(
        (await lettersTo('a@test.local'))[0],
      );

      const res = await post('/auth/verify-email').send({ token }).expect(400);

      expect(errorOf(res).code).toBe('TOKEN_INVALID');
    });

    it('пустой токен даёт VALIDATION_ERROR', async () => {
      const res = await post('/auth/verify-email')
        .send({ token: '' })
        .expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('вошедший может запросить письмо заново; предыдущая ссылка перестаёт работать', async () => {
      const registered = await register().expect(201);
      const cookie = (
        registered.headers['set-cookie'] as unknown as string[]
      )[0].split(';')[0];
      const first = FakeMailTransport.tokenOf(
        (await lettersTo('aibek@test.local'))[0],
      );

      await post('/auth/verify-email/send').set('Cookie', cookie).expect(204);

      const mails = await lettersTo('aibek@test.local');
      expect(mails).toHaveLength(2);
      const second = FakeMailTransport.tokenOf(mails[1]);
      expect(second).not.toBe(first);
      const old = await post('/auth/verify-email')
        .send({ token: first })
        .expect(400);
      expect(errorOf(old).code).toBe('TOKEN_INVALID');
      await post('/auth/verify-email').send({ token: second }).expect(204);
    });

    it('если email уже подтверждён, письмо не отправляется', async () => {
      const { cookie } = await loginAs(app, 'STUDENT', {
        email: 'v@test.local',
        emailVerified: true,
      });
      await post('/auth/verify-email/send').set('Cookie', cookie).expect(204);
      expect(await lettersTo('v@test.local')).toHaveLength(0);
    });

    it('гость не может запросить письмо подтверждения', async () => {
      const res = await post('/auth/verify-email/send').expect(401);
      expect(errorOf(res).code).toBe('UNAUTHORIZED');
    });
  });

  describe('забыли пароль', () => {
    it('для известного email уходит письмо на языке пользователя', async () => {
      await createUser(app, {
        email: 'a@test.local',
        password: PASSWORD,
        locale: 'ky',
        name: 'Асан',
      });

      await forgot('a@test.local').expect(204);

      const [mail] = await lettersTo('a@test.local');
      expect(mail.subject).toContain('сыр сөздү');
      expect(mail.text).toContain('Асан');
      expect(FakeMailTransport.linkOf(mail).pathname).toBe(
        '/ky/reset-password',
      );
    });

    it('известный и неизвестный email дают одинаковый ответ, письмо уходит только известному', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });

      const known = await forgot('a@test.local').expect(204);
      const unknown = await forgot('nobody@test.local').expect(204);

      expect(unknown.body).toEqual(known.body);
      expect(unknown.text).toBe(known.text);
      expect(await lettersTo('a@test.local')).toHaveLength(1);
      expect(await lettersTo('nobody@test.local')).toHaveLength(0);
    });

    it('email сравнивается без учёта регистра', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      await forgot('A@Test.LOCAL').expect(204);
      expect(await lettersTo('a@test.local')).toHaveLength(1);
    });

    it('заблокированному пользователю письмо не отправляется, ответ тот же', async () => {
      await createUser(app, {
        email: 'b@test.local',
        password: PASSWORD,
        blocked: true,
      });
      await forgot('b@test.local').expect(204);
      expect(await lettersTo('b@test.local')).toHaveLength(0);
    });

    it('аккаунт без пароля (Google) тоже может задать пароль', async () => {
      await createUser(app, { email: 'g@test.local' });
      await forgot('g@test.local').expect(204);
      expect(await lettersTo('g@test.local')).toHaveLength(1);
    });

    it('неверный формат email даёт VALIDATION_ERROR', async () => {
      const res = await forgot('not-an-email').expect(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('в БД хеш токена, срок — 1 час', async () => {
      const user = await createUser(app, {
        email: 'a@test.local',
        password: PASSWORD,
      });
      await forgot('a@test.local').expect(204);
      const token = FakeMailTransport.tokenOf(
        (await lettersTo('a@test.local'))[0],
      );

      const row = await prisma.userToken.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(row.type).toBe('PASSWORD_RESET');
      expect(row.tokenHash).toBe(sha256(token));
      const ttl = row.expiresAt.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(59 * 60_000);
      expect(ttl).toBeLessThanOrEqual(60 * 60_000);
    });

    it('при повторном запросе работает только последняя ссылка', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      await forgot('a@test.local').expect(204);
      await settle(app);
      await forgot('a@test.local').expect(204);
      const [first, second] = await lettersTo('a@test.local');

      const old = await post('/auth/password/reset')
        .send({
          token: FakeMailTransport.tokenOf(first),
          password: NEW_PASSWORD,
        })
        .expect(400);
      expect(errorOf(old).code).toBe('TOKEN_INVALID');
      await post('/auth/password/reset')
        .send({
          token: FakeMailTransport.tokenOf(second),
          password: NEW_PASSWORD,
        })
        .expect(204);
    });

    it('11-й запрос с одного IP за минуту получает 429', async () => {
      for (let i = 0; i < 10; i++)
        await forgot('nobody@test.local').expect(204);
      const res = await forgot('nobody@test.local').expect(429);
      expect(errorOf(res).code).toBe('RATE_LIMITED');
    });
  });

  describe('сброс пароля', () => {
    const requestReset = async (email: string) => {
      await forgot(email).expect(204);
      const mails = await lettersTo(email);
      return FakeMailTransport.tokenOf(mails[mails.length - 1]);
    };

    it('новый пароль работает, старый нет', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      const token = await requestReset('a@test.local');

      await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);

      await post('/auth/login')
        .send({ email: 'a@test.local', password: NEW_PASSWORD })
        .expect(200);
      const old = await post('/auth/login')
        .send({ email: 'a@test.local', password: PASSWORD })
        .expect(401);
      expect(errorOf(old).code).toBe('INVALID_CREDENTIALS');
    });

    it('после сброса все старые сессии не работают, чужие не затронуты', async () => {
      const first = await loginAs(app, 'STUDENT', {
        email: 'a@test.local',
        password: PASSWORD,
      });
      const other = await loginAs(app, 'STUDENT', {
        email: 'other@test.local',
      });
      // Вторая сессия того же пользователя (другое устройство).
      await prisma.session.create({
        data: {
          userId: first.user.id,
          tokenHash: sha256('device-2'),
          expiresAt: new Date(Date.now() + 1e9),
        },
      });
      const token = await requestReset('a@test.local');

      await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);

      const stale = await get('/auth/me')
        .set('Cookie', first.cookie)
        .expect(401);
      expect(errorOf(stale).code).toBe('UNAUTHORIZED');
      await get('/auth/me').set('Cookie', 'sid=device-2').expect(401);
      expect(
        await prisma.session.count({ where: { userId: first.user.id } }),
      ).toBe(0);
      await get('/auth/me').set('Cookie', other.cookie).expect(200);
    });

    it('токен одноразовый: повторный сброс даёт TOKEN_INVALID и не меняет пароль', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      const token = await requestReset('a@test.local');
      await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);

      const again = await post('/auth/password/reset')
        .send({ token, password: 'AnotherPassw0rd!' })
        .expect(400);

      expect(errorOf(again).code).toBe('TOKEN_INVALID');
      await post('/auth/login')
        .send({ email: 'a@test.local', password: NEW_PASSWORD })
        .expect(200);
    });

    it('истёкший токен даёт TOKEN_INVALID, пароль не меняется', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      const token = await requestReset('a@test.local');
      await prisma.userToken.updateMany({
        where: { tokenHash: sha256(token) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const res = await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(400);

      expect(errorOf(res).code).toBe('TOKEN_INVALID');
      await post('/auth/login')
        .send({ email: 'a@test.local', password: PASSWORD })
        .expect(200);
    });

    it('неизвестный токен даёт TOKEN_INVALID', async () => {
      const res = await post('/auth/password/reset')
        .send({ token: 'unknown', password: NEW_PASSWORD })
        .expect(400);
      expect(errorOf(res).code).toBe('TOKEN_INVALID');
    });

    it('токен подтверждения email не подходит для сброса пароля', async () => {
      await register().expect(201);
      const token = FakeMailTransport.tokenOf(
        (await lettersTo('aibek@test.local'))[0],
      );
      const res = await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(400);
      expect(errorOf(res).code).toBe('TOKEN_INVALID');
    });

    it('слабый пароль даёт VALIDATION_ERROR, а токен остаётся рабочим', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      const token = await requestReset('a@test.local');

      const weak = await post('/auth/password/reset')
        .send({ token, password: 'short' })
        .expect(400);

      expect(errorOf(weak).code).toBe('VALIDATION_ERROR');
      await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);
    });

    it('аккаунт без пароля получает пароль и может войти по нему', async () => {
      await createUser(app, { email: 'g@test.local' });
      const token = await requestReset('g@test.local');
      await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);
      await post('/auth/login')
        .send({ email: 'g@test.local', password: NEW_PASSWORD })
        .expect(200);
    });

    it('новый пароль хранится как argon2id-хеш', async () => {
      const user = await createUser(app, {
        email: 'a@test.local',
        password: PASSWORD,
      });
      const token = await requestReset('a@test.local');
      await post('/auth/password/reset')
        .send({ token, password: NEW_PASSWORD })
        .expect(204);
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(after.passwordHash).toMatch(/^\$argon2id\$/);
      expect(after.passwordHash).not.toBe(user.passwordHash);
    });

    it('две одновременные попытки с одним токеном: успешна ровно одна', async () => {
      await createUser(app, { email: 'a@test.local', password: PASSWORD });
      const token = await requestReset('a@test.local');

      const results = await Promise.all([
        post('/auth/password/reset').send({
          token,
          password: 'FirstPassw0rd!',
        }),
        post('/auth/password/reset').send({
          token,
          password: 'SecondPassw0rd!',
        }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
    });

    it('запросы без Origin отклоняются', async () => {
      const res = await request(server)
        .post('/api/v1/auth/password/forgot')
        .send({ email: 'a@test.local' })
        .expect(403);
      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
    });
  });
});
