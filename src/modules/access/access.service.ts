import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CourseAccessInput,
  getCourseLessonStates,
  hasCourseAccess,
  LessonState,
} from './access.rules';

/**
 * Loads what the access rules need and applies them.
 * Every access decision in the API goes through this service.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  async getCourseAccess(
    user: AuthUser | null,
    course: { id: string; access: 'FREE' | 'PAID' },
  ): Promise<CourseAccessInput & { hasAccess: boolean }> {
    const isFreeCourse = course.access === 'FREE';
    let hasGrant = false;
    if (user && !isFreeCourse) {
      const grant = await this.prisma.accessGrant.findUnique({
        where: { userId_courseId: { userId: user.id, courseId: course.id } },
        select: { id: true },
      });
      hasGrant = grant !== null;
    }
    const input = { isFreeCourse, hasGrant };
    return { ...input, hasAccess: hasCourseAccess(input) };
  }

  /**
   * States of the given lessons (already in course order) for a signed-in user.
   * Returns null for a guest: states only exist for signed-in users (DOMAIN 5.4).
   */
  async getLessonStates(
    user: AuthUser | null,
    course: CourseAccessInput,
    orderedLessons: readonly { id: string; isPreview: boolean }[],
  ): Promise<Map<string, LessonState> | null> {
    if (!user) return null;
    const completed = await this.prisma.lessonProgress.findMany({
      where: {
        userId: user.id,
        status: 'COMPLETED',
        lessonId: { in: orderedLessons.map((l) => l.id) },
      },
      select: { lessonId: true },
    });
    return getCourseLessonStates(
      orderedLessons,
      course,
      new Set(completed.map((p) => p.lessonId)),
    );
  }
}
