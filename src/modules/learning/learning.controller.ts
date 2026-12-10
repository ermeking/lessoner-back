import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { LocaleQueryDto } from '../../common/dto/locale-query.dto';
import { IdParamDto, OpenHintDto, SubmitDto } from './dto/learning-request.dto';
import {
  DashboardResponseDto,
  HintResponseDto,
  LessonProgressResponseDto,
  LessonStateResponseDto,
  SolutionResponseDto,
} from './dto/learning-response.dto';
import { LearningService } from './learning.service';

@ApiTags('learning')
@Controller('learning')
export class LearningController {
  constructor(private readonly learning: LearningService) {}

  @Post('exercises/:id/submissions')
  @ApiOperation({
    operationId: 'learning_submit',
    summary:
      'Отправить результат задания (успешный или нет); засчитывается по порядку уроков',
  })
  @ApiCreatedResponse({ type: LessonProgressResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'COURSE_NOT_PURCHASED',
    'LESSON_LOCKED',
    'NOT_FOUND',
    'PAYLOAD_TOO_LARGE',
    'RATE_LIMITED',
  )
  submit(
    @CurrentUser() user: AuthUser,
    @Param() params: IdParamDto,
    @Body() dto: SubmitDto,
  ): Promise<LessonProgressResponseDto> {
    return this.learning.submit(user, params.id, dto);
  }

  @Post('lessons/:id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'learning_completeLesson',
    summary:
      'Кнопка «Урок прочитан»: завершает урок без заданий; задания она не заменяет',
  })
  @ApiOkResponse({ type: LessonProgressResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'COURSE_NOT_PURCHASED',
    'LESSON_LOCKED',
    'NOT_FOUND',
    'RATE_LIMITED',
  )
  completeLesson(
    @CurrentUser() user: AuthUser,
    @Param() params: IdParamDto,
  ): Promise<LessonProgressResponseDto> {
    return this.learning.completeLesson(user, params.id);
  }

  @Post('exercises/:id/hints')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'learning_openHint',
    summary: 'Запомнить открытую подсказку (наибольший открытый уровень)',
  })
  @ApiOkResponse({ type: HintResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'COURSE_NOT_PURCHASED',
    'NOT_FOUND',
    'RATE_LIMITED',
  )
  openHint(
    @CurrentUser() user: AuthUser,
    @Param() params: IdParamDto,
    @Body() dto: OpenHintDto,
  ): Promise<HintResponseDto> {
    return this.learning.openHint(user, params.id, dto.level);
  }

  @Get('exercises/:id/solution')
  @ApiOperation({
    operationId: 'learning_getSolution',
    summary:
      'Эталонное решение: после успешной сдачи или после открытия всех подсказок',
  })
  @ApiOkResponse({ type: SolutionResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'USER_BLOCKED',
    'COURSE_NOT_PURCHASED',
    'SOLUTION_LOCKED',
    'NOT_FOUND',
    'RATE_LIMITED',
  )
  getSolution(
    @CurrentUser() user: AuthUser,
    @Param() params: IdParamDto,
  ): Promise<SolutionResponseDto> {
    return this.learning.getSolution(user, params.id);
  }

  @Get('lessons/:id/state')
  @ApiOperation({
    operationId: 'learning_getLessonState',
    summary:
      'По каждому заданию урока: пройдено ли, сколько подсказок открыто, последний код',
  })
  @ApiOkResponse({ type: LessonStateResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'USER_BLOCKED',
    'COURSE_NOT_PURCHASED',
    'NOT_FOUND',
    'RATE_LIMITED',
  )
  getLessonState(
    @CurrentUser() user: AuthUser,
    @Param() params: IdParamDto,
  ): Promise<LessonStateResponseDto> {
    return this.learning.getLessonState(user, params.id);
  }

  @Get('dashboard')
  @ApiOperation({
    operationId: 'learning_getDashboard',
    summary: 'Кабинет ученика: откуда продолжить и прогресс по начатым курсам',
  })
  @ApiOkResponse({ type: DashboardResponseDto })
  @ApiErrors('VALIDATION_ERROR', 'UNAUTHORIZED', 'USER_BLOCKED', 'RATE_LIMITED')
  getDashboard(
    @CurrentUser() user: AuthUser,
    @Query() query: LocaleQueryDto,
  ): Promise<DashboardResponseDto> {
    return this.learning.getDashboard(user, query.locale);
  }
}
