import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import type { ErrorResponseDto } from '../src/common/dto/error-response.dto';
import type {
  CourseDetailDto,
  LessonDetailDto,
  SitemapDto,
  TrackDetailDto,
} from '../src/modules/catalog/dto/catalog-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons, createTrack } from './factories';
import { createTestApp, resetDb } from './setup';

describe('catalog (e2e, гость)', () => {
  let app: INestApplication;
  let server: Server;

  beforeAll(async () => {
    app = await createTestApp();
    server = app.getHttpServer() as Server;
  });
  beforeEach(async () => {
    await resetDb(app);
  });
  afterAll(async () => {
    await app.close();
  });

  const get = (path: string) => request(server).get(`/api/v1/catalog${path}`);
  const body = <T>(res: { body: unknown }) => res.body as T;
  const error = (res: { body: unknown }) => body<ErrorResponseDto>(res);

  it('гость читает урок бесплатного курса', async () => {
    const { course } = await createCourseWithLessons(app, { lessons: 2 });

    const res = await get(`/courses/${course.slug}/lessons/lesson-2`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      slug: 'lesson-2',
      title: 'Урок 2',
      body: 'Текст урока 2',
      isFallback: false,
      state: null,
      prev: { slug: 'lesson-1', title: 'Урок 1' },
      next: null,
    });
    const lesson = body<LessonDetailDto>(res);
    expect(lesson.exercises).toHaveLength(1);
    expect(lesson.exercises[0]).toMatchObject({
      starterCode: 'function f() {}',
      hints: ['1', '2', '3'],
    });
  });

  it('гость не читает обычный урок платного курса, но читает превью', async () => {
    const { course } = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 2,
      previewLessons: [0],
    });

    const preview = await get(`/courses/${course.slug}/lessons/lesson-1`);
    expect(preview.status).toBe(200);

    const paid = await get(`/courses/${course.slug}/lessons/lesson-2`);
    expect(paid.status).toBe(403);
    expect(error(paid).code).toBe('COURSE_NOT_PURCHASED');
  });

  it('урок на en без английского перевода отдаётся по-русски с isFallback', async () => {
    const { course } = await createCourseWithLessons(app, { lessons: 2 });

    const res = await get(`/courses/${course.slug}/lessons/lesson-2?locale=en`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'Урок 2', isFallback: true });
  });

  it('опубликованный английский перевод отдаётся без отката', async () => {
    const { course } = await createCourseWithLessons(app, {
      firstLessonExtra: [{ locale: 'en', status: 'PUBLISHED' }],
    });

    const res = await get(`/courses/${course.slug}/lessons/lesson-1?locale=en`);

    expect(res.body).toMatchObject({
      title: 'Lesson 1 (en)',
      isFallback: false,
    });
  });

  it('неопубликованный перевод не показывается', async () => {
    const { course } = await createCourseWithLessons(app, {
      firstLessonExtra: [{ locale: 'en', status: 'REVIEW' }],
    });

    const res = await get(`/courses/${course.slug}/lessons/lesson-1?locale=en`);

    expect(res.body).toMatchObject({ title: 'Урок 1', isFallback: true });
  });

  it('эталонное решение не попадает ни в один публичный ответ', async () => {
    const { course } = await createCourseWithLessons(app, { lessons: 2 });
    await createTrack(app, [course.id]);

    const responses = await Promise.all([
      get('/tracks'),
      get(`/courses/${course.slug}`),
      get(`/courses/${course.slug}/lessons/lesson-1`),
      get(`/courses/${course.slug}/lessons/lesson-2`),
      get('/sitemap'),
    ]);
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('SECRET_SOLUTION_MARKER');
      expect(JSON.stringify(res.body)).not.toContain('"solution"');
    }
  });

  it('курс отдаёт программу по модулям и hasAccess для гостя', async () => {
    const free = await createCourseWithLessons(app, { lessons: 2 });
    const paid = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 1,
    });

    const freeRes = await get(`/courses/${free.course.slug}`);
    expect(freeRes.status).toBe(200);
    expect(freeRes.body).toMatchObject({
      hasAccess: true,
      lessonsCount: 2,
      access: 'FREE',
      price: 0,
    });
    const freeCourse = body<CourseDetailDto>(freeRes);
    expect(freeCourse.modules[0].lessons.map((l) => l.slug)).toEqual([
      'lesson-1',
      'lesson-2',
    ]);
    expect(freeCourse.modules[0].lessons[0].state).toBeNull();

    const paidRes = await get(`/courses/${paid.course.slug}`);
    expect(paidRes.body).toMatchObject({
      hasAccess: false,
      access: 'PAID',
      price: 100,
    });
  });

  it('направление отдаёт только опубликованные курсы по порядку', async () => {
    const first = await createCourseWithLessons(app);
    const hidden = await createCourseWithLessons(app, { isPublished: false });
    const second = await createCourseWithLessons(app);
    const track = await createTrack(app, [
      first.course.id,
      hidden.course.id,
      second.course.id,
    ]);

    const res = await get(`/tracks/${track.slug}`);

    expect(res.status).toBe(200);
    const detail = body<TrackDetailDto>(res);
    expect(detail.courses.map((c) => c.slug)).toEqual([
      first.course.slug,
      second.course.slug,
    ]);
    expect(detail.courses[0].lessonsCount).toBe(2);
  });

  it('неопубликованные направление и курс отдают 404', async () => {
    const { course } = await createCourseWithLessons(app, {
      isPublished: false,
    });
    const track = await createTrack(app, [], { isPublished: false });

    for (const path of [
      `/tracks/${track.slug}`,
      `/courses/${course.slug}`,
      `/courses/${course.slug}/lessons/lesson-1`,
    ]) {
      const res = await get(path);
      expect(res.status).toBe(404);
      expect(error(res).code).toBe('NOT_FOUND');
    }
    expect((await get('/tracks')).body).toEqual([]);
  });

  it('урок без опубликованного перевода скрыт и не ломает порядок соседей', async () => {
    const { course, lessons } = await createCourseWithLessons(app, {
      lessons: 3,
    });
    const prisma = app.get(PrismaService);
    await prisma.lessonTranslation.updateMany({
      where: { lessonId: lessons[1].id },
      data: { status: 'DRAFT' },
    });

    expect((await get(`/courses/${course.slug}/lessons/lesson-2`)).status).toBe(
      404,
    );
    const third = await get(`/courses/${course.slug}/lessons/lesson-3`);
    expect(body<LessonDetailDto>(third).prev).toEqual({
      slug: 'lesson-1',
      title: 'Урок 1',
    });
    expect(
      body<CourseDetailDto>(await get(`/courses/${course.slug}`)).lessonsCount,
    ).toBe(2);
  });

  it('неверный язык отдаёт VALIDATION_ERROR', async () => {
    const res = await get('/tracks?locale=de');

    expect(res.status).toBe(400);
    expect(error(res).code).toBe('VALIDATION_ERROR');
  });

  it('sitemap содержит только то, что гость может прочитать', async () => {
    const free = await createCourseWithLessons(app, { lessons: 2 });
    const paid = await createCourseWithLessons(app, {
      access: 'PAID',
      lessons: 2,
      previewLessons: [0],
    });
    const track = await createTrack(app, [free.course.id, paid.course.id]);

    const res = await get('/sitemap');

    expect(res.status).toBe(200);
    const sitemap = body<SitemapDto>(res);
    expect(sitemap.tracks).toEqual([track.slug]);
    expect(sitemap.courses).toEqual(
      expect.arrayContaining([
        { slug: free.course.slug, lessons: ['lesson-1', 'lesson-2'] },
        { slug: paid.course.slug, lessons: ['lesson-1'] },
      ]),
    );
  });
});
