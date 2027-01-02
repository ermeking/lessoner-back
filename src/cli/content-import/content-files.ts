import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { z } from 'zod';
import type { Locale, Runtime } from '../../generated/prisma/client.js';
import { SLUG_MAX } from '../../modules/admin-content/dto/fields';
import { mediaFileName, rewriteAssetLinks } from './content-import.rules';
import {
  courseSchema,
  exerciseFrontmatter,
  exerciseSchema,
  lessonFrontmatter,
  lessonSchema,
  moduleSchema,
  trackSchema,
} from './content.schemas';

export type Translations<T> = Partial<Record<Locale, T>>;

export interface ExerciseContent {
  slug: string;
  position: number;
  code: {
    runtime: Runtime;
    starterCode: string;
    solution: string;
    tests: string;
  };
  translations: Translations<{
    title: string;
    statement: string;
    hints: string[];
  }>;
}

export interface MediaFile {
  /** Path inside MEDIA_DIR, with forward slashes; `/media/<path>` is its address. */
  path: string;
  content: Buffer;
}

export interface LessonContent {
  slug: string;
  position: number;
  isPreview: boolean;
  minutes: number;
  translations: Translations<{ title: string; body: string }>;
  media: MediaFile[];
  exercises: ExerciseContent[];
}

export interface ModuleContent {
  slug: string;
  position: number;
  translations: Translations<{ title: string }>;
  lessons: LessonContent[];
}

export type CourseContent = z.infer<typeof courseSchema> & {
  /** `courses/_example`: a sample for authors, imported only when it is named. */
  isService: boolean;
  modules: ModuleContent[];
};

export type TrackContent = z.infer<typeof trackSchema>;

export interface ContentPackage {
  tracks: TrackContent[];
  courses: CourseContent[];
}

export interface ContentError {
  file: string;
  message: string;
}

export class ContentValidationError extends Error {
  constructor(readonly errors: ContentError[]) {
    super(
      errors.map(({ file, message }) => `${file}: ${message}`).join('\n') ||
        'Invalid content',
    );
    this.name = 'ContentValidationError';
  }
}

const LOCALES: Locale[] = ['ru', 'ky', 'en'];
/** By `runtime` of `exercise.yaml`. SQL and text are checked by tests in JavaScript, Python by tests in Python. */
const RUNTIMES = {
  js: { runtime: 'JS', extension: 'js', tests: 'tests.js' },
  sql: { runtime: 'SQL', extension: 'sql', tests: 'tests.js' },
  python: { runtime: 'PYTHON', extension: 'py', tests: 'tests.py' },
  text: { runtime: 'TEXT', extension: 'txt', tests: 'tests.js' },
} as const satisfies Record<
  string,
  { runtime: Runtime; extension: string; tests: string }
>;
const LOCALE_FILES = LOCALES.map((locale) => `${locale}.md`);
const NUMBERED = /^(\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const IMAGE = /^[\w.-]+\.(?:png|jpe?g|webp|gif|svg)$/i;
const LESSON_MAX = 50_000;
const STATEMENT_MAX = 20_000;
const CODE_MAX = 20_000;

interface NumberedDir {
  dir: string;
  slug: string;
  position: number;
}

/**
 * Reads the whole package and checks it by docs/CONTENT-FORMAT-SHARED.md. All the problems are
 * collected before throwing, so the author sees the full list at once.
 *
 * Not repeated here, because `npm run check` in edu-content does it: running solutions against tests
 * and the list of allowed Markdown elements (the site sanitizes them anyway).
 */
export function readContentPackage(root: string): ContentPackage {
  return new ContentReader(path.resolve(root)).read();
}

class ContentReader {
  private readonly errors: ContentError[] = [];

  constructor(private readonly root: string) {}

  read(): ContentPackage {
    const coursesDir = path.join(this.root, 'courses');
    const tracksDir = path.join(this.root, 'tracks');
    for (const dir of [coursesDir, tracksDir]) {
      if (!isDirectory(dir)) this.report(dir, 'folder is missing');
    }
    if (this.errors.length > 0) throw new ContentValidationError(this.errors);

    const courses: CourseContent[] = [];
    for (const name of list(coursesDir)) {
      const dir = path.join(coursesDir, name);
      if (!isDirectory(dir)) this.report(dir, 'unexpected file');
      else {
        const course = this.readCourse(dir);
        if (course) courses.push(course);
      }
    }

    // Folder names, not parsed courses: a broken course must not add "no course" errors on top.
    const known = new Set(
      list(coursesDir).filter((name) => !name.startsWith('_')),
    );
    const tracks: TrackContent[] = [];
    for (const name of list(tracksDir)) {
      const file = path.join(tracksDir, name);
      if (!name.endsWith('.yaml')) {
        this.report(file, 'unexpected file or folder');
        continue;
      }
      const track = this.readTrack(file, known);
      if (track) tracks.push(track);
    }

    if (this.errors.length > 0) throw new ContentValidationError(this.errors);
    return { tracks, courses };
  }

  private report(file: string, message: string): void {
    const relative = path.relative(this.root, file).split(path.sep).join('/');
    this.errors.push({ file: relative || '.', message });
  }

  // ---------- entities ----------

  private readTrack(file: string, courses: Set<string>): TrackContent | null {
    const track = this.readYaml(file, trackSchema);
    if (!track) return null;
    const slug = path.basename(file, '.yaml');
    if (track.slug !== slug) this.report(file, `slug must be "${slug}"`);
    track.courses.forEach((course, index) => {
      if (!courses.has(course)) this.report(file, `no course "${course}"`);
      if (track.courses.indexOf(course) !== index) {
        this.report(file, `course "${course}" is repeated`);
      }
    });
    return track;
  }

  private readCourse(dir: string): CourseContent | null {
    const folder = path.basename(dir);
    const slug = folder.replace(/^_/, '');
    this.checkEntries(dir, ['course.yaml'], [], true);
    const file = path.join(dir, 'course.yaml');
    const course = this.readYaml(file, courseSchema);
    if (course && course.slug !== slug) {
      this.report(file, `slug must be "${slug}", like the folder`);
    }

    const lessonDirs = new Map<string, string>();
    const modules = this.numberedDirs(dir).map((entry) =>
      this.readModule(entry, slug, lessonDirs),
    );
    if (modules.length === 0) this.report(dir, 'course has no modules');
    if (!course) return null;
    return { ...course, isService: folder.startsWith('_'), modules };
  }

  private readModule(
    { dir, slug, position }: NumberedDir,
    courseSlug: string,
    lessonDirs: Map<string, string>,
  ): ModuleContent {
    this.checkEntries(dir, ['module.yaml'], [], true);
    const data = this.readYaml(path.join(dir, 'module.yaml'), moduleSchema);
    const lessons = this.numberedDirs(dir);
    if (lessons.length === 0) this.report(dir, 'module has no lessons');
    for (const lesson of lessons) {
      // The slug is a part of the lesson URL, so it is unique in the whole course.
      const other = lessonDirs.get(lesson.slug);
      if (other && path.dirname(other) !== dir) {
        this.report(lesson.dir, 'slug is already used in this course');
      }
      lessonDirs.set(lesson.slug, lesson.dir);
    }
    return {
      slug,
      position,
      translations: data?.translations ?? {},
      lessons: lessons.map((lesson) => this.readLesson(lesson, courseSlug)),
    };
  }

  private readLesson(
    { dir, slug, position }: NumberedDir,
    courseSlug: string,
  ): LessonContent {
    const names = this.checkEntries(
      dir,
      ['lesson.yaml', 'ru.md'],
      [...LOCALE_FILES, 'assets', 'exercises'],
    );
    const data = this.readYaml(path.join(dir, 'lesson.yaml'), lessonSchema);

    const media = new Map<string, MediaFile>();
    if (names.includes('assets')) {
      for (const name of list(path.join(dir, 'assets'))) {
        const file = path.join(dir, 'assets', name);
        if (!IMAGE.test(name) || isDirectory(file)) {
          this.report(file, 'not an image');
          continue;
        }
        const content = readFileSync(file);
        media.set(name, {
          path: `${courseSlug}/${slug}/${mediaFileName(name, content)}`,
          content,
        });
      }
    }

    const translations: LessonContent['translations'] = {};
    for (const locale of LOCALES) {
      const file = path.join(dir, `${locale}.md`);
      const text = this.readMarkdown(file, lessonFrontmatter, LESSON_MAX);
      if (!text) continue;
      translations[locale] = {
        title: text.data.title,
        body: rewriteAssetLinks(text.body, (name) => {
          const image = media.get(name);
          if (image) return `/media/${image.path}`;
          this.report(file, `no such image: ./assets/${name}`);
          return null;
        }),
      };
    }

    const exercisesDir = path.join(dir, 'exercises');
    let exercises: ExerciseContent[] = [];
    if (names.includes('exercises')) {
      this.checkEntries(exercisesDir, [], [], true);
      exercises = this.numberedDirs(exercisesDir).map((entry) =>
        this.readExercise(entry),
      );
    }
    return {
      slug,
      position,
      isPreview: data?.isPreview ?? false,
      minutes: data?.minutes ?? 0,
      translations,
      media: [...media.values()],
      exercises,
    };
  }

  private readExercise({ dir, slug, position }: NumberedDir): ExerciseContent {
    const settings = this.readYaml(
      path.join(dir, 'exercise.yaml'),
      exerciseSchema,
    );
    const { runtime, extension, tests } = RUNTIMES[settings?.runtime ?? 'js'];
    const starter = `starter.${extension}`;
    const solution = `solution.${extension}`;
    this.checkEntries(
      dir,
      ['exercise.yaml', starter, solution, tests, 'ru.md'],
      LOCALE_FILES,
    );
    const translations: ExerciseContent['translations'] = {};
    for (const locale of LOCALES) {
      const file = path.join(dir, `${locale}.md`);
      const text = this.readMarkdown(file, exerciseFrontmatter, STATEMENT_MAX);
      if (text) translations[locale] = { ...text.data, statement: text.body };
    }
    return {
      slug,
      position,
      code: {
        runtime,
        starterCode: this.readCode(path.join(dir, starter), true),
        solution: this.readCode(path.join(dir, solution)),
        tests: this.readCode(path.join(dir, tests)),
      },
      translations,
    };
  }

  // ---------- files ----------

  /** Reports missing and unexpected entries; returns the names that exist. */
  private checkEntries(
    dir: string,
    required: string[],
    optional: string[],
    allowFolders = false,
  ): string[] {
    if (!isDirectory(dir)) {
      this.report(dir, 'must be a folder');
      return [];
    }
    const names = list(dir);
    for (const name of required) {
      if (!names.includes(name)) {
        this.report(path.join(dir, name), 'file is missing');
      }
    }
    for (const name of names) {
      if (required.includes(name) || optional.includes(name)) continue;
      if (allowFolders && isDirectory(path.join(dir, name))) continue;
      this.report(path.join(dir, name), 'unexpected file or folder');
    }
    return names;
  }

  private numberedDirs(dir: string): NumberedDir[] {
    const result: NumberedDir[] = [];
    if (!isDirectory(dir)) return result;
    for (const name of list(dir)) {
      const full = path.join(dir, name);
      if (!isDirectory(full)) continue;
      const match = NUMBERED.exec(name);
      if (!match || match[2].length > SLUG_MAX) {
        this.report(full, 'folder name must look like 01-some-slug');
        continue;
      }
      const position = Number(match[1]);
      const slug = match[2];
      if (result.some((other) => other.position === position)) {
        this.report(full, `number ${match[1]} is already used`);
      }
      if (result.some((other) => other.slug === slug)) {
        this.report(full, `slug "${slug}" is already used`);
      }
      result.push({ dir: full, slug, position });
    }
    return result;
  }

  private parse<T>(file: string, schema: z.ZodType<T>, yaml: string): T | null {
    let data: unknown;
    try {
      data = parseYaml(yaml);
    } catch (error) {
      this.report(file, `invalid YAML: ${String(error).split('\n')[0]}`);
      return null;
    }
    const result = schema.safeParse(data);
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      const where = issue.path.join('.');
      this.report(file, where ? `${where}: ${issue.message}` : issue.message);
    }
    return null;
  }

  private readYaml<T>(file: string, schema: z.ZodType<T>): T | null {
    // A missing file is already reported by checkEntries.
    return existsSync(file) ? this.parse(file, schema, readText(file)) : null;
  }

  private readMarkdown<T>(
    file: string,
    schema: z.ZodType<T>,
    max: number,
  ): { data: T; body: string } | null {
    if (!existsSync(file)) return null;
    const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(
      readText(file),
    );
    if (!match) {
      this.report(file, 'must start with frontmatter between "---" lines');
      return null;
    }
    const body = match[2].trim();
    if (body === '') this.report(file, 'text is empty');
    if (body.length > max) {
      this.report(file, `text is longer than ${max} characters`);
    }
    const data = this.parse(file, schema, match[1]);
    return data && { data, body };
  }

  private readCode(file: string, allowEmpty = false): string {
    if (!existsSync(file)) return '';
    const code = readText(file);
    if (!allowEmpty && code.trim() === '') this.report(file, 'file is empty');
    if (code.length > CODE_MAX) {
      this.report(file, `longer than ${CODE_MAX} characters`);
    }
    return code;
  }
}

function list(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name !== '.DS_Store')
    .sort();
}

function isDirectory(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function readText(file: string): string {
  return readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
}
