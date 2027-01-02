import {
  cpSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ContentValidationError, readContentPackage } from './content-files';

const FIXTURE = path.join(__dirname, '../../../test/fixtures/content');
const COURSE = 'courses/_example';
const MODULE = `${COURSE}/01-basics`;
const LESSON = `${MODULE}/01-how-lessons-look`;
const EXERCISES = `${MODULE}/02-functions-and-output/exercises`;
const SUM = `${EXERCISES}/02-sum`;

describe('readContentPackage', () => {
  let root: string;
  const at = (file: string) => path.join(root, file);
  const write = (file: string, text: string) => writeFileSync(at(file), text);
  const replace = (file: string, from: string, to: string) => {
    const text = readFileSync(at(file), 'utf8');
    expect(text).toContain(from);
    write(file, text.replace(from, to));
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'content-'));
    cpSync(FIXTURE, root, { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true }));

  it('читает пример курса целиком', () => {
    const { courses, tracks } = readContentPackage(root);
    expect(tracks.map((track) => track.slug)).toEqual(['frontend']);
    expect(courses).toHaveLength(1);
    const [course] = courses;
    expect(course).toMatchObject({ slug: 'example', isService: true });

    const [first, second] = course.modules[0].lessons;
    expect(first).toMatchObject({
      slug: 'how-lessons-look',
      position: 1,
      isPreview: true,
      minutes: 5,
      exercises: [],
    });
    expect(Object.keys(first.translations)).toEqual(['ru']);
    expect(first.media).toHaveLength(1);
    expect(first.media[0].path).toMatch(
      /^example\/how-lessons-look\/flow-[0-9a-f]{8}\.svg$/,
    );
    expect(first.translations.ru?.body).toContain(
      `(/media/${first.media[0].path})`,
    );

    expect(Object.keys(second.translations)).toEqual(['ru', 'en']);
    const sum = second.exercises[1];
    expect(sum).toMatchObject({ slug: 'sum', position: 2 });
    expect(sum.code.solution).toContain('return a + b;');
    expect(sum.translations.en?.hints).toHaveLength(3);
    expect(sum.translations.en?.statement).toMatch(/^Write a function/);
  });

  const cases: [string, () => void, string, RegExp][] = [
    [
      'нет русского текста',
      () => rmSync(at(`${LESSON}/ru.md`)),
      `${LESSON}/ru.md`,
      /missing/,
    ],
    [
      'нет тестов',
      () => rmSync(at(`${SUM}/tests.js`)),
      `${SUM}/tests.js`,
      /missing/,
    ],
    [
      'пустые тесты',
      () => write(`${SUM}/tests.js`, '\n'),
      `${SUM}/tests.js`,
      /empty/,
    ],
    [
      'лишний файл',
      () => write(`${LESSON}/kg.md`, ''),
      `${LESSON}/kg.md`,
      /unexpected/,
    ],
    [
      'папка без номера',
      () => renameSync(at(SUM), at(`${EXERCISES}/sum`)),
      `${EXERCISES}/sum`,
      /01-some-slug/,
    ],
    [
      'номер занят',
      () => renameSync(at(SUM), at(`${EXERCISES}/01-sum`)),
      `${EXERCISES}/01-sum`,
      /number 01/,
    ],
    [
      'урок с тем же slug в другом модуле',
      () => cpSync(at(MODULE), at(`${COURSE}/02-more`), { recursive: true }),
      `${COURSE}/02-more/01-how-lessons-look`,
      /already used in this course/,
    ],
    [
      'slug курса не как у папки',
      () => replace(`${COURSE}/course.yaml`, 'slug: example', 'slug: other'),
      `${COURSE}/course.yaml`,
      /"example"/,
    ],
    [
      'бесплатный курс с ценой',
      () => replace(`${COURSE}/course.yaml`, 'price: 0', 'price: 100'),
      `${COURSE}/course.yaml`,
      /^price/,
    ],
    [
      'сломанный YAML',
      () => write(`${LESSON}/lesson.yaml`, 'a: [1'),
      `${LESSON}/lesson.yaml`,
      /invalid YAML/,
    ],
    [
      'нет frontmatter',
      () => write(`${LESSON}/ru.md`, 'text'),
      `${LESSON}/ru.md`,
      /frontmatter/,
    ],
    [
      'пустой текст',
      () => write(`${LESSON}/ru.md`, '---\ntitle: A\n---\n'),
      `${LESSON}/ru.md`,
      /empty/,
    ],
    [
      'две подсказки',
      () =>
        write(
          `${SUM}/en.md`,
          '---\ntitle: A\nhints:\n  - one\n  - two\n---\nText\n',
        ),
      `${SUM}/en.md`,
      /^hints/,
    ],
    [
      'нет картинки',
      () => rmSync(at(`${LESSON}/assets/flow.svg`)),
      `${LESSON}/ru.md`,
      /no such image/,
    ],
    [
      'неизвестный курс в направлении',
      () => replace('tracks/frontend.yaml', 'courses: []', 'courses: [nope]'),
      'tracks/frontend.yaml',
      /no course "nope"/,
    ],
    [
      'нет папки с курсами',
      () => rmSync(at('courses'), { recursive: true }),
      'courses',
      /missing/,
    ],
  ];

  it.each(cases)('отклоняет: %s', (_name, breakIt, file, message) => {
    breakIt();
    let error: unknown;
    try {
      readContentPackage(root);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ContentValidationError);
    expect((error as ContentValidationError).errors).toContainEqual({
      file,
      message: expect.stringMatching(message) as string,
    });
  });

  describe('задание на SQL', () => {
    beforeEach(() => {
      write(`${SUM}/exercise.yaml`, 'runtime: sql\n');
      write(`${SUM}/starter.sql`, '');
      write(`${SUM}/solution.sql`, 'SELECT 1;\n');
    });

    it('читает файлы .sql', () => {
      rmSync(at(`${SUM}/starter.js`));
      rmSync(at(`${SUM}/solution.js`));
      const [course] = readContentPackage(root).courses;
      const exercise = course.modules[0].lessons[1].exercises[1];
      expect(exercise.code).toMatchObject({
        runtime: 'SQL',
        starterCode: '',
        solution: 'SELECT 1;\n',
      });
    });

    it('файлы .js в нём лишние', () => {
      expect(() => readContentPackage(root)).toThrow(/starter\.js/);
    });
  });

  it('в задании на Python все файлы .py, тесты тоже', () => {
    rmSync(at(SUM), { recursive: true });
    cpSync(at(`${EXERCISES}/01-hello`), at(SUM), { recursive: true });
    for (const name of ['starter', 'solution', 'tests']) {
      rmSync(at(`${SUM}/${name}.js`));
      write(`${SUM}/${name}.py`, `# ${name}\n`);
    }
    write(`${SUM}/exercise.yaml`, 'runtime: python\n');
    const [course] = readContentPackage(root).courses;
    expect(course.modules[0].lessons[1].exercises[1].code).toEqual({
      runtime: 'PYTHON',
      starterCode: '# starter\n',
      solution: '# solution\n',
      tests: '# tests\n',
    });
  });

  it('в текстовом задании листы .txt, а тесты на JavaScript', () => {
    rmSync(at(`${SUM}/starter.js`));
    rmSync(at(`${SUM}/solution.js`));
    write(`${SUM}/exercise.yaml`, 'runtime: text\n');
    write(`${SUM}/starter.txt`, 'I {} a student.\n');
    write(`${SUM}/solution.txt`, 'I {am} a student.\n');
    const [course] = readContentPackage(root).courses;
    expect(course.modules[0].lessons[1].exercises[1].code).toMatchObject({
      runtime: 'TEXT',
      starterCode: 'I {} a student.\n',
      solution: 'I {am} a student.\n',
    });
  });

  it('собирает все ошибки сразу', () => {
    write(`${LESSON}/lesson.yaml`, 'a: [1');
    rmSync(at(`${SUM}/tests.js`));
    expect(() => readContentPackage(root)).toThrow(/lesson\.yaml[^]*tests\.js/);
  });
});
