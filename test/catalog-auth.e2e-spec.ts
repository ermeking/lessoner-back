import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import type {
  CourseDetailDto,
  LessonDetailDto,
} from '../src/modules/catalog/dto/catalog-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons } from './factories';
import { createTestApp, loginAs, resetDb } from './setup';

// Каталог для вошедшего пользователя: состояния уроков по DOMAIN-SHARED.md, разд. 5.2 и 5.4.
describe('catalog (e2e, вошедший пользователь)', () => {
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

  const get = (path: string, cookie?: string) => {
    const req = request(server).get(`/api/v1/catalog${path}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const complete = (userId: string, lessonId: string) =>
    prisma.lessonProgress.create({
      data: {
        userId,
        lessonId,
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });

  const states = (res: { body: unknown }) =>
    (res.body as CourseDetailDto).modules
      .flatMap((m) => m.lessons)
      .map((l) => l.state);

  it('в бесплатном курсе без прогресса первый урок доступен, остальные закрыты по порядку', async () => {
    const { cookie } = await loginAs(app);
    const { course } = await createCourseWithLessons(app, { lessons: 3 });

    const res = await get(`/courses/${course.slug}`, cookie).expect(200);

    expect(states(res)).toEqual(['AVAILABLE', 'LOCKED', 'LOCKED']);
    expect((res.body as CourseDetailDto).hasAccess).toBe(true);
  });

  it('завершённый урок открывает следующий', async () => {
    const { user, cookie } = await loginAs(app);
    const { course, lessons } = await createCourseWithLessons(app, {
      lessons: 3,
    });
    await complete(user.id, lessons[0].id);

    const res = await get(`/courses/${course.slug}`, cookie).expect(200);

    expect(states(res)).toEqual(['COMPLETED', 'AVAILABLE', 'LOCKED']);
  });

  it('прогресс другого ученика не влияет на состояния', async () => {
    const other = await loginAs(app, 'STUDENT', { email: 'other@test.local' });
    const me = await loginAs(app);
    const { course, lessons } = await createCourseWithLessons(app, {
      lessons: 2,
    });
    await complete(other.user.id, lessons[0].id);

    const res = await get(`/courses/${course.slug}`, me.cookie).expect(200);

    expect(states(res)).toEqual(['AVAILABLE', 'LOCKED']);
  });

  it('урок IN_PROGRESS не считается завершённым', async () => {
    const { user, cookie } = await loginAs(app);
    const { course, lessons } = await createCourseWithLessons(app, {
      lessons: 2,
    });
    await prisma.lessonProgress.create({
      data: { userId: user.id, lessonId: lessons[0].id, status: 'IN_PROGRESS' },
    });

    const res = await get(`/courses/${course.slug}`, cookie).expect(200);

    expect(states(res)).toEqual(['AVAILABLE', 'LOCKED']);
  });

  it('платный курс без доступа: превью-первый урок доступен, остальные NO_ACCESS', async () => {
    const { cookie } = await loginAs(app);
    const { course } = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 3,
      previewLessons: [0],
    });

    const res = await get(`/courses/${course.slug}`, cookie).expect(200);

    expect(states(res)).toEqual(['AVAILABLE', 'NO_ACCESS', 'NO_ACCESS']);
    expect((res.body as CourseDetailDto).hasAccess).toBe(false);
  });

  it('платный курс с выданным доступом ведёт себя как бесплатный', async () => {
    const { user, cookie } = await loginAs(app);
    const { course } = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 3,
    });
    await prisma.accessGrant.create({
      data: { userId: user.id, courseId: course.id, source: 'MANUAL' },
    });

    const res = await get(`/courses/${course.slug}`, cookie).expect(200);

    expect(states(res)).toEqual(['AVAILABLE', 'LOCKED', 'LOCKED']);
    expect((res.body as CourseDetailDto).hasAccess).toBe(true);
  });

  it('доступ к чужому курсу не открывает платный курс', async () => {
    const { user, cookie } = await loginAs(app);
    const owned = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 1,
    });
    const other = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 2,
    });
    await prisma.accessGrant.create({
      data: { userId: user.id, courseId: owned.course.id, source: 'MANUAL' },
    });

    const res = await get(`/courses/${other.course.slug}`, cookie).expect(200);

    expect((res.body as CourseDetailDto).hasAccess).toBe(false);
    expect(states(res)).toEqual(['NO_ACCESS', 'NO_ACCESS']);
  });

  it('урок отдаёт состояние для вошедшего, у гостя оно null', async () => {
    const { user, cookie } = await loginAs(app);
    const { course, lessons } = await createCourseWithLessons(app, {
      lessons: 2,
    });
    await complete(user.id, lessons[0].id);

    const first = await get(`/courses/${course.slug}/lessons/lesson-1`, cookie);
    const second = await get(
      `/courses/${course.slug}/lessons/lesson-2`,
      cookie,
    );
    const guest = await get(`/courses/${course.slug}/lessons/lesson-2`);

    expect((first.body as LessonDetailDto).state).toBe('COMPLETED');
    expect((second.body as LessonDetailDto).state).toBe('AVAILABLE');
    expect((guest.body as LessonDetailDto).state).toBeNull();
  });

  it('вошедший без доступа читает превью, но не читает обычный урок платного курса', async () => {
    const { cookie } = await loginAs(app);
    const { course } = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 2,
      previewLessons: [0],
    });

    await get(`/courses/${course.slug}/lessons/lesson-1`, cookie).expect(200);
    const closed = await get(
      `/courses/${course.slug}/lessons/lesson-2`,
      cookie,
    ).expect(403);

    expect((closed.body as { code: string }).code).toBe('COURSE_NOT_PURCHASED');
  });

  it('вошедший с доступом читает обычный урок платного курса', async () => {
    const { user, cookie } = await loginAs(app);
    const { course } = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 2,
    });
    await prisma.accessGrant.create({
      data: { userId: user.id, courseId: course.id, source: 'PURCHASE' },
    });

    const res = await get(
      `/courses/${course.slug}/lessons/lesson-2`,
      cookie,
    ).expect(200);

    expect((res.body as LessonDetailDto).state).toBe('LOCKED');
  });

  it('эталонное решение не попадает в ответ и для вошедшего', async () => {
    const { cookie } = await loginAs(app, 'ADMIN');
    const { course } = await createCourseWithLessons(app, { lessons: 1 });

    const res = await get(
      `/courses/${course.slug}/lessons/lesson-1`,
      cookie,
    ).expect(200);

    expect(JSON.stringify(res.body)).not.toContain('SECRET_SOLUTION_MARKER');
  });
});
