import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import {
  encodeFlowCookie,
  GOOGLE_FLOW_COOKIE,
} from '../src/modules/auth/google/google-flow.cookie';
import type { MeResponseDto } from '../src/modules/auth/dto/me-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createUser } from './factories';
import { MockGoogle, type MockGoogleAccount } from './mock-google';
import { createTestApp, loginAs, ORIGIN, resetDb } from './setup';

const CALLBACK = `${ORIGIN}/api/v1/auth/google/callback`;
const PASSWORD = 'Passw0rd!';
const account = (over: Partial<MockGoogleAccount> = {}): MockGoogleAccount => ({
  sub: 'google-sub-1',
  email: 'aibek@gmail.test',
  name: 'Айбек Google',
  ...over,
});

describe('auth: вход через Google (e2e, мок Google)', () => {
  const google = new MockGoogle();
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;

  beforeAll(async () => {
    await google.start();
    app = await createTestApp({ google: google.settings(CALLBACK) });
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    await resetDb(app);
  });
  afterAll(async () => {
    await app.close();
    await google.stop();
  });

  const cookiesOf = (res: request.Response): string[] =>
    (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  const cookieNamed = (res: request.Response, name: string) =>
    cookiesOf(res).find((c) => c.startsWith(`${name}=`));
  const pair = (setCookie: string) => setCookie.split(';')[0];

  /** Step 1: the user presses "Sign in with Google". */
  const start = async (redirect?: string) => {
    const res = await request(server)
      .get('/api/v1/auth/google')
      .query(redirect ? { redirect } : {})
      .expect(302);
    return {
      authUrl: res.headers.location,
      flowCookie: pair(cookieNamed(res, GOOGLE_FLOW_COOKIE)!),
      response: res,
    };
  };

  /** Steps 2 and 3: the user agrees at Google, and the browser returns with code and state. */
  const comeBack = (
    attempt: { authUrl: string; flowCookie: string },
    query: Record<string, string>,
  ) =>
    request(server)
      .get('/api/v1/auth/google/callback')
      .query(query)
      .set('Cookie', attempt.flowCookie);

  /** A complete, honest sign-in. */
  const signInWithGoogle = async (
    acc: MockGoogleAccount,
    redirect?: string,
    options: { idTokenNonce?: string } = {},
  ) => {
    const attempt = await start(redirect);
    const code = google.approve(attempt.authUrl, acc, options);
    const state = new URL(attempt.authUrl).searchParams.get('state')!;
    return comeBack(attempt, { code, state });
  };

  const failedWith = (res: request.Response, code: string) => {
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${ORIGIN}/login?error=${code}`);
    expect(cookieNamed(res, 'sid')).toBeUndefined();
  };

  describe('начало входа', () => {
    it('редиректит на Google с PKCE, state и nonce и ставит куку состояния', async () => {
      const { authUrl, response } = await start('/ky/courses/js');

      const url = new URL(authUrl);
      expect(url.pathname).toBe('/authorize');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        client_id: 'test-client-id',
        redirect_uri: CALLBACK,
        response_type: 'code',
        code_challenge_method: 'S256',
      });
      expect(url.searchParams.get('scope')).toBe('openid email profile');
      expect(url.searchParams.get('state')!.length).toBeGreaterThanOrEqual(20);
      expect(url.searchParams.get('nonce')!.length).toBeGreaterThanOrEqual(20);
      expect(
        url.searchParams.get('code_challenge')!.length,
      ).toBeGreaterThanOrEqual(40);

      const cookie = cookieNamed(response, GOOGLE_FLOW_COOKIE)!;
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth\/google/);
      expect(cookie).toMatch(/Max-Age=600/);
    });

    it('в куке нет секретов в открытом виде для JavaScript: она httpOnly, а state не равен nonce', async () => {
      const { authUrl } = await start();
      const params = new URL(authUrl).searchParams;
      expect(params.get('state')).not.toBe(params.get('nonce'));
    });

    it.each([
      ['абсолютный URL', 'https://evil.example/'],
      ['протокол-относительный URL', '//evil.example'],
      ['обратный слеш', '/\\evil.example'],
      ['схема javascript', 'javascript:alert(1)'],
      ['без ведущего слеша', 'ru/courses'],
    ])(
      'redirect: %s отклоняется (VALIDATION_ERROR), Google не вызывается',
      async (_name, redirect) => {
        const res = await request(server)
          .get('/api/v1/auth/google')
          .query({ redirect })
          .expect(400);
        expect((res.body as { code: string }).code).toBe('VALIDATION_ERROR');
        expect(cookieNamed(res, GOOGLE_FLOW_COOKIE)).toBeUndefined();
      },
    );
  });

  describe('новый пользователь', () => {
    it('создаётся с подтверждённой почтой и без пароля, получает сессию и попадает на нужную страницу', async () => {
      const res = await signInWithGoogle(account(), '/ky/courses/js?tab=1');

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`${ORIGIN}/ky/courses/js?tab=1`);
      const sid = cookieNamed(res, 'sid')!;
      expect(sid).toMatch(/HttpOnly/i);
      expect(sid).toMatch(/SameSite=Lax/i);

      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'aibek@gmail.test' },
        include: { oauthAccounts: true },
      });
      expect(user).toMatchObject({
        name: 'Айбек Google',
        locale: 'ky',
        role: 'STUDENT',
        passwordHash: null,
      });
      expect(user.emailVerifiedAt).not.toBeNull();
      expect(user.oauthAccounts).toMatchObject([
        { provider: 'google', providerUserId: 'google-sub-1' },
      ]);

      const me = await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', pair(sid))
        .expect(200);
      expect(me.body).toMatchObject({
        email: 'aibek@gmail.test',
        emailVerified: true,
        locale: 'ky',
      });
    });

    it('без redirect пользователь попадает на главную, язык по умолчанию ru', async () => {
      const res = await signInWithGoogle(account());
      expect(res.headers.location).toBe(`${ORIGIN}/`);
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'aibek@gmail.test' },
      });
      expect(user.locale).toBe('ru');
    });

    it('без имени в Google берётся часть email до «@»', async () => {
      await signInWithGoogle(
        account({ name: undefined, email: 'noname@gmail.test' }),
      );
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: 'noname@gmail.test' },
      });
      expect(user.name).toBe('noname');
    });

    it('email из Google приводится к нижнему регистру', async () => {
      await signInWithGoogle(account({ email: 'Mixed.Case@Gmail.Test' }));
      expect(
        await prisma.user.count({ where: { email: 'mixed.case@gmail.test' } }),
      ).toBe(1);
    });

    it('кука состояния сбрасывается после возврата', async () => {
      const res = await signInWithGoogle(account());
      expect(cookieNamed(res, GOOGLE_FLOW_COOKIE)).toMatch(/^oauth_google=;/);
    });

    it('в БД хранится хеш сессии, а не токен из куки', async () => {
      const res = await signInWithGoogle(account());
      const token = pair(cookieNamed(res, 'sid')!).slice(4);
      const sessions = await prisma.session.findMany();
      expect(sessions).toHaveLength(1);
      expect(sessions[0].tokenHash).not.toBe(token);
      expect(sessions[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('повторный и существующий пользователь', () => {
    it('повторный вход тем же аккаунтом Google не создаёт дублей', async () => {
      await signInWithGoogle(account());
      const second = await signInWithGoogle(account());

      expect(cookieNamed(second, 'sid')).toBeDefined();
      expect(await prisma.user.count()).toBe(1);
      expect(await prisma.oAuthAccount.count()).toBe(1);
      expect(await prisma.session.count()).toBe(2);
    });

    it('аккаунт с таким email и подтверждённой почтой: Google привязывается, пароль остаётся', async () => {
      const user = await createUser(app, {
        email: 'aibek@gmail.test',
        password: PASSWORD,
        emailVerified: true,
      });

      const res = await signInWithGoogle(account());

      expect(cookieNamed(res, 'sid')).toBeDefined();
      expect(await prisma.user.count()).toBe(1);
      const link = await prisma.oAuthAccount.findFirstOrThrow();
      expect(link.userId).toBe(user.id);
      await request(server)
        .post('/api/v1/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: 'aibek@gmail.test', password: PASSWORD })
        .expect(200);
    });

    it('по sub вход идёт на привязанный аккаунт, даже если email в Google сменился', async () => {
      await signInWithGoogle(account());
      const res = await signInWithGoogle(
        account({ email: 'new-address@gmail.test' }),
      );

      expect(cookieNamed(res, 'sid')).toBeDefined();
      expect(await prisma.user.count()).toBe(1);
      expect(
        await prisma.user.count({ where: { email: 'new-address@gmail.test' } }),
      ).toBe(0);
    });

    it('аккаунт с неподтверждённой почтой: пароль сброшен, почта подтверждена, старые сессии и токены удалены', async () => {
      const squatter = await loginAs(app, 'STUDENT', {
        email: 'aibek@gmail.test',
        password: PASSWORD,
      });
      await prisma.userToken.create({
        data: {
          userId: squatter.user.id,
          type: 'PASSWORD_RESET',
          tokenHash: 'a'.repeat(64),
          expiresAt: new Date(Date.now() + 3600_000),
        },
      });
      const other = await loginAs(app, 'STUDENT', {
        email: 'other@test.local',
      });

      const res = await signInWithGoogle(account());

      expect(cookieNamed(res, 'sid')).toBeDefined();
      const after = await prisma.user.findUniqueOrThrow({
        where: { id: squatter.user.id },
      });
      expect(after.passwordHash).toBeNull();
      expect(after.emailVerifiedAt).not.toBeNull();
      expect(
        await prisma.userToken.count({ where: { userId: squatter.user.id } }),
      ).toBe(0);

      // Тот, кто зарегистрировал чужой email, больше не в аккаунте и не может войти по паролю.
      await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', squatter.cookie)
        .expect(401);
      const login = await request(server)
        .post('/api/v1/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: 'aibek@gmail.test', password: PASSWORD })
        .expect(401);
      expect((login.body as { code: string }).code).toBe('INVALID_CREDENTIALS');
      // Владелец почты вошёл через Google в тот же аккаунт.
      const me = await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', pair(cookieNamed(res, 'sid')!))
        .expect(200);
      expect((me.body as MeResponseDto).id).toBe(squatter.user.id);
      // Чужие сессии не затронуты.
      await request(server)
        .get('/api/v1/auth/me')
        .set('Cookie', other.cookie)
        .expect(200);
    });

    it('две одновременные первые попытки одного аккаунта: пользователь один, обе успешны', async () => {
      const [a, b] = await Promise.all([
        signInWithGoogle(account()),
        signInWithGoogle(account()),
      ]);

      expect(cookieNamed(a, 'sid')).toBeDefined();
      expect(cookieNamed(b, 'sid')).toBeDefined();
      expect(await prisma.user.count()).toBe(1);
      expect(await prisma.oAuthAccount.count()).toBe(1);
    });
  });

  describe('отказы', () => {
    it('подменённый state отклоняется, пользователь не создаётся', async () => {
      const attempt = await start();
      const code = google.approve(attempt.authUrl, account());

      const res = await comeBack(attempt, { code, state: 'forged-state' });

      failedWith(res, 'OAUTH_FAILED');
      expect(await prisma.user.count()).toBe(0);
      expect(await prisma.session.count()).toBe(0);
    });

    it('без куки состояния возврат отклоняется', async () => {
      const attempt = await start();
      const code = google.approve(attempt.authUrl, account());
      const state = new URL(attempt.authUrl).searchParams.get('state')!;

      const res = await request(server)
        .get('/api/v1/auth/google/callback')
        .query({ code, state });

      failedWith(res, 'OAUTH_FAILED');
      expect(await prisma.user.count()).toBe(0);
    });

    it('code и state чужой попытки с моей кукой отклоняются (подмена входа)', async () => {
      const attackers = await start();
      const victims = await start();
      const code = google.approve(
        attackers.authUrl,
        account({ email: 'attacker@gmail.test' }),
      );
      const attackerState = new URL(attackers.authUrl).searchParams.get(
        'state',
      )!;

      const res = await comeBack(victims, { code, state: attackerState });

      failedWith(res, 'OAUTH_FAILED');
      expect(await prisma.user.count()).toBe(0);
    });

    it('испорченная кука состояния равна отсутствию куки', async () => {
      const attempt = await start();
      const code = google.approve(attempt.authUrl, account());
      const state = new URL(attempt.authUrl).searchParams.get('state')!;

      const res = await request(server)
        .get('/api/v1/auth/google/callback')
        .query({ code, state })
        .set('Cookie', `${GOOGLE_FLOW_COOKIE}=not-a-real-cookie`);

      failedWith(res, 'OAUTH_FAILED');
    });

    it('неверный PKCE-verifier в куке отклоняется Google (обмен кода не проходит)', async () => {
      const attempt = await start();
      const code = google.approve(attempt.authUrl, account());
      const state = new URL(attempt.authUrl).searchParams.get('state')!;
      const nonce = new URL(attempt.authUrl).searchParams.get('nonce')!;
      const forged = encodeFlowCookie({
        state,
        nonce,
        codeVerifier: 'x'.repeat(43),
        redirect: '/',
        locale: 'ru',
      });

      const res = await request(server)
        .get('/api/v1/auth/google/callback')
        .query({ code, state })
        .set('Cookie', `${GOOGLE_FLOW_COOKIE}=${forged}`);

      failedWith(res, 'OAUTH_FAILED');
      expect(await prisma.user.count()).toBe(0);
    });

    it('code работает один раз: повтор отклоняется', async () => {
      const attempt = await start();
      const code = google.approve(attempt.authUrl, account());
      const state = new URL(attempt.authUrl).searchParams.get('state')!;

      const first = await comeBack(attempt, { code, state });
      const replay = await comeBack(attempt, { code, state });

      expect(cookieNamed(first, 'sid')).toBeDefined();
      failedWith(replay, 'OAUTH_FAILED');
    });

    it('ID-токен с чужим nonce отклоняется', async () => {
      const res = await signInWithGoogle(account(), undefined, {
        idTokenNonce: 'someone-elses-nonce',
      });
      failedWith(res, 'OAUTH_FAILED');
      expect(await prisma.user.count()).toBe(0);
    });

    it('email, не подтверждённый в Google, отклоняется, аккаунт не создаётся и не привязывается', async () => {
      const existing = await createUser(app, {
        email: 'aibek@gmail.test',
        password: PASSWORD,
        emailVerified: true,
      });

      const res = await signInWithGoogle(account({ email_verified: false }));

      failedWith(res, 'OAUTH_FAILED');
      expect(await prisma.oAuthAccount.count()).toBe(0);
      expect(await prisma.user.count()).toBe(1);
      void existing;
    });

    it('пользователь нажал «Отмена» в Google: возврат на страницу входа без ошибки', async () => {
      const attempt = await start();
      const res = await comeBack(attempt, { error: 'access_denied' });
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`${ORIGIN}/login`);
      expect(cookieNamed(res, 'sid')).toBeUndefined();
    });

    it('заблокированный пользователь по email: USER_BLOCKED, ничего не привязывается', async () => {
      await createUser(app, {
        email: 'aibek@gmail.test',
        password: PASSWORD,
        blocked: true,
        emailVerified: true,
      });

      const res = await signInWithGoogle(account());

      failedWith(res, 'USER_BLOCKED');
      expect(await prisma.oAuthAccount.count()).toBe(0);
      expect(await prisma.session.count()).toBe(0);
    });

    it('заблокированный пользователь с уже привязанным Google: USER_BLOCKED', async () => {
      await signInWithGoogle(account());
      await prisma.user.updateMany({ data: { blockedAt: new Date() } });
      await prisma.session.deleteMany();

      const res = await signInWithGoogle(account());

      failedWith(res, 'USER_BLOCKED');
      expect(await prisma.session.count()).toBe(0);
    });

    it('подделанный redirect в куке не уводит с сайта: пользователь попадает на главную', async () => {
      const attempt = await start();
      const code = google.approve(attempt.authUrl, account());
      const params = new URL(attempt.authUrl).searchParams;
      // Настоящий verifier неизвестен, поэтому берём куку из старта и меняем только redirect.
      const real = JSON.parse(
        Buffer.from(attempt.flowCookie.split('=')[1], 'base64url').toString(
          'utf8',
        ),
      ) as Record<string, string>;
      const forged = encodeFlowCookie({
        state: real.state,
        nonce: real.nonce,
        codeVerifier: real.codeVerifier,
        redirect: 'https://evil.example/phish',
        locale: 'ru',
      });

      const res = await request(server)
        .get('/api/v1/auth/google/callback')
        .query({ code, state: params.get('state')! })
        .set('Cookie', `${GOOGLE_FLOW_COOKIE}=${forged}`);

      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(`${ORIGIN}/`);
    });
  });

  describe('Google недоступен', () => {
    it('начало входа ведёт на страницу входа с ошибкой, а не отдаёт 500', async () => {
      // Порт, на котором никто не слушает: discovery не получится.
      const dead = await createTestApp({
        google: {
          ...google.settings(CALLBACK),
          issuer: new URL('http://127.0.0.1:9'),
        },
      });
      try {
        const res = await request(dead.getHttpServer() as Server).get(
          '/api/v1/auth/google',
        );
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe(`${ORIGIN}/login?error=OAUTH_FAILED`);
        expect(cookieNamed(res, GOOGLE_FLOW_COOKIE)).toBeUndefined();
      } finally {
        await dead.close();
      }
    });
  });

  describe('Google не настроен', () => {
    let off: INestApplication;

    beforeAll(async () => {
      off = await createTestApp();
    });
    afterAll(async () => {
      await off.close();
    });

    it('начало входа и возврат отвечают 404 NOT_FOUND', async () => {
      const start = await request(off.getHttpServer() as Server)
        .get('/api/v1/auth/google')
        .expect(404);
      expect((start.body as { code: string }).code).toBe('NOT_FOUND');
      const callback = await request(off.getHttpServer() as Server)
        .get('/api/v1/auth/google/callback')
        .query({ code: 'x', state: 'y' })
        .expect(404);
      expect((callback.body as { code: string }).code).toBe('NOT_FOUND');
    });
  });
});
