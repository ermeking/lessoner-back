import { Injectable } from '@nestjs/common';
import type { Locale } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';

export class NothingToPublishError extends Error {}

export interface PublishReport {
  translations: number;
  /** Tracks that became visible together with the course. */
  tracks: string[];
}

/**
 * Publishes a whole course in one language: what the admin panel does one translation at a time.
 * Only REVIEW → PUBLISHED, so drafts stay drafts (DOMAIN, section 3).
 */
@Injectable()
export class ContentPublishService {
  constructor(private readonly prisma: PrismaService) {}

  async publish(slug: string, locale: Locale): Promise<PublishReport> {
    return this.prisma.$transaction(async (tx) => {
      const course = await tx.course.findUnique({ where: { slug } });
      if (!course) throw new NothingToPublishError(`No course "${slug}"`);

      const inReview = { locale, status: 'REVIEW' as const };
      const data = { status: 'PUBLISHED' as const };
      const ofCourse = { courseId: course.id };
      const updated = [
        await tx.courseTranslation.updateMany({
          where: { ...inReview, ...ofCourse },
          data,
        }),
        await tx.moduleTranslation.updateMany({
          where: { ...inReview, module: ofCourse },
          data,
        }),
        await tx.lessonTranslation.updateMany({
          where: { ...inReview, lesson: ofCourse },
          data,
        }),
        await tx.exerciseTranslation.updateMany({
          where: { ...inReview, exercise: { lesson: ofCourse } },
          data,
        }),
      ];

      // Without a published title the course would be "visible" and still answer 404.
      const title = await tx.courseTranslation.findFirst({
        where: { ...ofCourse, locale: 'ru', status: 'PUBLISHED' },
      });
      if (!title) {
        throw new NothingToPublishError(
          `The Russian text of "${slug}" is not ready for publication`,
        );
      }
      await tx.course.update({
        where: { id: course.id },
        data: { isPublished: true },
      });

      const tracks = await tx.track.findMany({
        where: { courses: { some: ofCourse } },
        orderBy: { position: 'asc' },
      });
      const trackIds = tracks.map((track) => track.id);
      updated.push(
        await tx.trackTranslation.updateMany({
          where: { ...inReview, trackId: { in: trackIds } },
          data,
        }),
      );
      await tx.track.updateMany({
        where: { id: { in: trackIds } },
        data: { isPublished: true },
      });

      return {
        translations: updated.reduce((sum, { count }) => sum + count, 0),
        tracks: tracks
          .filter((track) => !track.isPublished)
          .map((track) => track.slug),
      };
    });
  }
}
