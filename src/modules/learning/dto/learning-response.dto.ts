import { ApiProperty } from '@nestjs/swagger';

export class LessonRefResponseDto {
  @ApiProperty({
    description: 'Slug курса для адреса /courses/[course]/[lesson]',
  })
  courseSlug!: string;

  @ApiProperty()
  slug!: string;
}

export class LessonProgressResponseDto {
  @ApiProperty({ description: 'Урок завершён после этого действия' })
  lessonCompleted!: boolean;

  @ApiProperty({
    type: LessonRefResponseDto,
    nullable: true,
    description:
      'Следующий урок курса; есть, только если урок завершён и он не последний',
  })
  nextLesson!: LessonRefResponseDto | null;
}

export class HintResponseDto {
  @ApiProperty({ description: 'Наибольший открытый уровень подсказки' })
  openedLevel!: number;
}

export class SolutionResponseDto {
  @ApiProperty({ description: 'Эталонное решение' })
  solution!: string;
}

export class ExerciseStateResponseDto {
  @ApiProperty({ format: 'uuid' })
  exerciseId!: string;

  @ApiProperty({ description: 'Есть хотя бы одна успешная сдача' })
  passed!: boolean;

  @ApiProperty({
    description: 'Сколько подсказок открыто (наибольший уровень)',
  })
  openedHints!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Код последней сдачи (успешной или нет); null, если сдач нет',
  })
  lastCode!: string | null;
}

export class LessonStateResponseDto {
  @ApiProperty({ type: [ExerciseStateResponseDto] })
  exercises!: ExerciseStateResponseDto[];
}

export class DashboardCourseResponseDto {
  @ApiProperty()
  slug!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({
    description: 'Название показано на русском вместо запрошенного языка',
  })
  isFallback!: boolean;

  @ApiProperty()
  completedLessons!: number;

  @ApiProperty()
  totalLessons!: number;

  @ApiProperty({ minimum: 0, maximum: 100 })
  percent!: number;

  @ApiProperty({
    format: 'date-time',
    description: 'Последняя активность в курсе',
  })
  lastActivityAt!: string;
}

export class ContinueResponseDto {
  @ApiProperty()
  courseSlug!: string;

  @ApiProperty()
  courseTitle!: string;

  @ApiProperty()
  lessonSlug!: string;

  @ApiProperty()
  lessonTitle!: string;
}

export class DashboardResponseDto {
  @ApiProperty({
    type: ContinueResponseDto,
    nullable: true,
    description:
      'Откуда продолжить: первый доступный непройденный урок курса с самой свежей активностью; null, если продолжать нечего',
  })
  continue!: ContinueResponseDto | null;

  @ApiProperty({
    type: [DashboardCourseResponseDto],
    description: 'Начатые курсы, самые свежие первыми',
  })
  courses!: DashboardCourseResponseDto[];
}
