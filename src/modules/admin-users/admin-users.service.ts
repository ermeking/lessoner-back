import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { pageArgs } from '../../common/dto/page.dto';
import { ErrorCode } from '../../common/error-codes';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { canBlockUser, canGrantCourse } from './admin-users.rules';
import type {
  GrantRow,
  UserDetail,
  UserRow,
} from './dto/admin-users-response.dto';
import {
  GrantCourseDto,
  UsersListQueryDto,
} from './dto/admin-users-request.dto';

const notFound = () =>
  new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);

const invalid = (field: string, rule: string) =>
  new AppException(ErrorCode.VALIDATION_ERROR, HttpStatus.BAD_REQUEST, [
    { field, rule },
  ]);

// passwordHash and tokens are never selected: nothing here may leak into a response.
const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
  locale: true,
  emailVerifiedAt: true,
  blockedAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

const GRANT_SELECT = {
  id: true,
  courseId: true,
  source: true,
  note: true,
  grantedById: true,
  createdAt: true,
  course: {
    select: {
      slug: true,
      translations: { select: { locale: true, title: true } },
    },
  },
} satisfies Prisma.AccessGrantSelect;

@Injectable()
export class AdminUsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    query: UsersListQueryDto,
  ): Promise<{ items: UserRow[]; total: number }> {
    const search = query.search;
    const where: Prisma.UserWhereInput = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total };
  }

  async get(id: string): Promise<UserDetail> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_SELECT,
    });
    if (!user) throw notFound();

    const [submissionsCount, progress, grants] = await Promise.all([
      this.prisma.submission.count({ where: { userId: id } }),
      this.prisma.lessonProgress.findMany({
        where: { userId: id },
        select: { status: true, lesson: { select: { courseId: true } } },
      }),
      this.prisma.accessGrant.findMany({
        where: { userId: id },
        select: GRANT_SELECT,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const perCourse = new Map<string, { started: number; completed: number }>();
    for (const row of progress) {
      const entry = perCourse.get(row.lesson.courseId) ?? {
        started: 0,
        completed: 0,
      };
      entry.started += 1;
      if (row.status === 'COMPLETED') entry.completed += 1;
      perCourse.set(row.lesson.courseId, entry);
    }

    const courses = await this.prisma.course.findMany({
      where: { id: { in: [...perCourse.keys()] } },
      orderBy: { slug: 'asc' },
      select: {
        id: true,
        slug: true,
        translations: { select: { locale: true, title: true } },
        _count: { select: { lessons: true } },
      },
    });

    return {
      user,
      submissionsCount,
      completedLessonsCount: progress.filter((p) => p.status === 'COMPLETED')
        .length,
      courses: courses.map((course) => ({
        courseId: course.id,
        slug: course.slug,
        translations: course.translations,
        startedLessons: perCourse.get(course.id)?.started ?? 0,
        completedLessons: perCourse.get(course.id)?.completed ?? 0,
        totalLessons: course._count.lessons,
      })),
      grants,
    };
  }

  /** Blocks the account and ends all its sessions (docs/ARCHITECTURE-BACKEND.md, section 7). */
  async block(actor: AuthUser, id: string): Promise<UserRow> {
    if (!canBlockUser(actor.id, id)) {
      throw new AppException(ErrorCode.FORBIDDEN, HttpStatus.FORBIDDEN);
    }
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id },
        select: { blockedAt: true },
      });
      if (!user) throw notFound();

      // Blocking twice keeps the first date.
      const updated = await tx.user.update({
        where: { id },
        data: { blockedAt: user.blockedAt ?? new Date() },
        select: USER_SELECT,
      });
      await tx.session.deleteMany({ where: { userId: id } });
      return updated;
    });
  }

  async unblock(id: string): Promise<UserRow> {
    try {
      return await this.prisma.user.update({
        where: { id },
        data: { blockedAt: null },
        select: USER_SELECT,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw notFound();
      }
      throw error;
    }
  }

  /** A manual grant: the source is always MANUAL, the giver is the acting administrator. */
  async grantCourse(
    actor: AuthUser,
    userId: string,
    dto: GrantCourseDto,
  ): Promise<GrantRow> {
    if (!(await this.prisma.user.count({ where: { id: userId } }))) {
      throw notFound();
    }
    const course = await this.prisma.course.findUnique({
      where: { id: dto.courseId },
      select: { access: true },
    });
    if (!course) throw invalid('courseId', 'notFound');
    if (!canGrantCourse(course.access)) throw invalid('courseId', 'notPaid');

    try {
      return await this.prisma.accessGrant.create({
        data: {
          userId,
          courseId: dto.courseId,
          source: 'MANUAL',
          grantedById: actor.id,
          note: dto.note ?? null,
        },
        select: GRANT_SELECT,
      });
    } catch (error) {
      // One grant per user and course (unique index), also under two simultaneous requests.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw invalid('courseId', 'alreadyGranted');
      }
      throw error;
    }
  }

  /** The grant must belong to the user in the path: another user's grant id is a 404. */
  async revokeGrant(userId: string, grantId: string): Promise<void> {
    const { count } = await this.prisma.accessGrant.deleteMany({
      where: { id: grantId, userId },
    });
    if (count === 0) throw notFound();
  }
}
