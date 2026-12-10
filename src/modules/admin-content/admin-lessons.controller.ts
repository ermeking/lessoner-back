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
  CreateLessonDto,
  LessonListQueryDto,
  UpdateLessonDto,
} from './dto/admin-content-request.dto';
import {
  AdminLessonResponseDto,
  toAdminLessonResponse,
} from './dto/admin-content-response.dto';

@ApiTags('admin-content')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/lessons')
export class AdminLessonsController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminContent_listLessons',
    summary: 'Уроки по порядку; ?moduleId= — только уроки модуля',
  })
  @ApiOkResponse({ type: [AdminLessonResponseDto] })
  @ApiErrors(...ADMIN_FILTERED_LIST_ERRORS)
  async list(
    @Query() query: LessonListQueryDto,
  ): Promise<AdminLessonResponseDto[]> {
    return (await this.content.listLessons(query.moduleId)).map(
      toAdminLessonResponse,
    );
  }

  @Get(':id')
  @ApiOperation({ operationId: 'adminContent_getLesson', summary: 'Урок' })
  @ApiOkResponse({ type: AdminLessonResponseDto })
  @ApiErrors(...ADMIN_READ_ERRORS)
  async get(@Param() { id }: AdminIdParamDto): Promise<AdminLessonResponseDto> {
    return toAdminLessonResponse(await this.content.getLesson(id));
  }

  @Post()
  @ApiOperation({
    operationId: 'adminContent_createLesson',
    summary: 'Создать урок в конце модуля',
  })
  @ApiCreatedResponse({ type: AdminLessonResponseDto })
  @ApiErrors(...ADMIN_CREATE_ERRORS)
  async create(@Body() dto: CreateLessonDto): Promise<AdminLessonResponseDto> {
    return toAdminLessonResponse(await this.content.createLesson(dto));
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'adminContent_updateLesson',
    summary: 'Изменить урок; не присланные поля не меняются',
  })
  @ApiOkResponse({ type: AdminLessonResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async update(
    @Param() { id }: AdminIdParamDto,
    @Body() dto: UpdateLessonDto,
  ): Promise<AdminLessonResponseDto> {
    return toAdminLessonResponse(await this.content.updateLesson(id, dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminContent_deleteLesson',
    summary: 'Удалить урок вместе с заданиями; если есть сдачи — нельзя',
  })
  @ApiNoContentResponse()
  @ApiErrors(...ADMIN_WRITE_ERRORS, 'HAS_SUBMISSIONS')
  async remove(@Param() { id }: AdminIdParamDto): Promise<void> {
    await this.content.deleteLesson(id);
  }
}
