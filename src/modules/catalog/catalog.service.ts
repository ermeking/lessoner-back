import { HttpStatus, Injectable } from '@nestjs/common';
import type { Locale } from '../../generated/prisma/client.js';
import { AppException } from '../../common/app-exception';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCode } from '../../common/error-codes';
import { pickTranslation, translationWhere } from '../../common/translations';
import { canReadLesson, orderCourseLessons } from '../access/access.rules';
import { AccessService } from '../access/access.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CourseCardDto,
  CourseDetailDto,
  LessonDetailDto,
  SitemapDto,
  TrackDetailDto,
  TrackSummaryDto,
} from './dto/catalog-response.dto';
import {
  toCourseCard,
  toExercise,
  toLessonLink,
  toTrackSummary,
  VisibleLesson,
} from './catalog.mappers';

const notFound = () =>
  new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);

@Injectable()
export class CatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async listTracks(locale: Locale): Promise<TrackSummaryDto[]> {
    const tracks = await this.prisma.track.findMany({
      where: { isPublished: true },
      orderBy: { position: 'asc' },
      select: {
        slug: true,
        icon: true,
        translations: { where: translationWhere(locale) },
      },
    });
    return tracks.flatMap((track) => {
      const picked = pickTranslation(track.translations, locale);
      return picked ? [toTrackSummary(track, picked)] : [];
    });
  }

  async getTrack(slug: string, locale: Locale): Promise<TrackDetailDto> {
    const track = await this.prisma.track.findFirst({
      where: { slug, isPublished: true },
      select: {
        slug: true,
        icon: true,
        translations: { where: translationWhere(locale) },
        courses: {
          orderBy: { position: 'asc' },
          select: { course: { select: this.courseCardSelect(locale) } },
        },
      },
    });
    const picked = track && pickTranslation(track.translations, locale);
    if (!track || !picked) throw notFound();

    const courses: CourseCardDto[] = track.courses.flatMap(({ course }) => {
      if (!course.isPublished) return [];
      const card = pickTranslation(course.translations, locale);
      return card ? [toCourseCard(course, card, course._count.lessons)] : [];
    });

    return { ...toTrackSummary(track, picked), courses };
  }

  async getCourse(
    slug: string,
    locale: Locale,
    user: AuthUser | null,
  ): Promise<CourseDetailDto> {
    const outline = await this.loadCourseOutline(slug, locale);
    const access = await this.access.getCourseAccess(user, outline.course);
    const states = await this.access.getLessonStates(
      user,
      access,
      outline.lessons,
    );

    return {
      ...toCourseCard(outline.course, outline.picked, outline.lessons.length),
      description: outline.picked.translation.description,
      hasAccess: access.hasAccess,
      modules: outline.modules.map((module) => ({
        slug: module.slug,
        title: module.title,
        isFallback: module.isFallback,
        lessons: module.lessons.map((lesson) => ({
          id: lesson.id,
          slug: lesson.slug,
          title: lesson.title,
          minutes: lesson.minutes,
          isPreview: lesson.isPreview,
          isFallback: lesson.isFallback,
          state: states?.get(lesson.id) ?? null,
        })),
      })),
    };
  }

  async getLesson(
    courseSlug: string,
    lessonSlug: string,
    locale: Locale,
    user: AuthUser | null,
  ): Promise<LessonDetailDto> {
    const outline = await this.loadCourseOutline(courseSlug, locale);
    const index = outline.lessons.findIndex((l) => l.slug === lessonSlug);
    if (index === -1) throw notFound();
    const lesson = outline.lessons[index];

    const access = await this.access.getCourseAccess(user, outline.course);
    if (!canReadLesson({ ...access, isPreview: lesson.isPreview })) {
      throw new AppException(
        ErrorCode.COURSE_NOT_PURCHASED,
        HttpStatus.FORBIDDEN,
      );
    }
    const states = await this.access.getLessonStates(
      user,
      access,
      outline.lessons,
    );

    const full = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: lesson.id },
      select: {
        translations: { where: translationWhere(locale) },
        exercises: {
          orderBy: { position: 'asc' },
          // `solution` is never selected here: it is not public (DOMAIN 5.3.5).
          select: {
            id: true,
            slug: true,
            runtime: true,
            starterCode: true,
            tests: true,
            translations: { where: translationWhere(locale) },
          },
        },
      },
    });
    const body = pickTranslation(full.translations, locale);
    if (!body) throw notFound();

    const lessonModule = outline.modules.find((m) => m.id === lesson.moduleId)!;
    const prev = outline.lessons[index - 1];
    const next = outline.lessons[index + 1];

    return {
      id: lesson.id,
      slug: lesson.slug,
      title: body.translation.title,
      body: body.translation.body,
      isFallback: body.isFallback,
      minutes: lesson.minutes,
      isPreview: lesson.isPreview,
      state: states?.get(lesson.id) ?? null,
      course: {
        slug: outline.course.slug,
        title: outline.picked.translation.title,
      },
      module: { slug: lessonModule.slug, title: lessonModule.title },
      prev: prev ? toLessonLink(prev) : null,
      next: next ? toLessonLink(next) : null,
      exercises: full.exercises.flatMap((exercise) => {
        const picked = pickTranslation(exercise.translations, locale);
        return picked ? [toExercise(exercise, picked)] : [];
      }),
    };
  }

  async getSitemap(): Promise<SitemapDto> {
    const tracks = await this.listTracks('ru');
    const courses = await this.prisma.course.findMany({
      where: { isPublished: true },
      orderBy: { slug: 'asc' },
      select: { slug: true },
    });

    const result: SitemapDto['courses'] = [];
    for (const { slug } of courses) {
      const outline = await this.loadCourseOutline(slug, 'ru').catch(
        () => null,
      );
      if (!outline) continue;
      const isFreeCourse = outline.course.access === 'FREE';
      result.push({
        slug,
        lessons: outline.lessons
          .filter((l) =>
            canReadLesson({
              isFreeCourse,
              hasGrant: false,
              isPreview: l.isPreview,
            }),
          )
          .map((l) => l.slug),
      });
    }
    return { tracks: tracks.map((t) => t.slug), courses: result };
  }

  private courseCardSelect(locale: Locale) {
    const visible = { some: translationWhere(locale) };
    return {
      id: true,
      slug: true,
      level: true,
      access: true,
      price: true,
      currency: true,
      coverUrl: true,
      isPublished: true,
      translations: { where: translationWhere(locale) },
      _count: {
        select: {
          lessons: {
            where: { translations: visible, module: { translations: visible } },
          },
        },
      },
    } as const;
  }

  /**
   * A published course with its visible modules and lessons in course order.
   * Modules and lessons without a usable translation are hidden (DOMAIN 3),
   * so they neither show up nor block the order of the lessons around them.
   */
  private async loadCourseOutline(slug: string, locale: Locale) {
    const course = await this.prisma.course.findFirst({
      where: { slug, isPublished: true },
      select: {
        ...this.courseCardSelect(locale),
        modules: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            slug: true,
            position: true,
            translations: {
              where: translationWhere(locale),
              select: { locale: true, status: true, title: true },
            },
            lessons: {
              orderBy: { position: 'asc' },
              select: {
                id: true,
                slug: true,
                position: true,
                minutes: true,
                isPreview: true,
                moduleId: true,
                translations: {
                  where: translationWhere(locale),
                  select: { locale: true, status: true, title: true },
                },
              },
            },
          },
        },
      },
    });
    const picked = course && pickTranslation(course.translations, locale);
    if (!course || !picked) throw notFound();

    const modules = course.modules.flatMap((module) => {
      const title = pickTranslation(module.translations, locale);
      if (!title) return [];
      const lessons: VisibleLesson[] = module.lessons.flatMap((lesson) => {
        const lessonTitle = pickTranslation(lesson.translations, locale);
        return lessonTitle
          ? [
              {
                id: lesson.id,
                slug: lesson.slug,
                position: lesson.position,
                minutes: lesson.minutes,
                isPreview: lesson.isPreview,
                moduleId: lesson.moduleId,
                module: { position: module.position },
                title: lessonTitle.translation.title,
                isFallback: lessonTitle.isFallback,
              },
            ]
          : [];
      });
      return lessons.length
        ? [
            {
              id: module.id,
              slug: module.slug,
              title: title.translation.title,
              isFallback: title.isFallback,
              lessons,
            },
          ]
        : [];
    });

    return {
      course,
      picked,
      modules,
      lessons: orderCourseLessons(modules.flatMap((m) => m.lessons)),
    };
  }
}
