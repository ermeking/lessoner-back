import 'dotenv/config';
import { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageService } from '@nestjs/throttler';
import { AppModule } from '../src/app.module';
import { BackgroundService } from '../src/common/background.service';
import { configureApp } from '../src/configure-app';
import type { Role } from '../src/generated/prisma/client.js';
import { SESSION_COOKIE } from '../src/modules/auth/session.rules';
import { SessionService } from '../src/modules/auth/session.service';
import {
  GOOGLE_OAUTH_SETTINGS,
  type GoogleOAuthSettings,
} from '../src/modules/auth/google/google-oauth.client';
import { MAIL_TRANSPORT } from '../src/modules/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createUser, type UserFixtureOptions } from './factories';
import { FakeMailTransport } from './fake-mail-transport';

/** Mutating requests must carry the site's own Origin; tests never skip that check. */
export const ORIGIN = new URL(process.env.APP_URL!).origin;

export async function createTestApp(
  options: {
    controllers?: Type<unknown>[];
    /** Settings of a mock Google; by default sign-in with Google is off, whatever .env says. */
    google?: GoogleOAuthSettings;
  } = {},
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: options.controllers ?? [],
  })
    // Letters never leave the process in tests.
    .overrideProvider(MAIL_TRANSPORT)
    .useValue(new FakeMailTransport())
    // Nor does the real Google ever get called.
    .overrideProvider(GOOGLE_OAUTH_SETTINGS)
    .useValue(options.google ?? null)
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

/**
 * The throttler counts hits in two maps: `storage` and the private sliding-window
 * `hitExpirations`. Both must be emptied, or counters survive between tests.
 */
function resetRateLimits(app: INestApplication): void {
  const throttler = app.get<ThrottlerStorageService>(ThrottlerStorage);
  throttler.storage.clear();
  (
    throttler as unknown as { hitExpirations: Map<string, unknown> }
  ).hitExpirations.clear();
}

/** Letters sent so far (the fake transport that replaces SMTP in tests). */
export function mailbox(app: INestApplication): FakeMailTransport {
  return app.get<FakeMailTransport>(MAIL_TRANSPORT);
}

/** Waits for work done after the response (letters), so assertions do not race with it. */
export function settle(app: INestApplication): Promise<void> {
  return app.get(BackgroundService).idle();
}

/** Empties every table except Prisma's migration history, and the rate-limit counters. */
export async function resetDb(app: INestApplication): Promise<void> {
  await settle(app);
  resetRateLimits(app);
  mailbox(app).clear();

  const prisma = app.get(PrismaService);
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  // Table names come from the system catalog, never from user input.
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

/**
 * A user with a live session, without going through /auth/login: tests of other
 * endpoints must not spend the login rate limit or wait for argon2 twice.
 * `cookie` goes straight into supertest's `.set('Cookie', cookie)`.
 */
export async function loginAs(
  app: INestApplication,
  role: Role = 'STUDENT',
  options: UserFixtureOptions = {},
) {
  const user = await createUser(app, { ...options, role });
  const { token } = await app.get(SessionService).create(user.id);
  return { user, token, cookie: `${SESSION_COOKIE}=${token}` };
}
