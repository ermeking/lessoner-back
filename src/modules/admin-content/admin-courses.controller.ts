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
  ADMIN_LIST_ERRORS,
  ADMIN_READ_ERRORS,
  ADMIN_WRITE_ERRORS,
} from './admin-docs';
import {
  AdminIdParamDto,
  CreateCourseDto,
  UpdateCourseDto,
} from './dto/admin-content-request.dto';
import {
  AdminCourseResponseDto,
  toAdminCourseResponse,
} from './dto/admin-content-response.dto';

@ApiTags('admin-content')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/courses')
export class AdminCoursesController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminContent_listCourses',
    summary: 'Все курсы, включая неопубликованные',
  })
  @ApiOkResponse({ type: [AdminCourseResponseDto] })
  @ApiErrors(...ADMIN_LIST_ERRORS)
  async list(): Promise<AdminCourseResponseDto[]> {
    return (await this.content.listCourses()).map(toAdminCourseResponse);
  }

  @Get(':id')
  @ApiOperation({ operationId: 'adminContent_getCourse', summary: 'Курс' })
  @ApiOkResponse({ type: AdminCourseResponseDto })
  @ApiErrors(...ADMIN_READ_ERRORS)
  async get(@Param() { id }: AdminIdParamDto): Promise<AdminCourseResponseDto> {
    return toAdminCourseResponse(await this.content.getCourse(id));
  }

  @Post()
  @ApiOperation({
    operationId: 'adminContent_createCourse',
    summary:
      'Создать курс (без переводов, не опубликован). FREE — цена 0, PAID — больше 0',
  })
  @ApiCreatedResponse({ type: AdminCourseResponseDto })
  @ApiErrors(...ADMIN_CREATE_ERRORS)
  async create(@Body() dto: CreateCourseDto): Promise<AdminCourseResponseDto> {
    return toAdminCourseResponse(await this.content.createCourse(dto));
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'adminContent_updateCourse',
    summary: 'Изменить курс; не присланные поля не меняются',
  })
  @ApiOkResponse({ type: AdminCourseResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async update(
    @Param() { id }: AdminIdParamDto,
    @Body() dto: UpdateCourseDto,
  ): Promise<AdminCourseResponseDto> {
    return toAdminCourseResponse(await this.content.updateCourse(id, dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminContent_deleteCourse',
    summary: 'Удалить курс вместе с модулями, уроками и заданиями',
  })
  @ApiNoContentResponse()
  @ApiErrors(...ADMIN_WRITE_ERRORS, 'HAS_SUBMISSIONS')
  async remove(@Param() { id }: AdminIdParamDto): Promise<void> {
    await this.content.deleteCourse(id);
  }
}
