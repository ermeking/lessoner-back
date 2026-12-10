import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { pageArgs } from '../../common/dto/page.dto';
import { ErrorCode } from '../../common/error-codes';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../access/access.service';
import {
  CreateReportDto,
  ReportsListQueryDto,
  UpdateReportDto,
} from './dto/reports-request.dto';
import type { ReportRow } from './dto/reports-response.dto';
import {
  isReportLimitReached,
  REPORT_WINDOW_MS,
  reportLockKey,
  resolutionFor,
} from './reports.rules';

const notFound = () =>
  new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);

const REPORT_SELECT = {
  id: true,
  status: true,
  message: true,
  locale: true,
  createdAt: true,
  resolvedAt: true,
  user: { select: { id: true, name: true, email: true } },
  lesson: {
    select: {
      id: true,
      slug: true,
      course: { select: { slug: true } },
      translations: { select: { locale: true, title: true } },
    },
  },
  exercise: { select: { id: true, slug: true } },
  resolvedBy: { select: { id: true, name: true } },
} satisfies Prisma.ProblemReportSelect;

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /** A student reports a problem in a lesson they can read: at most five an hour. */
  async create(user: AuthUser, dto: CreateReportDto): Promise<{ id: string }> {
    // Whoever cannot read the lesson has nothing to report about it (decided by AccessService).
    const ctx = await this.access.getLessonContext(user, dto.lessonId);
    if (!ctx) throw notFound();
    this.access.assertCanRead(ctx);

    if (dto.exerciseId) {
      const inLesson = await this.prisma.exercise.count({
        where: { id: dto.exerciseId, lessonId: dto.lessonId },
      });
      if (!inLesson) {
        throw new AppException(
          ErrorCode.VALIDATION_ERROR,
          HttpStatus.BAD_REQUEST,
          [{ field: 'exerciseId', rule: 'notInLesson' }],
        );
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // Counting and storing must go one at a time per user, or a burst of requests would pass the limit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reportLockKey(user.id)}::text))`;
      const recent = await tx.problemReport.count({
        where: {
          userId: user.id,
          createdAt: { gte: new Date(Date.now() - REPORT_WINDOW_MS) },
        },
      });
      if (isReportLimitReached(recent)) {
        throw new AppException(
          ErrorCode.RATE_LIMITED,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      return tx.problemReport.create({
        data: {
          userId: user.id,
          lessonId: dto.lessonId,
          exerciseId: dto.exerciseId ?? null,
          locale: dto.locale,
          message: dto.message,
        },
        select: { id: true },
      });
    });
  }

  async list(
    query: ReportsListQueryDto,
  ): Promise<{ items: ReportRow[]; total: number }> {
    const where: Prisma.ProblemReportWhereInput = { status: query.status };
    const [items, total] = await Promise.all([
      this.prisma.problemReport.findMany({
        where,
        select: REPORT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        ...pageArgs(query),
      }),
      this.prisma.problemReport.count({ where }),
    ]);
    return { items, total };
  }

  async update(
    actor: AuthUser,
    id: string,
    dto: UpdateReportDto,
  ): Promise<ReportRow> {
    const current = await this.prisma.problemReport.findUnique({
      where: { id },
      select: { status: true, resolvedById: true, resolvedAt: true },
    });
    if (!current) throw notFound();

    return this.prisma.problemReport.update({
      where: { id },
      data: {
        status: dto.status,
        ...resolutionFor(current, dto.status, actor.id, new Date()),
      },
      select: REPORT_SELECT,
    });
  }
}
