import { Injectable } from '@nestjs/common';
import { pickAnyTitle } from '../../common/translations';
import { PrismaService } from '../../prisma/prisma.service';
import { ExerciseStatsQueryDto } from './dto/stats-request.dto';
import {
  AdminExerciseStatResponseDto,
  AdminOverviewResponseDto,
  ExerciseStatRow,
  toExerciseStatResponse,
} from './dto/stats-response.dto';
import {
  compareBySuccessRate,
  OVERVIEW_WINDOW_DAYS,
  successRate,
  windowStart,
} from './stats.rules';

@Injectable()
export class StatsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Per exercise: who tried, who passed, the median number of attempts up to the first pass.
   * One user counts once, however many submissions they made. The query starts from `Exercise`,
   * so exercises nobody has tried are listed too (with no rate), and the course filter is
   * applied to both sides so the submission scan does not read other courses.
   */
  async exercises(
    query: ExerciseStatsQueryDto,
  ): Promise<AdminExerciseStatResponseDto[]> {
    const courseId = query.courseId ?? null;
    const rows = await this.prisma.$queryRaw<ExerciseStatRow[]>`
      WITH ranked AS (
        SELECT s."exerciseId", s."userId", s.passed,
               ROW_NUMBER() OVER (
                 PARTITION BY s."exerciseId", s."userId"
                 ORDER BY s."createdAt", s.id
               ) AS n
        FROM "Submission" s
        JOIN "Exercise" e ON e.id = s."exerciseId"
        JOIN "Lesson" l ON l.id = e."lessonId"
        WHERE (${courseId}::uuid IS NULL OR l."courseId" = ${courseId}::uuid)
      ),
      per_user AS (
        SELECT "exerciseId", "userId",
               COUNT(*)::int AS total,
               MIN(n) FILTER (WHERE passed)::int AS attempts_to_success
        FROM ranked
        GROUP BY "exerciseId", "userId"
      )
      SELECT e.id AS "exerciseId",
             e.slug AS "exerciseSlug",
             l.slug AS "lessonSlug",
             c.slug AS "courseSlug",
             COUNT(p."userId")::int AS "attemptedUsers",
             COUNT(p.attempts_to_success)::int AS "succeededUsers",
             COALESCE(SUM(p.total), 0)::int AS "totalSubmissions",
             (percentile_cont(0.5) WITHIN GROUP (ORDER BY p.attempts_to_success)
                FILTER (WHERE p.attempts_to_success IS NOT NULL))::float8
               AS "medianAttemptsToSuccess"
      FROM "Exercise" e
      JOIN "Lesson" l ON l.id = e."lessonId"
      JOIN "Course" c ON c.id = l."courseId"
      LEFT JOIN per_user p ON p."exerciseId" = e.id
      WHERE (${courseId}::uuid IS NULL OR l."courseId" = ${courseId}::uuid)
      GROUP BY e.id, e.slug, l.slug, c.slug
    `;

    const translations = await this.prisma.exerciseTranslation.findMany({
      where: { exerciseId: { in: rows.map((r) => r.exerciseId) } },
      select: { exerciseId: true, locale: true, title: true },
    });
    const byExercise = new Map<
      string,
      { locale: (typeof translations)[number]['locale']; title: string }[]
    >();
    for (const t of translations) {
      const list = byExercise.get(t.exerciseId) ?? [];
      list.push({ locale: t.locale, title: t.title });
      byExercise.set(t.exerciseId, list);
    }

    return rows
      .map((row) => ({
        row,
        rate: successRate(row.attemptedUsers, row.succeededUsers),
      }))
      .sort((a, b) =>
        compareBySuccessRate(query.order)(
          {
            exerciseId: a.row.exerciseId,
            successRate: a.rate,
            attemptedUsers: a.row.attemptedUsers,
          },
          {
            exerciseId: b.row.exerciseId,
            successRate: b.rate,
            attemptedUsers: b.row.attemptedUsers,
          },
        ),
      )
      .map(({ row, rate }) =>
        toExerciseStatResponse(
          row,
          pickAnyTitle(byExercise.get(row.exerciseId) ?? []),
          rate,
        ),
      );
  }

  async overview(now = new Date()): Promise<AdminOverviewResponseDto> {
    const since = windowStart(now, OVERVIEW_WINDOW_DAYS);
    const [usersTotal, newUsersLast7Days, submissionsLast7Days, completed] =
      await Promise.all([
        this.prisma.user.count(),
        this.prisma.user.count({ where: { createdAt: { gte: since } } }),
        this.prisma.submission.count({ where: { createdAt: { gte: since } } }),
        this.prisma.lessonProgress.count({ where: { status: 'COMPLETED' } }),
      ]);
    return {
      usersTotal,
      newUsersLast7Days,
      submissionsLast7Days,
      completedLessonsTotal: completed,
    };
  }
}
