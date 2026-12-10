import { ApiProperty } from '@nestjs/swagger';

export interface ExerciseStatRow {
  exerciseId: string;
  exerciseSlug: string;
  lessonSlug: string;
  courseSlug: string;
  attemptedUsers: number;
  succeededUsers: number;
  totalSubmissions: number;
  medianAttemptsToSuccess: number | null;
}

export class AdminExerciseStatResponseDto {
  @ApiProperty({ format: 'uuid' })
  exerciseId!: string;

  @ApiProperty()
  exerciseSlug!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Any available title: ru, then ky, then en; null if there is none',
  })
  exerciseTitle!: string | null;

  @ApiProperty()
  lessonSlug!: string;

  @ApiProperty()
  courseSlug!: string;

  @ApiProperty({ description: 'Users with at least one submission' })
  attemptedUsers!: number;

  @ApiProperty({ description: 'Users with at least one passed submission' })
  succeededUsers!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'succeededUsers / attemptedUsers, 0..1; null while nobody tried',
  })
  successRate!: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Median number of submissions up to and including the first passed one, among those who passed',
  })
  medianAttemptsToSuccess!: number | null;

  @ApiProperty({ description: 'All submissions, passed and failed' })
  totalSubmissions!: number;
}

export function toExerciseStatResponse(
  row: ExerciseStatRow,
  title: string | null,
  successRate: number | null,
): AdminExerciseStatResponseDto {
  return {
    exerciseId: row.exerciseId,
    exerciseSlug: row.exerciseSlug,
    exerciseTitle: title,
    lessonSlug: row.lessonSlug,
    courseSlug: row.courseSlug,
    attemptedUsers: row.attemptedUsers,
    succeededUsers: row.succeededUsers,
    successRate,
    medianAttemptsToSuccess: row.medianAttemptsToSuccess,
    totalSubmissions: row.totalSubmissions,
  };
}

export class AdminOverviewResponseDto {
  @ApiProperty()
  usersTotal!: number;

  @ApiProperty({ description: 'Registered in the last 7 days' })
  newUsersLast7Days!: number;

  @ApiProperty({ description: 'Submissions in the last 7 days' })
  submissionsLast7Days!: number;

  @ApiProperty()
  completedLessonsTotal!: number;
}
