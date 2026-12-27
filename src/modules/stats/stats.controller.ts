import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ExerciseStatsQueryDto } from './dto/stats-request.dto';
import {
  AdminExerciseStatResponseDto,
  AdminOverviewResponseDto,
} from './dto/stats-response.dto';
import { StatsService } from './stats.service';

@ApiTags('admin-stats')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get('exercises')
  @ApiOperation({
    operationId: 'adminStats_exercises',
    summary:
      'Где ученики застревают: по каждому заданию доля сдавших и медиана попыток до успеха',
  })
  @ApiOkResponse({ type: [AdminExerciseStatResponseDto] })
  @ApiErrors('VALIDATION_ERROR', 'UNAUTHORIZED', 'FORBIDDEN', 'USER_BLOCKED')
  exercises(
    @Query() query: ExerciseStatsQueryDto,
  ): Promise<AdminExerciseStatResponseDto[]> {
    return this.stats.exercises(query);
  }

  @Get('overview')
  @ApiOperation({
    operationId: 'adminStats_overview',
    summary: 'Обзор: пользователи, сдачи за неделю, завершённые уроки',
  })
  @ApiOkResponse({ type: AdminOverviewResponseDto })
  @ApiErrors('UNAUTHORIZED', 'FORBIDDEN', 'USER_BLOCKED')
  overview(): Promise<AdminOverviewResponseDto> {
    return this.stats.overview();
  }
}
