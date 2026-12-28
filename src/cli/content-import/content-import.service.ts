import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import type {
  Locale,
  Prisma,
  TranslationStatus,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import {
  type CourseContent,
  type ExerciseContent,
  type LessonContent,
  type ModuleContent,
  readContentPackage,
  type TrackContent,
  type Translations,
} from './content-files';
import { contentHash, decide, statusAfterImport } from './content-import.rules';
import { ImportReport } from './import-report';

export interface ImportOptions {
  /** Only this course; tracks are left alone. */
  course?: string;
  dryRun?: boolean;
  /** Overwrite published content. */
  force?: boolean;
}

type Tx = Prisma.TransactionClient;

interface Context {
  tx: Tx;
  report: ImportReport;
  force: boolean;
  dryRun: boolean;
}

interface StoredTranslation {
  locale: Locale;
  status: TranslationStatus;
  contentHash: string | null;
}

const TRANSACTION = { maxWait: 10_000, timeout: 120_000 };
const storedTranslation = {
  select: { locale: true, status: true, contentHash: true },
} as const;

/** Thrown to roll a transaction back after a dry run. */
class DryRunRollback extends Error {}

export class UnknownCourseError extends Error {
  constructor(slug: string, known: string[]) {
    super(`No course "${slug}" in the files. Found: ${known.join(', ')}`);
  }
}

// docs/ARCHITECTURE-BACKEND.md, section 10.
@Injectable()
export class ContentImportService {
  private readonly mediaDir: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.mediaDir = path.resolve(config.get('MEDIA_DIR', { infer: true }));
  }

  async import(
    root: string,
    options: ImportOptions = {},
  ): Promise<ImportReport> {
    // The whole package is checked first: an error anywhere means nothing is written.
    const content = readContentPackage(root);
    const courses = content.courses.filter((course) =>
      options.course ? course.slug === options.course : !course.isService,
    );
    if (options.course && courses.length === 0) {
      throw new UnknownCourseError(
        options.course,
        content.courses.map((course) => course.slug),
      );
    }

    const report = new ImportReport();
    for (const course of courses) {
      await this.transaction(report, options, (ctx) =>
        this.importCourse(ctx, course),
      );
    }
    if (!options.course) {
      await this.transaction(report, options, async (ctx) => {
        for (const track of content.tracks) await this.importTrack(ctx, track);
        await this.reportOrphanRoots(
          ctx,
          content.courses.map((course) => course.slug),
          content.tracks.map((track) => track.slug),
        );
      });
    }
    return report;
  }

  private async transaction(
    report: ImportReport,
    options: ImportOptions,
    work: (ctx: Context) => Promise<void>,
  ): Promise<void> {
    const { force = false, dryRun = false } = options;
    try {
      await this.prisma.$transaction(async (tx) => {
        // Two imports at once would both see "not in the database yet".
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('content-import'))`;
        await work({ tx, report, force, dryRun });
        if (dryRun) throw new DryRunRollback();
      }, TRANSACTION);
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
    }
  }

  // ---------- entities ----------

  private async importCourse(ctx: Context, course: CourseContent) {
    const { tx, report, force } = ctx;
    const existing = await tx.course.findUnique({
      where: { slug: course.slug },
      include: { translations: storedTranslation },
    });
    const { level, access, price } = course;
    let courseId: string;
    if (existing) {
      courseId = existing.id;
      await this.updateFields(
        report,
        course.slug,
        existing,
        { level },
        (data) => tx.course.update({ where: { id: courseId }, data }),
      );
      // Prices are set in the admin panel too, so a live course keeps its price without --force.
      const pricing = { access, price };
      if (existing.isPublished && !force && differs(existing, pricing)) {
        report.add('protected', `${course.slug} (access and price)`);
      } else {
        await this.updateFields(
          report,
          `${course.slug} (access and price)`,
          existing,
          pricing,
          (data) => tx.course.update({ where: { id: courseId }, data }),
        );
      }
    } else {
      const created = await tx.course.create({
        data: { slug: course.slug, level, access, price },
      });
      courseId = created.id;
      report.add('created', course.slug);
    }

    await this.importTranslations(
      ctx,
      course.slug,
      course.translations,
      existing?.translations,
      (locale, data) =>
        tx.courseTranslation.upsert({
          where: { courseId_locale: { courseId, locale } },
          create: { courseId, locale, ...data },
          update: data,
        }),
    );

    for (const module of course.modules) {
      await this.importModule(
        ctx,
        { id: courseId, isPublished: existing?.isPublished ?? false },
        course.slug,
        module,
      );
    }
    await this.reportCourseOrphans(ctx, courseId, course);
  }

  private async importModule(
    ctx: Context,
    course: { id: string; isPublished: boolean },
    courseSlug: string,
    module: ModuleContent,
  ) {
    const { tx, report } = ctx;
    const label = `${courseSlug}/${module.slug}`;
    const { slug, position } = module;
    const existing = await tx.module.findUnique({
      where: { courseId_slug: { courseId: course.id, slug } },
      include: { translations: storedTranslation },
    });
    let moduleId: string;
    if (existing) {
      moduleId = existing.id;
      await this.updateFields(report, label, existing, { position }, (data) =>
        tx.module.update({ where: { id: moduleId }, data }),
      );
    } else {
      const created = await tx.module.create({
        data: { courseId: course.id, slug, position },
      });
      moduleId = created.id;
      report.add('created', label);
    }

    await this.importTranslations(
      ctx,
      label,
      module.translations,
      existing?.translations,
      (locale, data) =>
        tx.moduleTranslation.upsert({
          where: { moduleId_locale: { moduleId, locale } },
          create: { moduleId, locale, ...data },
          update: data,
        }),
    );

    for (const lesson of module.lessons) {
      await this.importLesson(ctx, course, moduleId, label, lesson);
    }
  }

  private async importLesson(
    ctx: Context,
    course: { id: string; isPublished: boolean },
    moduleId: string,
    moduleLabel: string,
    lesson: LessonContent,
  ) {
    const { tx, report, force } = ctx;
    const label = `${moduleLabel}/${lesson.slug}`;
    const { slug, position, minutes, isPreview } = lesson;
    // By course and slug, not by module: a lesson moved to another module keeps the progress.
    const existing = await tx.lesson.findUnique({
      where: { courseId_slug: { courseId: course.id, slug } },
      include: { translations: storedTranslation },
    });
    let lessonId: string;
    if (existing) {
      lessonId = existing.id;
      const update = (data: Prisma.LessonUncheckedUpdateInput) =>
        tx.lesson.update({ where: { id: lessonId }, data });
      await this.updateFields(
        report,
        label,
        existing,
        { moduleId, position, minutes },
        update,
      );
      // `isPreview` decides who can read a paid lesson, so it is protected like the price.
      if (existing.isPreview !== isPreview) {
        if (course.isPublished && !force) {
          report.add('protected', `${label} (isPreview)`);
        } else {
          await update({ isPreview });
          report.add('updated', `${label} (isPreview)`);
        }
      }
    } else {
      const created = await tx.lesson.create({
        data: {
          courseId: course.id,
          moduleId,
          slug,
          position,
          minutes,
          isPreview,
        },
      });
      lessonId = created.id;
      report.add('created', label);
    }

    const written = await this.importTranslations(
      ctx,
      label,
      lesson.translations,
      existing?.translations,
      (locale, data) =>
        tx.lessonTranslation.upsert({
          where: { lessonId_locale: { lessonId, locale } },
          create: { lessonId, locale, ...data },
          update: data,
        }),
    );
    // Before the commit: a text must never point to a picture that is not there yet.
    if (!ctx.dryRun) {
      const bodies = written.map((translation) => translation.body);
      await this.copyMedia(lesson, bodies);
    }

    for (const exercise of lesson.exercises) {
      await this.importExercise(ctx, lessonId, label, exercise);
    }
  }

  private async importExercise(
    ctx: Context,
    lessonId: string,
    lessonLabel: string,
    exercise: ExerciseContent,
  ) {
    const { tx, report, force } = ctx;
    const label = `${lessonLabel}/${exercise.slug}`;
    const { slug, position, code } = exercise;
    // JS exercises were imported before there were runtimes: their hashes must stay the same.
    const hash = contentHash({
      ...code,
      runtime: code.runtime === 'JS' ? undefined : code.runtime,
    });
    const existing = await tx.exercise.findUnique({
      where: { lessonId_slug: { lessonId, slug } },
      include: { translations: storedTranslation },
    });
    let exerciseId: string;
    if (existing) {
      exerciseId = existing.id;
      await this.updateFields(report, label, existing, { position }, (data) =>
        tx.exercise.update({ where: { id: exerciseId }, data }),
      );
      // Code is one for all languages: it is live as soon as any translation is.
      const isPublished = existing.translations.some(
        (translation) => translation.status === 'PUBLISHED',
      );
      const decision = decide(
        { contentHash: existing.contentHash, isPublished },
        hash,
        force,
      );
      if (decision === 'updated') {
        await tx.exercise.update({
          where: { id: exerciseId },
          data: { ...code, contentHash: hash },
        });
      }
      report.add(decision, `${label} (code)`);
    } else {
      const created = await tx.exercise.create({
        data: { lessonId, slug, position, ...code, contentHash: hash },
      });
      exerciseId = created.id;
      report.add('created', label);
    }

    await this.importTranslations(
      ctx,
      label,
      exercise.translations,
      existing?.translations,
      (locale, data) =>
        tx.exerciseTranslation.upsert({
          where: { exerciseId_locale: { exerciseId, locale } },
          create: { exerciseId, locale, ...data },
          update: data,
        }),
    );
  }

  private async importTrack(ctx: Context, track: TrackContent) {
    const { tx, report } = ctx;
    const label = `track ${track.slug}`;
    const { slug, icon, position } = track;
    const existing = await tx.track.findUnique({
      where: { slug },
      include: {
        translations: storedTranslation,
        courses: { include: { course: { select: { slug: true } } } },
      },
    });
    let trackId: string;
    if (existing) {
      trackId = existing.id;
      await this.updateFields(
        report,
        label,
        existing,
        { icon, position },
        (data) => tx.track.update({ where: { id: trackId }, data }),
      );
    } else {
      trackId = (await tx.track.create({ data: { slug, icon, position } })).id;
      report.add('created', label);
    }

    await this.importTranslations(
      ctx,
      label,
      track.translations,
      existing?.translations,
      (locale, data) =>
        tx.trackTranslation.upsert({
          where: { trackId_locale: { trackId, locale } },
          create: { trackId, locale, ...data },
          update: data,
        }),
    );

    const courses = await tx.course.findMany({
      where: { slug: { in: track.courses } },
      select: { id: true, slug: true },
    });
    const links = new Map(
      existing?.courses.map((link) => [link.course.slug, link.position]),
    );
    for (const [index, courseSlug] of track.courses.entries()) {
      const linkLabel = `${label} → ${courseSlug}`;
      const coursePosition = index + 1;
      const current = links.get(courseSlug);
      if (current === coursePosition) {
        report.add('unchanged', linkLabel);
        continue;
      }
      report.add(current === undefined ? 'created' : 'updated', linkLabel);
      const courseId = courses.find((course) => course.slug === courseSlug)?.id;
      // Only in a dry run: the new course was rolled back together with its transaction.
      if (!courseId) continue;
      await tx.trackCourse.upsert({
        where: { trackId_courseId: { trackId, courseId } },
        create: { trackId, courseId, position: coursePosition },
        update: { position: coursePosition },
      });
    }
    for (const courseSlug of links.keys()) {
      if (!track.courses.includes(courseSlug)) {
        report.orphans.push(`${label} → ${courseSlug}`);
      }
    }
  }

  // ---------- shared steps ----------

  /** Writes only the fields that differ, so a repeated import does not touch `updatedAt`. */
  private async updateFields<F extends object>(
    report: ImportReport,
    label: string,
    existing: Record<keyof F, unknown>,
    fields: F,
    update: (data: F) => Promise<unknown>,
  ): Promise<void> {
    const changed = differs(existing, fields);
    if (changed) await update(fields);
    report.add(changed ? 'updated' : 'unchanged', label);
  }

  /** Returns the translations that were written. */
  private async importTranslations<T extends object>(
    { report, force }: Context,
    label: string,
    translations: Translations<T>,
    stored: StoredTranslation[] = [],
    write: (
      locale: Locale,
      data: T & { status: TranslationStatus; contentHash: string },
    ) => Promise<unknown>,
  ): Promise<T[]> {
    const written: T[] = [];
    for (const locale of Object.keys(translations) as Locale[]) {
      const content = translations[locale];
      if (!content) continue;
      const hash = contentHash(content);
      const row = stored.find((item) => item.locale === locale);
      const decision = decide(
        row
          ? {
              contentHash: row.contentHash,
              isPublished: row.status === 'PUBLISHED',
            }
          : null,
        hash,
        force,
      );
      report.add(decision, `${label} (${locale})`);
      if (decision !== 'created' && decision !== 'updated') continue;
      const status = statusAfterImport(row?.status ?? null);
      await write(locale, { ...content, status, contentHash: hash });
      written.push(content);
    }
    for (const row of stored) {
      if (!translations[row.locale]) {
        report.orphans.push(`${label} (${row.locale})`);
      }
    }
    return written;
  }

  private async copyMedia(
    lesson: LessonContent,
    bodies: string[],
  ): Promise<void> {
    for (const file of lesson.media) {
      if (!bodies.some((body) => body.includes(`/media/${file.path}`))) {
        continue;
      }
      const target = path.join(this.mediaDir, ...file.path.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }
  }

  // ---------- orphans ----------

  private async reportCourseOrphans(
    { tx, report }: Context,
    courseId: string,
    course: CourseContent,
  ) {
    const modules = new Set(course.modules.map((module) => module.slug));
    const lessons = new Map(
      course.modules
        .flatMap((module) => module.lessons)
        .map((lesson) => [
          lesson.slug,
          new Set(lesson.exercises.map((exercise) => exercise.slug)),
        ]),
    );
    const storedModules = await tx.module.findMany({
      where: { courseId },
      select: { slug: true },
      orderBy: { position: 'asc' },
    });
    for (const { slug } of storedModules) {
      if (!modules.has(slug)) report.orphans.push(`${course.slug}/${slug}`);
    }
    const storedLessons = await tx.lesson.findMany({
      where: { courseId },
      select: {
        slug: true,
        module: { select: { slug: true } },
        exercises: { select: { slug: true }, orderBy: { position: 'asc' } },
      },
      orderBy: [{ module: { position: 'asc' } }, { position: 'asc' }],
    });
    for (const lesson of storedLessons) {
      const label = `${course.slug}/${lesson.module.slug}/${lesson.slug}`;
      const exercises = lessons.get(lesson.slug);
      if (!exercises) {
        report.orphans.push(label);
        continue;
      }
      for (const { slug } of lesson.exercises) {
        if (!exercises.has(slug)) report.orphans.push(`${label}/${slug}`);
      }
    }
  }

  private async reportOrphanRoots(
    { tx, report }: Context,
    courses: string[],
    tracks: string[],
  ) {
    const query = { select: { slug: true }, orderBy: { slug: 'asc' } } as const;
    for (const { slug } of await tx.course.findMany({
      where: { slug: { notIn: courses } },
      ...query,
    })) {
      report.orphans.push(slug);
    }
    for (const { slug } of await tx.track.findMany({
      where: { slug: { notIn: tracks } },
      ...query,
    })) {
      report.orphans.push(`track ${slug}`);
    }
  }
}

function differs<F extends object>(
  existing: Record<keyof F, unknown>,
  fields: F,
): boolean {
  return (Object.keys(fields) as (keyof F)[]).some(
    (key) => existing[key] !== fields[key],
  );
}
