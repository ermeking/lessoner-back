import { ApiProperty } from '@nestjs/swagger';
import { pickAnyTitle } from '../../../common/translations';
import { GrantSource, Locale, Role } from '../../../generated/prisma/client.js';

// ───────────────────────── Rows as the service loads them ─────────────────────────

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  locale: Locale;
  emailVerifiedAt: Date | null;
  blockedAt: Date | null;
  createdAt: Date;
}

export interface GrantRow {
  id: string;
  courseId: string;
  source: GrantSource;
  note: string | null;
  grantedById: string | null;
  createdAt: Date;
  course: {
    slug: string;
    translations: { locale: Locale; title: string }[];
  };
}

export interface CourseProgressRow {
  courseId: string;
  slug: string;
  translations: { locale: Locale; title: string }[];
  startedLessons: number;
  completedLessons: number;
  totalLessons: number;
}

export interface UserDetail {
  user: UserRow;
  submissionsCount: number;
  completedLessonsCount: number;
  courses: CourseProgressRow[];
  grants: GrantRow[];
}

// ───────────────────────── Responses ─────────────────────────

export class AdminUserResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: Role, enumName: 'Role' })
  role!: Role;

  @ApiProperty({ enum: Locale, enumName: 'Locale' })
  locale!: Locale;

  @ApiProperty()
  emailVerified!: boolean;

  @ApiProperty({ description: 'The user cannot sign in or use the API' })
  isBlocked!: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export function toAdminUserResponse(user: UserRow): AdminUserResponseDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    locale: user.locale,
    emailVerified: user.emailVerifiedAt !== null,
    isBlocked: user.blockedAt !== null,
    createdAt: user.createdAt.toISOString(),
  };
}

export class AdminUsersPageResponseDto {
  @ApiProperty({ type: [AdminUserResponseDto] })
  items!: AdminUserResponseDto[];

  @ApiProperty({ description: 'All users matching the search' })
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

export class AdminGrantResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  courseId!: string;

  @ApiProperty()
  courseSlug!: string;

  @ApiProperty({ type: String, nullable: true })
  courseTitle!: string | null;

  @ApiProperty({ enum: GrantSource, enumName: 'GrantSource' })
  source!: GrantSource;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The administrator who gave it; null for purchases',
  })
  grantedById!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export function toAdminGrantResponse(grant: GrantRow): AdminGrantResponseDto {
  return {
    id: grant.id,
    courseId: grant.courseId,
    courseSlug: grant.course.slug,
    courseTitle: pickAnyTitle(grant.course.translations),
    source: grant.source,
    note: grant.note,
    grantedById: grant.grantedById,
    createdAt: grant.createdAt.toISOString(),
  };
}

export class AdminUserCourseProgressResponseDto {
  @ApiProperty({ format: 'uuid' })
  courseId!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ description: 'Lessons with any progress' })
  startedLessons!: number;

  @ApiProperty()
  completedLessons!: number;

  @ApiProperty({ description: 'All lessons of the course, shown or not' })
  totalLessons!: number;
}

export class AdminUserDetailResponseDto extends AdminUserResponseDto {
  @ApiProperty({ description: 'All attempts, passed or not' })
  submissionsCount!: number;

  @ApiProperty()
  completedLessonsCount!: number;

  @ApiProperty({
    type: [AdminUserCourseProgressResponseDto],
    description: 'Courses in which the user has any progress',
  })
  courses!: AdminUserCourseProgressResponseDto[];

  @ApiProperty({ type: [AdminGrantResponseDto] })
  grants!: AdminGrantResponseDto[];
}

export function toAdminUserDetailResponse(
  detail: UserDetail,
): AdminUserDetailResponseDto {
  return {
    ...toAdminUserResponse(detail.user),
    submissionsCount: detail.submissionsCount,
    completedLessonsCount: detail.completedLessonsCount,
    courses: detail.courses.map((course) => ({
      courseId: course.courseId,
      slug: course.slug,
      title: pickAnyTitle(course.translations),
      startedLessons: course.startedLessons,
      completedLessons: course.completedLessons,
      totalLessons: course.totalLessons,
    })),
    grants: detail.grants.map(toAdminGrantResponse),
  };
}
