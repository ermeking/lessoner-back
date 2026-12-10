import { INestApplication } from '@nestjs/common';
import type { Server } from 'http';
import request from 'supertest';
import type {
  AdminCourseResponseDto,
  AdminExerciseResponseDto,
  AdminLessonResponseDto,
  AdminModuleResponseDto,
  AdminTrackResponseDto,
  AdminTranslationResponseDto,
  AdminTreeResponseDto,
} from '../src/modules/admin-content/dto/admin-content-response.dto';
import type {
  CourseDetailDto,
  LessonDetailDto,
  TrackSummaryDto,
} from '../src/modules/catalog/dto/catalog-response.dto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createCourseWithLessons, createUser } from './factories';
import { createTestApp, loginAs, ORIGIN, resetDb } from './setup';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Entity = 'tracks' | 'courses' | 'modules' | 'lessons' | 'exercises';

const SOME_ID = '00000000-0000-4000-8000-000000000000';
const errorOf = (res: { body: unknown }) =>
  res.body as { code: string; details?: { field: string; rule: string }[] };

// What a translation of each entity consists of.
const TRANSLATION_BODY: Record<Entity, Record<string, unknown>> = {
  tracks: { title: 'Frontend', description: 'О направлении' },
  courses: {
    title: 'Основы JS',
    shortDescription: 'Кратко',
    description: 'О курсе',
  },
  modules: { title: 'Первые шаги' },
  lessons: { title: 'Что такое JS', body: '# Текст урока' },
  exercises: {
    title: 'Привет, мир',
    statement: 'Условие',
    hints: ['Намёк', 'Подход', 'Почти решение'],
  },
};

describe('admin-content: контент и переводы (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaService;
  let editor: string; // cookie of a REVIEWER

  beforeAll(async () => {
    app = await createTestApp();
    server = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
  });
  beforeEach(async () => {
    await resetDb(app);
    editor = (await loginAs(app, 'REVIEWER')).cookie;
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
  const created = async <T>(path: string, body: object): Promise<T> =>
    (await call('post', path, editor, body).expect(201)).body as T;

  const mkTrack = (slug = 'frontend') =>
    created<AdminTrackResponseDto>('/admin/tracks', { slug });
  const mkCourse = (slug = 'js-basics', extra: object = {}) =>
    created<AdminCourseResponseDto>('/admin/courses', {
      slug,
      level: 'JUNIOR',
      ...extra,
    });
  const mkModule = (courseId: string, slug = 'first-steps') =>
    created<AdminModuleResponseDto>('/admin/modules', { courseId, slug });
  const mkLesson = (
    moduleId: string,
    slug = 'what-is-js',
    extra: object = {},
  ) =>
    created<AdminLessonResponseDto>('/admin/lessons', {
      moduleId,
      slug,
      ...extra,
    });
  const mkExercise = (lessonId: string, slug = 'hello', extra: object = {}) =>
    created<AdminExerciseResponseDto>('/admin/exercises', {
      lessonId,
      slug,
      starterCode: '// code',
      solution: 'SECRET_SOLUTION',
      tests: "test({ ru: 'тест' }, () => {});",
      ...extra,
    });

  /** A whole chain course → module → lesson → exercise made through the API. */
  const mkChain = async (suffix = '') => {
    const course = await mkCourse(`js-basics${suffix}`);
    const module = await mkModule(course.id, `first-steps${suffix}`);
    const lesson = await mkLesson(module.id, `what-is-js${suffix}`);
    const exercise = await mkExercise(lesson.id, `hello${suffix}`);
    return { course, module, lesson, exercise };
  };

  const mkEntity = async (entity: Entity): Promise<string> => {
    switch (entity) {
      case 'tracks':
        return (await mkTrack()).id;
      case 'courses':
        return (await mkCourse()).id;
      case 'modules':
        return (await mkModule((await mkCourse()).id)).id;
      case 'lessons': {
        const module = await mkModule((await mkCourse()).id);
        return (await mkLesson(module.id)).id;
      }
      case 'exercises': {
        const module = await mkModule((await mkCourse()).id);
        return (await mkExercise((await mkLesson(module.id)).id)).id;
      }
    }
  };

  const putTranslation = (
    entity: Entity,
    id: string,
    locale: string,
    body: object,
  ) =>
    call('put', `/admin/${entity}/${id}/translations/${locale}`, editor, body);
  const setStatus = (
    entity: Entity,
    id: string,
    locale: string,
    status: string,
  ) =>
    call(
      'patch',
      `/admin/${entity}/${id}/translations/${locale}/status`,
      editor,
      {
        status,
      },
    );
  const getTranslation = (entity: Entity, id: string, locale: string) =>
    call('get', `/admin/${entity}/${id}/translations/${locale}`, editor);

  // ───────────────────────── Доступ ─────────────────────────

  describe('доступ по ролям', () => {
    const endpoints: [Method, string][] = [
      ['get', '/admin/content/tree'],
      ['get', '/admin/tracks'],
      ['post', '/admin/tracks'],
      ['get', `/admin/tracks/${SOME_ID}`],
      ['patch', `/admin/tracks/${SOME_ID}`],
      ['delete', `/admin/tracks/${SOME_ID}`],
      ['put', `/admin/tracks/${SOME_ID}/courses`],
      ['get', '/admin/courses'],
      ['post', '/admin/courses'],
      ['get', '/admin/modules'],
      ['post', '/admin/modules'],
      ['get', '/admin/lessons'],
      ['post', '/admin/lessons'],
      ['get', '/admin/exercises'],
      ['post', '/admin/exercises'],
      ['delete', `/admin/exercises/${SOME_ID}`],
      ['put', `/admin/courses/${SOME_ID}/order`],
      ['get', `/admin/lessons/${SOME_ID}/translations/ru`],
      ['put', `/admin/lessons/${SOME_ID}/translations/ru`],
      ['patch', `/admin/lessons/${SOME_ID}/translations/ru/status`],
    ];

    it.each(endpoints)(
      'гость: %s %s → 401 UNAUTHORIZED',
      async (method, path) => {
        const res = await call(method, path, undefined, {});
        expect(res.status).toBe(401);
        expect(errorOf(res).code).toBe('UNAUTHORIZED');
      },
    );

    it.each(endpoints)(
      'ученик: %s %s → 403 FORBIDDEN',
      async (method, path) => {
        const { cookie } = await loginAs(app, 'STUDENT');
        const res = await call(method, path, cookie, {});
        expect(res.status).toBe(403);
        expect(errorOf(res).code).toBe('FORBIDDEN');
      },
    );

    it('ученик не может создать направление, и оно не появляется', async () => {
      const { cookie } = await loginAs(app, 'STUDENT');
      await call('post', '/admin/tracks', cookie, { slug: 'hack' }).expect(403);
      expect(await prisma.track.count()).toBe(0);
    });

    it.each(['REVIEWER', 'ADMIN'] as const)(
      '%s правит контент',
      async (role) => {
        const { cookie } = await loginAs(app, role);

        const res = await call('post', '/admin/tracks', cookie, {
          slug: 'frontend',
        });
        expect(res.status).toBe(201);
        const track = res.body as AdminTrackResponseDto;

        await call('patch', `/admin/tracks/${track.id}`, cookie, {
          isPublished: true,
        }).expect(200);
        await call('get', '/admin/content/tree', cookie).expect(200);
        await call('delete', `/admin/tracks/${track.id}`, cookie).expect(204);
      },
    );

    it('изменяющий запрос с чужого Origin отклоняется', async () => {
      const res = await request(server)
        .post('/api/v1/admin/tracks')
        .set('Origin', 'https://evil.example')
        .set('Cookie', editor)
        .send({ slug: 'frontend' });
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('ORIGIN_FORBIDDEN');
      expect(await prisma.track.count()).toBe(0);
    });

    it('заблокированный редактор получает USER_BLOCKED', async () => {
      const { cookie } = await loginAs(app, 'REVIEWER', { blocked: true });
      const res = await call('get', '/admin/tracks', cookie);
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('USER_BLOCKED');
    });
  });

  // ───────────────────────── Направления ─────────────────────────

  describe('направления', () => {
    it('создаётся неопубликованным, без курсов; позиции идут по порядку', async () => {
      const first = await mkTrack('frontend');
      const second = await mkTrack('backend');

      expect(first).toMatchObject({
        slug: 'frontend',
        icon: null,
        position: 1,
        isPublished: false,
        courseIds: [],
      });
      expect(second.position).toBe(2);
      expect(new Date(first.createdAt).toISOString()).toBe(first.createdAt);
    });

    it('позицию можно задать явно', async () => {
      const track = await created<AdminTrackResponseDto>('/admin/tracks', {
        slug: 'frontend',
        position: 7,
        icon: 'code',
      });
      expect(track).toMatchObject({ position: 7, icon: 'code' });
    });

    it('список содержит и неопубликованные', async () => {
      await mkTrack('a');
      const res = await call('get', '/admin/tracks', editor).expect(200);
      expect((res.body as AdminTrackResponseDto[]).map((t) => t.slug)).toEqual([
        'a',
      ]);
    });

    it.each([
      ['заглавные буквы', 'Frontend'],
      ['пробел', 'front end'],
      ['кириллица', 'фронтенд'],
      ['дефис в начале', '-frontend'],
      ['два дефиса подряд', 'front--end'],
      ['слишком длинный', 'a'.repeat(81)],
      ['пустой', ''],
    ])('неверный slug (%s) → VALIDATION_ERROR', async (_name, slug) => {
      const res = await call('post', '/admin/tracks', editor, { slug });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      expect(errorOf(res).details?.[0].field).toBe('slug');
    });

    it('занятый slug → VALIDATION_ERROR с правилом unique', async () => {
      await mkTrack('frontend');
      const res = await call('post', '/admin/tracks', editor, {
        slug: 'frontend',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ field: 'slug', rule: 'unique' }],
      });
    });

    it('PATCH меняет присланные поля, остальные не трогает; null очищает иконку', async () => {
      const track = await created<AdminTrackResponseDto>('/admin/tracks', {
        slug: 'frontend',
        icon: 'code',
      });

      const published = await call(
        'patch',
        `/admin/tracks/${track.id}`,
        editor,
        {
          isPublished: true,
        },
      ).expect(200);
      expect(published.body).toMatchObject({
        slug: 'frontend',
        icon: 'code',
        isPublished: true,
      });

      const cleared = await call('patch', `/admin/tracks/${track.id}`, editor, {
        icon: null,
      }).expect(200);
      expect((cleared.body as AdminTrackResponseDto).icon).toBeNull();
    });

    it.each([
      ['slug', { slug: null }],
      ['isPublished', { isPublished: null }],
      ['position', { position: null }],
    ])('null в %s → VALIDATION_ERROR, а не 500', async (field, body) => {
      const track = await mkTrack();
      const res = await call(
        'patch',
        `/admin/tracks/${track.id}`,
        editor,
        body,
      );
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      expect(errorOf(res).details?.map((d) => d.field)).toContain(field);
    });

    it('лишнее поле в теле отклоняется', async () => {
      const track = await mkTrack();
      const res = await call('patch', `/admin/tracks/${track.id}`, editor, {
        id: SOME_ID,
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('чужой slug при PATCH → unique', async () => {
      await mkTrack('backend');
      const track = await mkTrack('frontend');
      const res = await call('patch', `/admin/tracks/${track.id}`, editor, {
        slug: 'backend',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([{ field: 'slug', rule: 'unique' }]);
    });

    it('неизвестный id → 404, не uuid → 400', async () => {
      const missing = await call('get', `/admin/tracks/${SOME_ID}`, editor);
      expect(missing.status).toBe(404);
      expect(errorOf(missing).code).toBe('NOT_FOUND');

      expect(
        (await call('patch', `/admin/tracks/${SOME_ID}`, editor, { icon: 'x' }))
          .status,
      ).toBe(404);
      expect(
        (await call('delete', `/admin/tracks/${SOME_ID}`, editor)).status,
      ).toBe(404);

      const bad = await call('get', '/admin/tracks/not-a-uuid', editor);
      expect(bad.status).toBe(400);
      expect(errorOf(bad).code).toBe('VALIDATION_ERROR');
    });

    it('удаление направления оставляет его курсы', async () => {
      const course = await mkCourse();
      const track = await mkTrack();
      await call('put', `/admin/tracks/${track.id}/courses`, editor, {
        courseIds: [course.id],
      }).expect(200);

      await call('delete', `/admin/tracks/${track.id}`, editor).expect(204);

      expect(await prisma.track.count()).toBe(0);
      expect(await prisma.trackCourse.count()).toBe(0);
      expect(await prisma.course.count()).toBe(1);
    });

    describe('состав и порядок курсов', () => {
      it('задаёт состав и порядок, повторный вызов заменяет', async () => {
        const [a, b, c] = [
          await mkCourse('a'),
          await mkCourse('b'),
          await mkCourse('c'),
        ];
        const track = await mkTrack();

        const first = await call(
          'put',
          `/admin/tracks/${track.id}/courses`,
          editor,
          {
            courseIds: [c.id, a.id],
          },
        ).expect(200);
        expect((first.body as AdminTrackResponseDto).courseIds).toEqual([
          c.id,
          a.id,
        ]);

        const second = await call(
          'put',
          `/admin/tracks/${track.id}/courses`,
          editor,
          { courseIds: [a.id, b.id, c.id] },
        ).expect(200);
        expect((second.body as AdminTrackResponseDto).courseIds).toEqual([
          a.id,
          b.id,
          c.id,
        ]);

        const third = await call(
          'put',
          `/admin/tracks/${track.id}/courses`,
          editor,
          {
            courseIds: [],
          },
        ).expect(200);
        expect((third.body as AdminTrackResponseDto).courseIds).toEqual([]);
      });

      it('один курс может входить в несколько направлений', async () => {
        const course = await mkCourse();
        const t1 = await mkTrack('t1');
        const t2 = await mkTrack('t2');
        for (const track of [t1, t2]) {
          await call('put', `/admin/tracks/${track.id}/courses`, editor, {
            courseIds: [course.id],
          }).expect(200);
        }
        expect(await prisma.trackCourse.count()).toBe(2);
      });

      it('неизвестный курс → VALIDATION_ERROR, состав не меняется', async () => {
        const course = await mkCourse();
        const track = await mkTrack();
        await call('put', `/admin/tracks/${track.id}/courses`, editor, {
          courseIds: [course.id],
        }).expect(200);

        const res = await call(
          'put',
          `/admin/tracks/${track.id}/courses`,
          editor,
          {
            courseIds: [SOME_ID],
          },
        );
        expect(res.status).toBe(400);
        expect(errorOf(res).details).toEqual([
          { field: 'courseIds', rule: 'notFound' },
        ]);
        expect(
          (await getTrackIds(track.id)).map((link) => link.courseId),
        ).toEqual([course.id]);
      });

      it('повтор курса → VALIDATION_ERROR', async () => {
        const course = await mkCourse();
        const track = await mkTrack();
        const res = await call(
          'put',
          `/admin/tracks/${track.id}/courses`,
          editor,
          {
            courseIds: [course.id, course.id],
          },
        );
        expect(res.status).toBe(400);
        expect(errorOf(res).details).toEqual([
          { field: 'courseIds', rule: 'duplicate' },
        ]);
      });

      it('неизвестное направление → 404', async () => {
        const res = await call(
          'put',
          `/admin/tracks/${SOME_ID}/courses`,
          editor,
          {
            courseIds: [],
          },
        );
        expect(res.status).toBe(404);
      });

      const getTrackIds = (trackId: string) =>
        prisma.trackCourse.findMany({ where: { trackId } });
    });
  });

  // ───────────────────────── Курсы ─────────────────────────

  describe('курсы и цена', () => {
    it('по умолчанию бесплатный с ценой 0, не опубликован', async () => {
      const course = await mkCourse();
      expect(course).toMatchObject({
        slug: 'js-basics',
        level: 'JUNIOR',
        access: 'FREE',
        price: 0,
        currency: 'KGS',
        coverUrl: null,
        isPublished: false,
      });
    });

    it('платный курс с ценой', async () => {
      const course = await mkCourse('paid', { access: 'PAID', price: 100 });
      expect(course).toMatchObject({ access: 'PAID', price: 100 });
    });

    it.each([
      ['PAID без цены', { access: 'PAID' }, 'positiveForPaid'],
      ['PAID с нулевой ценой', { access: 'PAID', price: 0 }, 'positiveForPaid'],
      ['FREE с ценой', { access: 'FREE', price: 100 }, 'zeroForFree'],
      ['цена без доступа (FREE по умолчанию)', { price: 100 }, 'zeroForFree'],
    ])('%s → VALIDATION_ERROR', async (_name, extra, rule) => {
      const res = await call('post', '/admin/courses', editor, {
        slug: 'js',
        level: 'JUNIOR',
        ...extra,
      });
      expect(res.status).toBe(400);
      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: [{ field: 'price', rule }],
      });
      expect(await prisma.course.count()).toBe(0);
    });

    it('отрицательная и дробная цена, неверный уровень → VALIDATION_ERROR', async () => {
      for (const extra of [
        { access: 'PAID', price: -5 },
        { access: 'PAID', price: 99.5 },
        { level: 'EXPERT' },
      ]) {
        const res = await call('post', '/admin/courses', editor, {
          slug: 'js',
          level: 'JUNIOR',
          ...extra,
        });
        expect(res.status).toBe(400);
        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      }
    });

    it('PAID → FREE без цены обнуляет цену', async () => {
      const course = await mkCourse('paid', { access: 'PAID', price: 100 });
      const res = await call('patch', `/admin/courses/${course.id}`, editor, {
        access: 'FREE',
      }).expect(200);
      expect(res.body).toMatchObject({ access: 'FREE', price: 0 });
    });

    it('FREE → PAID требует цену', async () => {
      const course = await mkCourse();
      const rejected = await call(
        'patch',
        `/admin/courses/${course.id}`,
        editor,
        {
          access: 'PAID',
        },
      );
      expect(rejected.status).toBe(400);
      expect(errorOf(rejected).details).toEqual([
        { field: 'price', rule: 'positiveForPaid' },
      ]);

      const ok = await call('patch', `/admin/courses/${course.id}`, editor, {
        access: 'PAID',
        price: 100,
      }).expect(200);
      expect(ok.body).toMatchObject({ access: 'PAID', price: 100 });
    });

    it('у бесплатного курса нельзя поставить цену через PATCH', async () => {
      const course = await mkCourse();
      const res = await call('patch', `/admin/courses/${course.id}`, editor, {
        price: 50,
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([
        { field: 'price', rule: 'zeroForFree' },
      ]);
      expect(
        (await prisma.course.findUniqueOrThrow({ where: { id: course.id } }))
          .price,
      ).toBe(0);
    });

    it('PATCH: публикация, уровень, обложка и её очистка', async () => {
      const course = await mkCourse();
      const res = await call('patch', `/admin/courses/${course.id}`, editor, {
        isPublished: true,
        level: 'MIDDLE',
        coverUrl: '/media/cover.png',
      }).expect(200);
      expect(res.body).toMatchObject({
        isPublished: true,
        level: 'MIDDLE',
        coverUrl: '/media/cover.png',
      });

      const cleared = await call(
        'patch',
        `/admin/courses/${course.id}`,
        editor,
        {
          coverUrl: null,
        },
      ).expect(200);
      expect((cleared.body as AdminCourseResponseDto).coverUrl).toBeNull();
    });

    it('PATCH с null в access → VALIDATION_ERROR', async () => {
      const course = await mkCourse();
      const res = await call('patch', `/admin/courses/${course.id}`, editor, {
        access: null,
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('PATCH неизвестного курса → 404', async () => {
      const res = await call('patch', `/admin/courses/${SOME_ID}`, editor, {
        isPublished: true,
      });
      expect(res.status).toBe(404);
    });

    it('занятый slug курса → unique', async () => {
      await mkCourse('js');
      const res = await call('post', '/admin/courses', editor, {
        slug: 'js',
        level: 'JUNIOR',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([{ field: 'slug', rule: 'unique' }]);
    });
  });

  // ───────────────────────── Модули, уроки, задания ─────────────────────────

  describe('модули, уроки и задания', () => {
    it('модули добавляются в конец курса', async () => {
      const course = await mkCourse();
      const a = await mkModule(course.id, 'a');
      const b = await mkModule(course.id, 'b');
      const other = await mkModule((await mkCourse('other')).id, 'a');

      expect([a.position, b.position, other.position]).toEqual([1, 2, 1]);
      expect(a.courseId).toBe(course.id);
    });

    it('модуль неизвестного курса → VALIDATION_ERROR по courseId', async () => {
      const res = await call('post', '/admin/modules', editor, {
        courseId: SOME_ID,
        slug: 'a',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([
        { field: 'courseId', rule: 'notFound' },
      ]);
    });

    it('slug модуля уникален в пределах курса', async () => {
      const course = await mkCourse();
      await mkModule(course.id, 'a');
      const res = await call('post', '/admin/modules', editor, {
        courseId: course.id,
        slug: 'a',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([{ field: 'slug', rule: 'unique' }]);
    });

    it('список модулей фильтруется по курсу и идёт по порядку', async () => {
      const c1 = await mkCourse('c1');
      const c2 = await mkCourse('c2');
      await mkModule(c1.id, 'a');
      await mkModule(c1.id, 'b');
      await mkModule(c2.id, 'z');

      const res = await call(
        'get',
        `/admin/modules?courseId=${c1.id}`,
        editor,
      ).expect(200);
      expect((res.body as AdminModuleResponseDto[]).map((m) => m.slug)).toEqual(
        ['a', 'b'],
      );
      const all = await call('get', '/admin/modules', editor).expect(200);
      expect(all.body).toHaveLength(3);
    });

    it('урок берёт курс у модуля, позиции идут внутри модуля', async () => {
      const course = await mkCourse();
      const m1 = await mkModule(course.id, 'm1');
      const m2 = await mkModule(course.id, 'm2');
      const a = await mkLesson(m1.id, 'a');
      const b = await mkLesson(m1.id, 'b');
      const c = await mkLesson(m2.id, 'c');

      expect(a).toMatchObject({
        courseId: course.id,
        moduleId: m1.id,
        position: 1,
        isPreview: false,
        minutes: null,
      });
      expect([b.position, c.position]).toEqual([2, 1]);
    });

    it('slug урока уникален в пределах курса, даже в другом модуле', async () => {
      const course = await mkCourse();
      const m1 = await mkModule(course.id, 'm1');
      const m2 = await mkModule(course.id, 'm2');
      await mkLesson(m1.id, 'intro');

      const clash = await call('post', '/admin/lessons', editor, {
        moduleId: m2.id,
        slug: 'intro',
      });
      expect(clash.status).toBe(400);
      expect(errorOf(clash).details).toEqual([
        { field: 'slug', rule: 'unique' },
      ]);

      // The same slug in another course is fine.
      const otherModule = await mkModule((await mkCourse('other')).id, 'm1');
      await mkLesson(otherModule.id, 'intro');
    });

    it('урок неизвестного модуля → VALIDATION_ERROR по moduleId', async () => {
      const res = await call('post', '/admin/lessons', editor, {
        moduleId: SOME_ID,
        slug: 'a',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([
        { field: 'moduleId', rule: 'notFound' },
      ]);
    });

    it('PATCH урока: превью и минуты, null очищает минуты', async () => {
      const { lesson } = await mkChain();
      const res = await call('patch', `/admin/lessons/${lesson.id}`, editor, {
        isPreview: true,
        minutes: 15,
      }).expect(200);
      expect(res.body).toMatchObject({ isPreview: true, minutes: 15 });

      const cleared = await call(
        'patch',
        `/admin/lessons/${lesson.id}`,
        editor,
        {
          minutes: null,
        },
      ).expect(200);
      expect(cleared.body).toMatchObject({ isPreview: true, minutes: null });

      const bad = await call('patch', `/admin/lessons/${lesson.id}`, editor, {
        minutes: 0,
      });
      expect(bad.status).toBe(400);
    });

    it('урок нельзя перенести в другой модуль через PATCH', async () => {
      const { lesson } = await mkChain();
      const res = await call('patch', `/admin/lessons/${lesson.id}`, editor, {
        moduleId: SOME_ID,
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('в админке у задания видны эталон и тесты', async () => {
      const { exercise } = await mkChain();
      const res = await call(
        'get',
        `/admin/exercises/${exercise.id}`,
        editor,
      ).expect(200);
      expect(res.body).toMatchObject({
        slug: 'hello',
        position: 1,
        runtime: 'JS',
        starterCode: '// code',
        solution: 'SECRET_SOLUTION',
        tests: "test({ ru: 'тест' }, () => {});",
        isInterview: false,
        timeLimitSec: null,
      });
    });

    it('стартовый код может быть пустым, эталон и тесты — нет; отступы сохраняются', async () => {
      const { lesson } = await mkChain();
      const empty = await mkExercise(lesson.id, 'empty', { starterCode: '' });
      expect(empty.starterCode).toBe('');

      const indented = await mkExercise(lesson.id, 'indented', {
        starterCode: '\n  function f() {\n    return 1;\n  }\n',
      });
      expect(indented.starterCode).toBe(
        '\n  function f() {\n    return 1;\n  }\n',
      );

      for (const extra of [{ solution: '' }, { tests: '' }]) {
        const res = await call('post', '/admin/exercises', editor, {
          lessonId: lesson.id,
          slug: 'bad',
          starterCode: '',
          solution: 'x',
          tests: 'y',
          ...extra,
        });
        expect(res.status).toBe(400);
        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      }
    });

    it('задания добавляются в конец урока; slug уникален в уроке', async () => {
      const { lesson } = await mkChain();
      const second = await mkExercise(lesson.id, 'second', {
        isInterview: true,
        timeLimitSec: 600,
      });
      expect(second).toMatchObject({
        position: 2,
        isInterview: true,
        timeLimitSec: 600,
      });

      const clash = await call('post', '/admin/exercises', editor, {
        lessonId: lesson.id,
        slug: 'second',
        starterCode: '',
        solution: 'x',
        tests: 'y',
      });
      expect(errorOf(clash).details).toEqual([
        { field: 'slug', rule: 'unique' },
      ]);
    });

    it('PATCH задания меняет код, остальное не трогает', async () => {
      const { exercise } = await mkChain();
      const res = await call(
        'patch',
        `/admin/exercises/${exercise.id}`,
        editor,
        {
          solution: 'NEW_SOLUTION',
        },
      ).expect(200);
      expect(res.body).toMatchObject({
        solution: 'NEW_SOLUTION',
        starterCode: '// code',
        tests: "test({ ru: 'тест' }, () => {});",
      });
    });

    it('задание неизвестного урока → VALIDATION_ERROR по lessonId', async () => {
      const res = await call('post', '/admin/exercises', editor, {
        lessonId: SOME_ID,
        slug: 'a',
        starterCode: '',
        solution: 'x',
        tests: 'y',
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).details).toEqual([
        { field: 'lessonId', rule: 'notFound' },
      ]);
    });

    it('фильтры списков уроков и заданий', async () => {
      const { module, lesson } = await mkChain();
      await mkChain('-2');

      const lessons = await call(
        'get',
        `/admin/lessons?moduleId=${module.id}`,
        editor,
      ).expect(200);
      expect(
        (lessons.body as AdminLessonResponseDto[]).map((l) => l.id),
      ).toEqual([lesson.id]);

      const exercises = await call(
        'get',
        `/admin/exercises?lessonId=${lesson.id}`,
        editor,
      ).expect(200);
      expect(exercises.body).toHaveLength(1);
    });

    it('фильтр с не-uuid → VALIDATION_ERROR', async () => {
      const res = await call('get', '/admin/lessons?moduleId=abc', editor);
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });
  });

  // ───────────────────────── Порядок ─────────────────────────

  describe('порядок элементов', () => {
    it('курс: порядок модулей', async () => {
      const course = await mkCourse();
      const [a, b, c] = [
        await mkModule(course.id, 'a'),
        await mkModule(course.id, 'b'),
        await mkModule(course.id, 'c'),
      ];

      await call('put', `/admin/courses/${course.id}/order`, editor, {
        ids: [c.id, a.id, b.id],
      }).expect(204);

      const res = await call(
        'get',
        `/admin/modules?courseId=${course.id}`,
        editor,
      );
      const modules = res.body as AdminModuleResponseDto[];
      expect(modules.map((m) => m.slug)).toEqual(['c', 'a', 'b']);
      expect(modules.map((m) => m.position)).toEqual([1, 2, 3]);
    });

    it('модуль: порядок уроков; курс: порядок заданий урока', async () => {
      const { module, lesson } = await mkChain();
      const l2 = await mkLesson(module.id, 'l2');
      const l3 = await mkLesson(module.id, 'l3');
      await call('put', `/admin/modules/${module.id}/order`, editor, {
        ids: [l3.id, lesson.id, l2.id],
      }).expect(204);
      const lessons = (
        await call('get', `/admin/lessons?moduleId=${module.id}`, editor)
      ).body as AdminLessonResponseDto[];
      expect(lessons.map((l) => l.slug)).toEqual(['l3', 'what-is-js', 'l2']);

      const e1 = (
        await call('get', `/admin/exercises?lessonId=${lesson.id}`, editor)
      ).body as AdminExerciseResponseDto[];
      const e2 = await mkExercise(lesson.id, 'second');
      await call('put', `/admin/lessons/${lesson.id}/order`, editor, {
        ids: [e2.id, e1[0].id],
      }).expect(204);
      const exercises = (
        await call('get', `/admin/exercises?lessonId=${lesson.id}`, editor)
      ).body as AdminExerciseResponseDto[];
      expect(exercises.map((e) => e.slug)).toEqual(['second', 'hello']);
    });

    it.each([
      ['пропущен элемент', (ids: string[]) => ids.slice(1), 'missing'],
      ['повтор', (ids: string[]) => [ids[0], ...ids], 'duplicate'],
      ['чужой id', (ids: string[]) => [...ids, SOME_ID], 'unknown'],
      ['пустой список', () => [], 'missing'],
    ])(
      '%s → VALIDATION_ERROR, порядок не меняется',
      async (_name, mutate, rule) => {
        const course = await mkCourse();
        const a = await mkModule(course.id, 'a');
        const b = await mkModule(course.id, 'b');

        const res = await call(
          'put',
          `/admin/courses/${course.id}/order`,
          editor,
          {
            ids: mutate([a.id, b.id]),
          },
        );

        expect(res.status).toBe(400);
        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        expect(errorOf(res).details?.map((d) => d.rule)).toContain(rule);
        const modules = await prisma.module.findMany({
          where: { courseId: course.id },
          orderBy: { position: 'asc' },
        });
        expect(modules.map((m) => m.slug)).toEqual(['a', 'b']);
      },
    );

    it('модуль другого курса в списке — ошибка, чужой модуль не сдвигается', async () => {
      const course = await mkCourse();
      const own = await mkModule(course.id, 'a');
      const foreign = await mkModule((await mkCourse('other')).id, 'x');

      const res = await call(
        'put',
        `/admin/courses/${course.id}/order`,
        editor,
        {
          ids: [own.id, foreign.id],
        },
      );
      expect(res.status).toBe(400);
      expect(
        (await prisma.module.findUniqueOrThrow({ where: { id: foreign.id } }))
          .position,
      ).toBe(1);
    });

    it('неизвестный родитель → 404; направления и неверный тип → 400', async () => {
      expect(
        (
          await call('put', `/admin/courses/${SOME_ID}/order`, editor, {
            ids: [],
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await call('put', `/admin/tracks/${SOME_ID}/order`, editor, {
            ids: [],
          })
        ).status,
      ).toBe(400);
    });

    it('не uuid в списке → VALIDATION_ERROR', async () => {
      const course = await mkCourse();
      const res = await call(
        'put',
        `/admin/courses/${course.id}/order`,
        editor,
        {
          ids: ['abc'],
        },
      );
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('VALIDATION_ERROR');
    });

    it('порядок уроков меняет порядок в публичной программе курса', async () => {
      const { course, module, lesson } = await mkChain();
      const second = await mkLesson(module.id, 'second');
      await publishEverything(course.id);

      await call('put', `/admin/modules/${module.id}/order`, editor, {
        ids: [second.id, lesson.id],
      }).expect(204);

      const res = await request(server)
        .get(`/api/v1/catalog/courses/${course.slug}`)
        .expect(200);
      const lessons = (res.body as CourseDetailDto).modules[0].lessons;
      expect(lessons.map((l) => l.slug)).toEqual(['second', 'what-is-js']);
    });
  });

  // ───────────────────────── Переводы ─────────────────────────

  describe('переводы', () => {
    const entities: Entity[] = [
      'tracks',
      'courses',
      'modules',
      'lessons',
      'exercises',
    ];

    it.each(entities)(
      '%s: перевод создаётся как DRAFT и читается обратно',
      async (entity) => {
        const id = await mkEntity(entity);

        const put = await putTranslation(
          entity,
          id,
          'ru',
          TRANSLATION_BODY[entity],
        );
        expect(put.status).toBe(200);
        expect(put.body).toMatchObject({
          locale: 'ru',
          status: 'DRAFT',
          ...TRANSLATION_BODY[entity],
        });

        const got = await getTranslation(entity, id, 'ru').expect(200);
        expect(got.body).toEqual(put.body);
      },
    );

    it('поля, которых нет у сущности, приходят как null', async () => {
      const id = await mkEntity('modules');
      const res = await putTranslation('modules', id, 'ru', {
        title: 'Модуль',
      });
      expect(res.body).toMatchObject({
        title: 'Модуль',
        description: null,
        shortDescription: null,
        body: null,
        statement: null,
        hints: null,
      });
    });

    it('перевода на языке ещё нет → 404', async () => {
      const id = await mkEntity('lessons');
      await putTranslation('lessons', id, 'ru', TRANSLATION_BODY.lessons);

      const res = await getTranslation('lessons', id, 'ky');
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    });

    it('у каждого языка свой перевод и свой статус', async () => {
      const id = await mkEntity('lessons');
      await putTranslation('lessons', id, 'ru', TRANSLATION_BODY.lessons);
      await putTranslation('lessons', id, 'ky', {
        title: 'JS деген эмне',
        body: 'Текст',
      });
      await setStatus('lessons', id, 'ru', 'REVIEW').expect(200);

      expect(
        (await getTranslation('lessons', id, 'ru'))
          .body as AdminTranslationResponseDto,
      ).toMatchObject({ status: 'REVIEW', title: 'Что такое JS' });
      expect(
        (await getTranslation('lessons', id, 'ky'))
          .body as AdminTranslationResponseDto,
      ).toMatchObject({ status: 'DRAFT', title: 'JS деген эмне' });
    });

    it('повторный PUT заменяет тексты и не меняет статус', async () => {
      const id = await mkEntity('lessons');
      await putTranslation('lessons', id, 'ru', TRANSLATION_BODY.lessons);
      await setStatus('lessons', id, 'ru', 'REVIEW').expect(200);
      await setStatus('lessons', id, 'ru', 'PUBLISHED').expect(200);

      const res = await putTranslation('lessons', id, 'ru', {
        title: 'Новое название',
        body: 'Новый текст',
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'PUBLISHED',
        title: 'Новое название',
        body: 'Новый текст',
      });
      expect(await prisma.lessonTranslation.count()).toBe(1);
    });

    it('текст обрезается по краям, пустой — ошибка', async () => {
      const id = await mkEntity('modules');
      const ok = await putTranslation('modules', id, 'ru', {
        title: '  Модуль  ',
      });
      expect((ok.body as AdminTranslationResponseDto).title).toBe('Модуль');

      const empty = await putTranslation('modules', id, 'ru', { title: '   ' });
      expect(empty.status).toBe(400);
      expect(errorOf(empty).code).toBe('VALIDATION_ERROR');
    });

    describe('состав полей зависит от сущности', () => {
      it.each([
        ['урок без текста', 'lessons', { title: 'T' }, 'body', 'required'],
        [
          'курс без краткого описания',
          'courses',
          { title: 'T', description: 'D' },
          'shortDescription',
          'required',
        ],
        [
          'направление без описания',
          'tracks',
          { title: 'T' },
          'description',
          'required',
        ],
        [
          'задание без условия',
          'exercises',
          { title: 'T', hints: ['1', '2', '3'] },
          'statement',
          'required',
        ],
        [
          'задание без подсказок',
          'exercises',
          { title: 'T', statement: 'S' },
          'hints',
          'required',
        ],
        [
          'модуль с текстом урока',
          'modules',
          { title: 'T', body: 'B' },
          'body',
          'notAllowed',
        ],
        [
          'урок с подсказками',
          'lessons',
          { title: 'T', body: 'B', hints: ['1', '2', '3'] },
          'hints',
          'notAllowed',
        ],
      ] as [string, Entity, object, string, string][])(
        '%s → VALIDATION_ERROR (%s: %s)',
        async (_name, entity, body, field, rule) => {
          const id = await mkEntity(entity);
          const res = await putTranslation(entity, id, 'ru', body);

          expect(res.status).toBe(400);
          expect(errorOf(res).code).toBe('VALIDATION_ERROR');
          expect(errorOf(res).details).toContainEqual({ field, rule });
          expect((await getTranslation(entity, id, 'ru')).status).toBe(404);
        },
      );

      it.each([[0], [1], [2], [4]])(
        'подсказок ровно три: %d — ошибка',
        async (count) => {
          const id = await mkEntity('exercises');
          const res = await putTranslation('exercises', id, 'ru', {
            ...TRANSLATION_BODY.exercises,
            hints: Array.from({ length: count }, (_, i) => `h${i}`),
          });
          expect(res.status).toBe(400);
          expect(errorOf(res).details).toContainEqual({
            field: 'hints',
            rule: 'exactlyThree',
          });
        },
      );

      it('неверный тип полей → VALIDATION_ERROR', async () => {
        const id = await mkEntity('exercises');
        for (const hints of ['abc', [1, 2, 3], ['', '2', '3']]) {
          const res = await putTranslation('exercises', id, 'ru', {
            ...TRANSLATION_BODY.exercises,
            hints,
          });
          expect(res.status).toBe(400);
          expect(errorOf(res).code).toBe('VALIDATION_ERROR');
        }
      });
    });

    it('неизвестная сущность → 404; неверные entity и locale → 400', async () => {
      expect(
        (
          await putTranslation(
            'lessons',
            SOME_ID,
            'ru',
            TRANSLATION_BODY.lessons,
          )
        ).status,
      ).toBe(404);
      expect((await getTranslation('lessons', SOME_ID, 'ru')).status).toBe(404);
      expect((await setStatus('lessons', SOME_ID, 'ru', 'REVIEW')).status).toBe(
        404,
      );

      const id = await mkEntity('lessons');
      const badEntity = await call(
        'get',
        `/admin/users/${id}/translations/ru`,
        editor,
      );
      expect(badEntity.status).toBe(400);
      expect(errorOf(badEntity).code).toBe('VALIDATION_ERROR');

      const badLocale = await getTranslation('lessons', id, 'de');
      expect(badLocale.status).toBe(400);
      expect(errorOf(badLocale).code).toBe('VALIDATION_ERROR');
    });

    it('перевод не создаётся для чужой сущности (id урока в пути модуля)', async () => {
      const lessonId = await mkEntity('lessons');
      const res = await putTranslation('modules', lessonId, 'ru', {
        title: 'T',
      });
      expect(res.status).toBe(404);
      expect(await prisma.moduleTranslation.count()).toBe(0);
    });
  });

  // ───────────────────────── Статусы ─────────────────────────

  describe('статусы перевода', () => {
    const START: Record<string, string[]> = {
      DRAFT: [],
      REVIEW: ['REVIEW'],
      PUBLISHED: ['REVIEW', 'PUBLISHED'],
    };

    /** A lesson whose ru translation has been walked to `status` along the allowed path. */
    const lessonInStatus = async (status: string): Promise<string> => {
      const id = await mkEntity('lessons');
      await putTranslation('lessons', id, 'ru', TRANSLATION_BODY.lessons);
      for (const step of START[status]) {
        await setStatus('lessons', id, 'ru', step).expect(200);
      }
      return id;
    };

    it.each([
      ['DRAFT', 'REVIEW'],
      ['REVIEW', 'PUBLISHED'],
      ['PUBLISHED', 'DRAFT'],
    ])('%s → %s разрешён', async (from, to) => {
      const id = await lessonInStatus(from);
      const res = await setStatus('lessons', id, 'ru', to);
      expect(res.status).toBe(200);
      expect((res.body as AdminTranslationResponseDto).status).toBe(to);
      expect(
        (
          await prisma.lessonTranslation.findFirstOrThrow({
            where: { lessonId: id },
          })
        ).status,
      ).toBe(to);
    });

    it.each([
      ['DRAFT', 'PUBLISHED'],
      ['REVIEW', 'DRAFT'],
      ['PUBLISHED', 'REVIEW'],
      ['DRAFT', 'DRAFT'],
      ['REVIEW', 'REVIEW'],
      ['PUBLISHED', 'PUBLISHED'],
    ])(
      '%s → %s → 409 INVALID_STATUS_TRANSITION, статус не меняется',
      async (from, to) => {
        const id = await lessonInStatus(from);

        const res = await setStatus('lessons', id, 'ru', to);

        expect(res.status).toBe(409);
        expect(errorOf(res).code).toBe('INVALID_STATUS_TRANSITION');
        expect(
          (
            await prisma.lessonTranslation.findFirstOrThrow({
              where: { lessonId: id },
            })
          ).status,
        ).toBe(from);
      },
    );

    it('если соседний редактор успел сменить статус, запись не затирается: 409', async () => {
      const id = await lessonInStatus('DRAFT');
      // Between our read (DRAFT) and our write, another editor moves the translation to REVIEW.
      const delegate = prisma.lessonTranslation;
      const realUpdateMany = delegate.updateMany.bind(delegate);
      const spy = jest
        .spyOn(delegate, 'updateMany')
        .mockImplementationOnce(((args: Parameters<typeof realUpdateMany>[0]) =>
          prisma.$executeRaw`UPDATE "LessonTranslation" SET "status" = 'REVIEW' WHERE "lessonId" = ${id}::uuid`.then(
            () => realUpdateMany(args),
          )) as never);

      const res = await setStatus('lessons', id, 'ru', 'REVIEW');
      spy.mockRestore();

      expect(spy).toBeDefined();
      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe('INVALID_STATUS_TRANSITION');
    });

    it('статус на языке, где перевода нет → 404', async () => {
      const id = await lessonInStatus('DRAFT');
      const res = await setStatus('lessons', id, 'en', 'REVIEW');
      expect(res.status).toBe(404);
    });

    it('неверный статус → VALIDATION_ERROR', async () => {
      const id = await lessonInStatus('DRAFT');
      for (const status of ['DONE', '', null]) {
        const res = await call(
          'patch',
          `/admin/lessons/${id}/translations/ru/status`,
          editor,
          { status },
        );
        expect(res.status).toBe(400);
        expect(errorOf(res).code).toBe('VALIDATION_ERROR');
      }
    });

    it('статус меняется у того языка, который указан', async () => {
      const id = await lessonInStatus('DRAFT');
      await putTranslation('lessons', id, 'en', { title: 'T', body: 'B' });

      await setStatus('lessons', id, 'en', 'REVIEW').expect(200);

      const rows = await prisma.lessonTranslation.findMany({
        where: { lessonId: id },
        orderBy: { locale: 'asc' },
      });
      expect(rows.map((r) => [r.locale, r.status])).toEqual([
        ['ru', 'DRAFT'],
        ['en', 'REVIEW'],
      ]);
    });

    it.each(['tracks', 'courses', 'modules', 'exercises'] as Entity[])(
      '%s: весь путь DRAFT → REVIEW → PUBLISHED → DRAFT',
      async (entity) => {
        const id = await mkEntity(entity);
        await putTranslation(entity, id, 'ru', TRANSLATION_BODY[entity]);

        for (const status of ['REVIEW', 'PUBLISHED', 'DRAFT']) {
          const res = await setStatus(entity, id, 'ru', status);
          expect(res.status).toBe(200);
          expect((res.body as AdminTranslationResponseDto).status).toBe(status);
        }
      },
    );
  });

  // ───────────────────────── Публикация видна в публичном API ─────────────────────────

  describe('публикация и публичный API', () => {
    const publish = async (entity: Entity, id: string, locale = 'ru') => {
      await putTranslation(entity, id, locale, TRANSLATION_BODY[entity]).expect(
        200,
      );
      await setStatus(entity, id, locale, 'REVIEW').expect(200);
      await setStatus(entity, id, locale, 'PUBLISHED').expect(200);
    };

    const publicTracks = async (query = '') =>
      (await request(server).get(`/api/v1/catalog/tracks${query}`).expect(200))
        .body as TrackSummaryDto[];

    it('направление появляется после публикации перевода и флага, пропадает при снятии', async () => {
      const track = await mkTrack('frontend');
      expect(await publicTracks()).toEqual([]);

      await publish('tracks', track.id);
      // The translation is published, the track itself is not yet.
      expect(await publicTracks()).toEqual([]);

      await call('patch', `/admin/tracks/${track.id}`, editor, {
        isPublished: true,
      }).expect(200);
      expect(await publicTracks()).toMatchObject([
        { slug: 'frontend', title: 'Frontend', isFallback: false },
      ]);

      await setStatus('tracks', track.id, 'ru', 'DRAFT').expect(200);
      expect(await publicTracks()).toEqual([]);
    });

    it('перевод в статусе REVIEW публично не виден', async () => {
      const track = await mkTrack('frontend');
      await call('patch', `/admin/tracks/${track.id}`, editor, {
        isPublished: true,
      });
      await putTranslation('tracks', track.id, 'ru', TRANSLATION_BODY.tracks);
      await setStatus('tracks', track.id, 'ru', 'REVIEW').expect(200);

      expect(await publicTracks()).toEqual([]);
    });

    it('опубликованный перевод на ky виден на ky, на en — откат на ru с isFallback', async () => {
      const track = await mkTrack('frontend');
      await call('patch', `/admin/tracks/${track.id}`, editor, {
        isPublished: true,
      });
      await publish('tracks', track.id, 'ru');
      await putTranslation('tracks', track.id, 'ky', {
        title: 'Фронтенд',
        description: 'Багыт',
      });
      await setStatus('tracks', track.id, 'ky', 'REVIEW').expect(200);

      // ky is only in review: still the Russian fallback.
      expect(await publicTracks('?locale=ky')).toMatchObject([
        { title: 'Frontend', isFallback: true },
      ]);

      await setStatus('tracks', track.id, 'ky', 'PUBLISHED').expect(200);
      expect(await publicTracks('?locale=ky')).toMatchObject([
        { title: 'Фронтенд', isFallback: false },
      ]);
      expect(await publicTracks('?locale=en')).toMatchObject([
        { title: 'Frontend', isFallback: true },
      ]);
    });

    it('курс целиком, собранный через админку, читается гостем без эталона', async () => {
      const { course, lesson } = await mkChain();
      await publishEverything(course.id);
      const track = await mkTrack('frontend');
      await call('put', `/admin/tracks/${track.id}/courses`, editor, {
        courseIds: [course.id],
      }).expect(200);
      await call('patch', `/admin/tracks/${track.id}`, editor, {
        isPublished: true,
      });
      await publish('tracks', track.id);

      const trackPage = await request(server)
        .get('/api/v1/catalog/tracks/frontend')
        .expect(200);
      expect(
        (trackPage.body as { courses: { slug: string }[] }).courses.map(
          (c) => c.slug,
        ),
      ).toEqual([course.slug]);

      const lessonPage = await request(server)
        .get(`/api/v1/catalog/courses/${course.slug}/lessons/${lesson.slug}`)
        .expect(200);
      const page = lessonPage.body as LessonDetailDto;
      expect(page).toMatchObject({
        slug: lesson.slug,
        title: TRANSLATION_BODY.lessons.title,
        body: TRANSLATION_BODY.lessons.body,
      });
      expect(page.exercises).toHaveLength(1);
      expect(page.exercises[0]).toMatchObject({
        starterCode: '// code',
        hints: TRANSLATION_BODY.exercises.hints,
      });
      expect(JSON.stringify(lessonPage.body)).not.toContain('SECRET_SOLUTION');
    });

    it('снятие перевода курса с публикации скрывает его целиком', async () => {
      const { course, lesson } = await mkChain();
      await publishEverything(course.id);
      const url = `/api/v1/catalog/courses/${course.slug}/lessons/${lesson.slug}`;
      await request(server).get(url).expect(200);

      await setStatus('courses', course.id, 'ru', 'DRAFT').expect(200);

      await request(server).get(url).expect(404);
    });

    it('снятый с публикации (isPublished=false) курс публично не виден', async () => {
      const { course, lesson } = await mkChain();
      await publishEverything(course.id);
      await call('patch', `/admin/courses/${course.id}`, editor, {
        isPublished: false,
      }).expect(200);

      await request(server)
        .get(`/api/v1/catalog/courses/${course.slug}/lessons/${lesson.slug}`)
        .expect(404);
    });
  });

  /** Publishes the Russian translations of a course and everything inside it, and the course itself. */
  async function publishEverything(courseId: string): Promise<void> {
    const course = await prisma.course.findUniqueOrThrow({
      where: { id: courseId },
      include: {
        modules: { include: { lessons: { include: { exercises: true } } } },
      },
    });
    const publish = async (entity: Entity, id: string) => {
      await putTranslation(entity, id, 'ru', TRANSLATION_BODY[entity]).expect(
        200,
      );
      await setStatus(entity, id, 'ru', 'REVIEW').expect(200);
      await setStatus(entity, id, 'ru', 'PUBLISHED').expect(200);
    };
    await publish('courses', course.id);
    for (const module of course.modules) {
      await publish('modules', module.id);
      for (const lesson of module.lessons) {
        await publish('lessons', lesson.id);
        for (const exercise of lesson.exercises) {
          await publish('exercises', exercise.id);
        }
      }
    }
    await call('patch', `/admin/courses/${courseId}`, editor, {
      isPublished: true,
    }).expect(200);
  }

  // ───────────────────────── Удаление и сдачи ─────────────────────────

  describe('удаление', () => {
    /** The student's attempt at an exercise. */
    const submit = async (exerciseId: string) => {
      const student = await createUser(app, { role: 'STUDENT' });
      await prisma.submission.create({
        data: {
          userId: student.id,
          exerciseId,
          code: 'x',
          passed: false,
          testsPassed: 0,
          testsTotal: 1,
        },
      });
    };

    it('урок без сдач удаляется вместе с заданиями и переводами', async () => {
      const { lesson, exercise } = await mkChain();
      await putTranslation(
        'lessons',
        lesson.id,
        'ru',
        TRANSLATION_BODY.lessons,
      );
      await putTranslation(
        'exercises',
        exercise.id,
        'ru',
        TRANSLATION_BODY.exercises,
      );

      await call('delete', `/admin/lessons/${lesson.id}`, editor).expect(204);

      expect(await prisma.lesson.count()).toBe(0);
      expect(await prisma.exercise.count()).toBe(0);
      expect(await prisma.lessonTranslation.count()).toBe(0);
      expect(await prisma.exerciseTranslation.count()).toBe(0);
    });

    it('урок со сдачами удалить нельзя: 409 HAS_SUBMISSIONS, всё на месте', async () => {
      const { lesson, exercise } = await mkChain();
      await submit(exercise.id);

      const res = await call('delete', `/admin/lessons/${lesson.id}`, editor);

      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe('HAS_SUBMISSIONS');
      expect(await prisma.lesson.count()).toBe(1);
      expect(await prisma.exercise.count()).toBe(1);
      expect(await prisma.submission.count()).toBe(1);
    });

    it('задание со сдачами удалить нельзя, без сдач — можно', async () => {
      const { lesson, exercise } = await mkChain();
      const spare = await mkExercise(lesson.id, 'spare');
      await submit(exercise.id);

      const blocked = await call(
        'delete',
        `/admin/exercises/${exercise.id}`,
        editor,
      );
      expect(blocked.status).toBe(409);
      expect(errorOf(blocked).code).toBe('HAS_SUBMISSIONS');

      await call('delete', `/admin/exercises/${spare.id}`, editor).expect(204);
      expect(await prisma.exercise.count()).toBe(1);
    });

    it('сдача в другом уроке не мешает удалить этот', async () => {
      const first = await mkChain('-1');
      const second = await mkChain('-2');
      await submit(second.exercise.id);

      await call('delete', `/admin/lessons/${first.lesson.id}`, editor).expect(
        204,
      );
    });

    it('модуль и курс, в которых есть сдачи, удалить нельзя', async () => {
      const { course, module, exercise } = await mkChain();
      await submit(exercise.id);

      for (const path of [
        `/admin/modules/${module.id}`,
        `/admin/courses/${course.id}`,
      ]) {
        const res = await call('delete', path, editor);
        expect(res.status).toBe(409);
        expect(errorOf(res).code).toBe('HAS_SUBMISSIONS');
      }
      expect(await prisma.course.count()).toBe(1);
      expect(await prisma.submission.count()).toBe(1);
    });

    it('курс без сдач удаляется со всем содержимым', async () => {
      const { course } = await mkChain();
      await call('delete', `/admin/courses/${course.id}`, editor).expect(204);
      expect(
        await Promise.all([
          prisma.course.count(),
          prisma.module.count(),
          prisma.lesson.count(),
          prisma.exercise.count(),
        ]),
      ).toEqual([0, 0, 0, 0]);
    });

    it('урок с чужим прогрессом, но без сдач, удалить нельзя: внешний ключ, прогресс не пропадает', async () => {
      const { lesson } = await mkChain();
      const student = await createUser(app, { role: 'STUDENT' });
      await prisma.lessonProgress.create({
        data: {
          userId: student.id,
          lessonId: lesson.id,
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });

      const res = await call('delete', `/admin/lessons/${lesson.id}`, editor);

      expect(res.status).toBe(409);
      expect(await prisma.lesson.count()).toBe(1);
      expect(await prisma.lessonProgress.count()).toBe(1);
    });

    it('курс с выданным доступом удалить нельзя: внешний ключ, доступ не пропадает', async () => {
      const { course } = await mkChain();
      const student = await createUser(app, { role: 'STUDENT' });
      await prisma.accessGrant.create({
        data: { userId: student.id, courseId: course.id, source: 'MANUAL' },
      });

      const res = await call('delete', `/admin/courses/${course.id}`, editor);

      // There is no dedicated code for "has access grants" in DOMAIN; the generic 409 is what the API says for now.
      expect(res.status).toBe(409);
      expect(await prisma.course.count()).toBe(1);
      expect(await prisma.accessGrant.count()).toBe(1);
    });

    it('если сдача появилась между проверкой и удалением, срабатывает внешний ключ', async () => {
      const { lesson, exercise } = await mkChain();
      await submit(exercise.id);
      // The pre-check "no submissions" is fooled once, as in a race; the database must still refuse.
      const spy = jest
        .spyOn(prisma.submission, 'count')
        .mockResolvedValueOnce(0);

      const res = await call('delete', `/admin/lessons/${lesson.id}`, editor);
      spy.mockRestore();

      expect(res.status).toBe(409);
      expect(errorOf(res).code).toBe('HAS_SUBMISSIONS');
      expect(await prisma.lesson.count()).toBe(1);
    });

    it('удаление неизвестного → 404', async () => {
      for (const path of ['courses', 'modules', 'lessons', 'exercises']) {
        const res = await call('delete', `/admin/${path}/${SOME_ID}`, editor);
        expect(res.status).toBe(404);
        expect(errorOf(res).code).toBe('NOT_FOUND');
      }
    });
  });

  // ───────────────────────── Дерево ─────────────────────────

  describe('дерево контента', () => {
    it('пустая база → пустое дерево', async () => {
      const res = await call('get', '/admin/content/tree', editor).expect(200);
      expect(res.body).toEqual({ tracks: [], courses: [] });
    });

    it('вложенность, порядок и матрица статусов по языкам', async () => {
      const { course, module, lesson, exercise } = await mkChain();
      const second = await mkLesson(module.id, 'second');
      await call('put', `/admin/modules/${module.id}/order`, editor, {
        ids: [second.id, lesson.id],
      }).expect(204);
      const track = await mkTrack();
      await call('put', `/admin/tracks/${track.id}/courses`, editor, {
        courseIds: [course.id],
      }).expect(200);

      await putTranslation(
        'courses',
        course.id,
        'ru',
        TRANSLATION_BODY.courses,
      );
      await setStatus('courses', course.id, 'ru', 'REVIEW').expect(200);
      await putTranslation('courses', course.id, 'ky', {
        title: 'JS негиздери',
        shortDescription: 'Кыскача',
        description: 'Курс жөнүндө',
      });
      await putTranslation('lessons', lesson.id, 'en', {
        title: 'What is JS',
        body: 'Text',
      });
      await putTranslation(
        'exercises',
        exercise.id,
        'ru',
        TRANSLATION_BODY.exercises,
      );

      const res = await call('get', '/admin/content/tree', editor).expect(200);
      const tree = res.body as AdminTreeResponseDto;

      expect(tree.tracks).toEqual([
        expect.objectContaining({
          slug: 'frontend',
          isPublished: false,
          title: null,
          translations: { ru: null, ky: null, en: null },
          courseIds: [course.id],
        }),
      ]);

      expect(tree.courses).toHaveLength(1);
      const [treeCourse] = tree.courses;
      expect(treeCourse).toMatchObject({
        id: course.id,
        slug: 'js-basics',
        level: 'JUNIOR',
        access: 'FREE',
        price: 0,
        title: 'Основы JS',
        translations: { ru: 'REVIEW', ky: 'DRAFT', en: null },
      });

      const [treeModule] = treeCourse.modules;
      expect(treeModule.lessons.map((l) => l.slug)).toEqual([
        'second',
        'what-is-js',
      ]);

      const [, treeLesson] = treeModule.lessons;
      expect(treeLesson).toMatchObject({
        title: 'What is JS', // no ru title: the first available one
        translations: { ru: null, ky: null, en: 'DRAFT' },
      });
      expect(treeLesson.exercises[0]).toMatchObject({
        slug: 'hello',
        title: 'Привет, мир',
        translations: { ru: 'DRAFT', ky: null, en: null },
      });
    });

    it('в дереве нет текстов уроков и эталонов', async () => {
      const { lesson, exercise } = await mkChain();
      await putTranslation(
        'lessons',
        lesson.id,
        'ru',
        TRANSLATION_BODY.lessons,
      );
      await putTranslation(
        'exercises',
        exercise.id,
        'ru',
        TRANSLATION_BODY.exercises,
      );

      const res = await call('get', '/admin/content/tree', editor).expect(200);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('SECRET_SOLUTION');
      expect(text).not.toContain('Текст урока');
    });

    it('курс вне направлений тоже попадает в дерево', async () => {
      await mkCourse('alone');
      const res = await call('get', '/admin/content/tree', editor).expect(200);
      expect(
        (res.body as AdminTreeResponseDto).courses.map((c) => c.slug),
      ).toEqual(['alone']);
    });
  });

  it('курс из фабрики тестов (импортированный вручную) виден в дереве', async () => {
    await createCourseWithLessons(app, { lessons: 2 });
    const res = await call('get', '/admin/content/tree', editor).expect(200);
    const tree = res.body as AdminTreeResponseDto;
    expect(tree.courses[0].modules[0].lessons).toHaveLength(2);
    expect(tree.courses[0].translations.ru).toBe('PUBLISHED');
  });
});
