import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
  ContentImportService,
  type ImportOptions,
} from '../src/cli/content-import/content-import.service';
import {
  ContentPublishService,
  NothingToPublishError,
} from '../src/cli/content-publish/content-publish.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb } from './setup';

const FIXTURE = path.join(__dirname, 'fixtures/content');
const LESSON = '01-basics/01-how-lessons-look';
const PRACTICE = '01-basics/02-functions-and-output';
const SUM = `${PRACTICE}/exercises/02-sum`;

describe('Импорт контента (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let tmp: string;
  let root: string;
  let mediaDir: string;
  let service: ContentImportService;

  /** The example under an ordinary name, so that it is imported without --course and can be in a track. */
  const COURSE = 'courses/js-basics';
  const at = (file: string) => path.join(root, file);
  const replace = async (file: string, from: string, to: string) => {
    const text = await readFile(at(file), 'utf8');
    expect(text).toContain(from);
    await writeFile(at(file), text.replace(from, to));
  };
  const run = (options?: ImportOptions) => service.import(root, options);
  const publishAll = async () => {
    const status = { data: { status: 'PUBLISHED' as const } };
    await prisma.courseTranslation.updateMany(status);
    await prisma.moduleTranslation.updateMany(status);
    await prisma.lessonTranslation.updateMany(status);
    await prisma.exerciseTranslation.updateMany(status);
    await prisma.trackTranslation.updateMany(status);
    await prisma.course.updateMany({ data: { isPublished: true } });
    await prisma.track.updateMany({ data: { isPublished: true } });
  };
  const counts = async () => ({
    tracks: await prisma.track.count(),
    courses: await prisma.course.count(),
    modules: await prisma.module.count(),
    lessons: await prisma.lesson.count(),
    exercises: await prisma.exercise.count(),
  });
  const lessonText = (slug: string, locale: 'ru' | 'en' = 'ru') =>
    prisma.lessonTranslation.findFirstOrThrow({
      where: { locale, lesson: { slug } },
    });

  beforeAll(async () => {
    app = (await createTestApp()) as INestApplication<App>;
    prisma = app.get(PrismaService);
  });
  afterAll(() => app.close());

  beforeEach(async () => {
    await resetDb(app);
    tmp = await mkdtemp(path.join(tmpdir(), 'import-'));
    root = path.join(tmp, 'content');
    mediaDir = path.join(tmp, 'media');
    await cp(FIXTURE, root, { recursive: true });
    await cp(at('courses/_example'), at(COURSE), { recursive: true });
    await replace(`${COURSE}/course.yaml`, 'slug: example', 'slug: js-basics');
    await replace(
      'tracks/frontend.yaml',
      'courses: []',
      'courses: [js-basics]',
    );
    service = new ContentImportService(
      prisma,
      new ConfigService({ MEDIA_DIR: mediaDir }) as never,
    );
  });
  afterEach(() => rm(tmp, { recursive: true }));

  it('служебный пример импортируется по имени, а без имени пропускается', async () => {
    await run();
    expect(await prisma.course.count({ where: { slug: 'example' } })).toBe(0);
    const report = await service.import(FIXTURE, { course: 'example' });
    expect(report.created).toContain('example/basics/functions-and-output/sum');
    expect(await prisma.course.count({ where: { slug: 'example' } })).toBe(1);
  });

  it('новый контент создаётся скрытым и ждёт проверки', async () => {
    const report = await run();
    expect(await counts()).toEqual({
      tracks: 1,
      courses: 1,
      modules: 1,
      lessons: 2,
      exercises: 2,
    });
    expect(report.updated).toEqual([]);
    expect(report.protected).toEqual([]);
    expect(report.orphans).toEqual([]);

    const course = await prisma.course.findFirstOrThrow({
      include: { translations: true, tracks: true },
    });
    expect(course.isPublished).toBe(false);
    expect(course.tracks).toEqual([expect.objectContaining({ position: 1 })]);
    expect(course.translations.map((t) => t.status)).toEqual([
      'REVIEW',
      'REVIEW',
    ]);
    const exercise = await prisma.exercise.findFirstOrThrow({
      where: { slug: 'sum' },
      include: { translations: true },
    });
    expect(exercise.position).toBe(2);
    expect(exercise.solution).toContain('return a + b;');
    expect(exercise.translations).toHaveLength(2);
    expect(exercise.translations[0].hints).toHaveLength(3);
  });

  it('после публикации курс читается через публичный API', async () => {
    await run();
    await publishAll();
    const lesson = await request(app.getHttpServer())
      .get(
        '/api/v1/catalog/courses/js-basics/lessons/functions-and-output?locale=en',
      )
      .expect(200);
    expect(JSON.stringify(lesson.body)).toContain('Functions and output');
    expect(JSON.stringify(lesson.body)).not.toContain('return a + b');
  });

  it('повторный импорт без изменений ничего не меняет', async () => {
    await run();
    const snapshot = async () =>
      JSON.stringify([
        await prisma.track.findMany({ include: { translations: true } }),
        await prisma.course.findMany({ include: { translations: true } }),
        await prisma.module.findMany({ include: { translations: true } }),
        await prisma.lesson.findMany({ include: { translations: true } }),
        await prisma.exercise.findMany({ include: { translations: true } }),
      ]);
    const before = await snapshot();
    const report = await run({ force: true });
    expect(await snapshot()).toBe(before);
    expect(report.created).toEqual([]);
    expect(report.updated).toEqual([]);
    expect(report.unchanged).toBeGreaterThan(0);
  });

  it('опубликованный урок без --force не перезаписывается, с --force остаётся PUBLISHED', async () => {
    await run();
    await publishAll();
    await replace(`${COURSE}/${PRACTICE}/ru.md`, 'именованный', 'НОВЫЙ');

    const label = 'js-basics/basics/functions-and-output (ru)';
    const skipped = await run();
    expect(skipped.protected).toEqual([label]);
    expect(skipped.format({ dryRun: false })).toContain('--force');
    expect((await lessonText('functions-and-output')).body).not.toContain(
      'НОВЫЙ',
    );

    const forced = await run({ force: true });
    expect(forced.updated).toEqual([label]);
    const text = await lessonText('functions-and-output');
    expect(text.body).toContain('НОВЫЙ');
    expect(text.status).toBe('PUBLISHED');
  });

  it('изменённый черновик обновляется и возвращается на проверку', async () => {
    await run();
    await prisma.lessonTranslation.updateMany({ data: { status: 'DRAFT' } });
    await replace(`${COURSE}/${PRACTICE}/en.md`, 'named', 'NEW');
    await run();
    expect(await lessonText('functions-and-output', 'en')).toMatchObject({
      status: 'REVIEW',
      body: expect.stringContaining('NEW') as string,
    });
    expect((await lessonText('functions-and-output')).status).toBe('DRAFT');
  });

  it('правка в админке не теряется, пока файл не изменился', async () => {
    await run();
    await prisma.lessonTranslation.updateMany({ data: { title: 'Правка' } });
    await run();
    expect((await lessonText('functions-and-output')).title).toBe('Правка');
  });

  it('код опубликованного задания, цена и превью защищены так же, как тексты', async () => {
    await run();
    await publishAll();
    await replace(`${COURSE}/${SUM}/solution.js`, 'a + b', 'b + a');
    await replace(`${COURSE}/course.yaml`, 'access: FREE', 'access: PAID');
    await replace(`${COURSE}/course.yaml`, 'price: 0', 'price: 100');
    await replace(`${COURSE}/${PRACTICE}/lesson.yaml`, 'false', 'true');

    const items = [
      'js-basics (access and price)',
      'js-basics/basics/functions-and-output (isPreview)',
      'js-basics/basics/functions-and-output/sum (code)',
    ];
    expect((await run()).protected).toEqual(items);
    const read = async () => ({
      course: await prisma.course.findFirstOrThrow(),
      lesson: await prisma.lesson.findFirstOrThrow({
        where: { slug: 'functions-and-output' },
      }),
      exercise: await prisma.exercise.findFirstOrThrow({
        where: { slug: 'sum' },
      }),
    });
    const before = await read();
    expect(before.course).toMatchObject({ access: 'FREE', price: 0 });
    expect(before.lesson.isPreview).toBe(false);
    expect(before.exercise.solution).toContain('a + b');

    expect((await run({ force: true })).updated).toEqual(items);
    const after = await read();
    expect(after.course).toMatchObject({ access: 'PAID', price: 100 });
    expect(after.lesson.isPreview).toBe(true);
    expect(after.exercise.solution).toContain('b + a');
  });

  it('у заданий на JavaScript хеш не зависит от среды запуска', async () => {
    await run();
    const { starterCode, solution, tests, contentHash } =
      await prisma.exercise.findFirstOrThrow({ where: { slug: 'sum' } });
    // The formula of the first version: otherwise published exercises would look changed.
    const entries = Object.entries({ solution, starterCode, tests });
    expect(contentHash).toBe(
      createHash('sha256').update(JSON.stringify(entries)).digest('hex'),
    );
  });

  it('задание на SQL сохраняется со своей средой запуска', async () => {
    const dir = `${COURSE}/${SUM}`;
    await writeFile(at(`${dir}/exercise.yaml`), 'runtime: sql\n');
    await rename(at(`${dir}/starter.js`), at(`${dir}/starter.sql`));
    await rm(at(`${dir}/solution.js`));
    await writeFile(at(`${dir}/solution.sql`), 'SELECT 1;\n');
    await run();
    expect(
      await prisma.exercise.findFirstOrThrow({ where: { slug: 'sum' } }),
    ).toMatchObject({ runtime: 'SQL', solution: 'SELECT 1;\n' });
    expect((await run()).updated).toEqual([]);
  });

  it('ошибка в одном файле отменяет импорт, в сообщении путь к файлу', async () => {
    await writeFile(at(`${COURSE}/${SUM}/ru.md`), 'no frontmatter');
    await expect(run()).rejects.toThrow(`${COURSE}/${SUM}/ru.md`);
    expect((await counts()).courses).toBe(0);
  });

  it('сбой посреди курса откатывает его целиком', async () => {
    // MEDIA_DIR is a file, so copying the picture fails after the first rows are written.
    await writeFile(mediaDir, '');
    await expect(run()).rejects.toThrow();
    expect(await counts()).toEqual({
      tracks: 0,
      courses: 0,
      modules: 0,
      lessons: 0,
      exercises: 0,
    });
  });

  it('картинка копируется, а изменённая получает новый адрес', async () => {
    const url = async () =>
      /\/media\/[\w./-]+\.svg/.exec(
        (await lessonText('how-lessons-look')).body,
      )![0];
    await run();
    const first = await url();
    const file = (address: string) =>
      path.join(tmp, address.replace(/^\//, ''));
    expect(await readFile(file(first), 'utf8')).toContain('<svg');

    await replace(`${COURSE}/${LESSON}/assets/flow.svg`, 'sum()', 'add()');
    await run();
    const second = await url();
    expect(second).not.toBe(first);
    expect(await readFile(file(second), 'utf8')).toContain('add()');
    expect(existsSync(file(first))).toBe(true);
  });

  it('--dry-run показывает то же самое, но ничего не пишет', async () => {
    const dry = await run({ dryRun: true });
    expect(Object.values(await counts())).toEqual([0, 0, 0, 0, 0]);
    expect(existsSync(mediaDir)).toBe(false);
    expect(dry.format({ dryRun: true })).toContain('nothing was written');
    const real = await run();
    expect(dry.created).toEqual(real.created);
  });

  it('--course импортирует только один курс и не трогает направления', async () => {
    await run({ course: 'js-basics' });
    expect(await counts()).toMatchObject({ courses: 1, tracks: 0 });
    await expect(run({ course: 'nope' })).rejects.toThrow('No course "nope"');
  });

  it('удалённое из файлов остаётся в БД и попадает в отчёт', async () => {
    await run();
    await rm(at(`${COURSE}/${SUM}`), { recursive: true });
    await rm(at(`${COURSE}/${PRACTICE}/en.md`));
    await rm(at(`${COURSE}/${LESSON}`), { recursive: true });
    await replace('tracks/frontend.yaml', '[js-basics]', '[]');
    await prisma.course.create({ data: { slug: 'old', level: 'JUNIOR' } });

    const before = await counts();
    const report = await run();
    expect(await counts()).toEqual(before);
    expect([...report.orphans].sort()).toEqual([
      'js-basics/basics/functions-and-output (en)',
      'js-basics/basics/functions-and-output/sum',
      'js-basics/basics/how-lessons-look',
      'old',
      'track frontend → js-basics',
    ]);
  });

  it('урок, переехавший в другой модуль, остаётся тем же уроком', async () => {
    await run();
    const { id } = await prisma.lesson.findFirstOrThrow({
      where: { slug: 'functions-and-output' },
    });
    await cp(
      at(`${COURSE}/${PRACTICE}`),
      at(`${COURSE}/02-more/01-functions-and-output`),
      {
        recursive: true,
      },
    );
    await rm(at(`${COURSE}/${PRACTICE}`), { recursive: true });
    await cp(
      at(`${COURSE}/01-basics/module.yaml`),
      at(`${COURSE}/02-more/module.yaml`),
    );
    const report = await run();
    const lesson = await prisma.lesson.findUniqueOrThrow({
      where: { id },
      include: { module: true },
    });
    expect(lesson).toMatchObject({ position: 1, module: { slug: 'more' } });
    expect(report.orphans).toEqual([]);
  });

  describe('публикация курса', () => {
    const publisher = () => new ContentPublishService(prisma);

    it('публикует тексты на проверке, курс и направление', async () => {
      await run();
      const report = await publisher().publish('js-basics', 'ru');

      expect(report.translations).toBeGreaterThan(5);
      expect(report.tracks).toEqual(['frontend']);
      await request(app.getHttpServer())
        .get('/api/v1/catalog/courses/js-basics?locale=ru')
        .expect(200);
      const waiting = await prisma.lessonTranslation.count({
        where: { locale: 'ru', status: { not: 'PUBLISHED' } },
      });
      expect(waiting).toBe(0);
    });

    it('не трогает другие языки, черновики и другие курсы', async () => {
      await run();
      await service.import(FIXTURE, { course: 'example' });
      const draft = await prisma.exerciseTranslation.findFirstOrThrow({
        where: {
          locale: 'ru',
          exercise: { lesson: { course: { slug: 'js-basics' } } },
        },
      });
      await prisma.exerciseTranslation.update({
        where: { id: draft.id },
        data: { status: 'DRAFT' },
      });
      await publisher().publish('js-basics', 'ru');

      const status = async (id: string) =>
        (await prisma.exerciseTranslation.findUniqueOrThrow({ where: { id } }))
          .status;
      expect(await status(draft.id)).toBe('DRAFT');
      expect(
        await prisma.lessonTranslation.count({
          where: { locale: 'en', status: 'PUBLISHED' },
        }),
      ).toBe(0);
      const other = await prisma.course.findUniqueOrThrow({
        where: { slug: 'example' },
      });
      expect(other.isPublished).toBe(false);
    });

    it('повторный запуск ничего не меняет', async () => {
      await run();
      await publisher().publish('js-basics', 'ru');
      expect(await publisher().publish('js-basics', 'ru')).toEqual({
        translations: 0,
        tracks: [],
      });
    });

    it('без готового русского текста не публикует ничего', async () => {
      await run();
      await prisma.courseTranslation.updateMany({ data: { status: 'DRAFT' } });
      await expect(publisher().publish('js-basics', 'ru')).rejects.toThrow(
        NothingToPublishError,
      );
      await expect(publisher().publish('nope', 'ru')).rejects.toThrow(
        NothingToPublishError,
      );
      expect(
        await prisma.lessonTranslation.count({
          where: { status: 'PUBLISHED' },
        }),
      ).toBe(0);
    });
  });
});
