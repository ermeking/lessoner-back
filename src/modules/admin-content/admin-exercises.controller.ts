import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminContentService } from './admin-content.service';
import {
  ADMIN_CREATE_ERRORS,
  ADMIN_FILTERED_LIST_ERRORS,
  ADMIN_READ_ERRORS,
  ADMIN_WRITE_ERRORS,
} from './admin-docs';
import {
  AdminIdParamDto,
  CreateExerciseDto,
  ExerciseListQueryDto,
  UpdateExerciseDto,
} from './dto/admin-content-request.dto';
import {
  AdminExerciseResponseDto,
  toAdminExerciseResponse,
} from './dto/admin-content-response.dto';

@ApiTags('admin-content')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/exercises')
export class AdminExercisesController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminContent_listExercises',
    summary:
      'Задания по порядку (с эталоном и тестами); ?lessonId= — только задания урока',
  })
  @ApiOkResponse({ type: [AdminExerciseResponseDto] })
  @ApiErrors(...ADMIN_FILTERED_LIST_ERRORS)
  async list(
    @Query() query: ExerciseListQueryDto,
  ): Promise<AdminExerciseResponseDto[]> {
    return (await this.content.listExercises(query.lessonId)).map(
      toAdminExerciseResponse,
    );
  }

  @Get(':id')
  @ApiOperation({
    operationId: 'adminContent_getExercise',
    summary: 'Задание с эталонным решением и тестами',
  })
  @ApiOkResponse({ type: AdminExerciseResponseDto })
  @ApiErrors(...ADMIN_READ_ERRORS)
  async get(
    @Param() { id }: AdminIdParamDto,
  ): Promise<AdminExerciseResponseDto> {
    return toAdminExerciseResponse(await this.content.getExercise(id));
  }

  @Post()
  @ApiOperation({
    operationId: 'adminContent_createExercise',
    summary: 'Создать задание в конце урока',
  })
  @ApiCreatedResponse({ type: AdminExerciseResponseDto })
  @ApiErrors(...ADMIN_CREATE_ERRORS)
  async create(
    @Body() dto: CreateExerciseDto,
  ): Promise<AdminExerciseResponseDto> {
    return toAdminExerciseResponse(await this.content.createExercise(dto));
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'adminContent_updateExercise',
    summary: 'Изменить задание; не присланные поля не меняются',
  })
  @ApiOkResponse({ type: AdminExerciseResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async update(
    @Param() { id }: AdminIdParamDto,
    @Body() dto: UpdateExerciseDto,
  ): Promise<AdminExerciseResponseDto> {
    return toAdminExerciseResponse(await this.content.updateExercise(id, dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminContent_deleteExercise',
    summary: 'Удалить задание; если есть сдачи — нельзя',
  })
  @ApiNoContentResponse()
  @ApiErrors(...ADMIN_WRITE_ERRORS, 'HAS_SUBMISSIONS')
  async remove(@Param() { id }: AdminIdParamDto): Promise<void> {
    await this.content.deleteExercise(id);
  }
}
