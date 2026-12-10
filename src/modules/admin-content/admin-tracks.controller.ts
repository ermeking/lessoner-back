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
  Put,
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
  CreateTrackDto,
  SetTrackCoursesDto,
  UpdateTrackDto,
} from './dto/admin-content-request.dto';
import {
  AdminTrackResponseDto,
  toAdminTrackResponse,
} from './dto/admin-content-response.dto';

@ApiTags('admin-content')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/tracks')
export class AdminTracksController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminContent_listTracks',
    summary: 'Все направления, включая неопубликованные',
  })
  @ApiOkResponse({ type: [AdminTrackResponseDto] })
  @ApiErrors(...ADMIN_LIST_ERRORS)
  async list(): Promise<AdminTrackResponseDto[]> {
    return (await this.content.listTracks()).map(toAdminTrackResponse);
  }

  @Get(':id')
  @ApiOperation({
    operationId: 'adminContent_getTrack',
    summary: 'Направление',
  })
  @ApiOkResponse({ type: AdminTrackResponseDto })
  @ApiErrors(...ADMIN_READ_ERRORS)
  async get(@Param() { id }: AdminIdParamDto): Promise<AdminTrackResponseDto> {
    return toAdminTrackResponse(await this.content.getTrack(id));
  }

  @Post()
  @ApiOperation({
    operationId: 'adminContent_createTrack',
    summary: 'Создать направление (без переводов, не опубликовано)',
  })
  @ApiCreatedResponse({ type: AdminTrackResponseDto })
  @ApiErrors(...ADMIN_CREATE_ERRORS)
  async create(@Body() dto: CreateTrackDto): Promise<AdminTrackResponseDto> {
    return toAdminTrackResponse(await this.content.createTrack(dto));
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'adminContent_updateTrack',
    summary: 'Изменить направление; не присланные поля не меняются',
  })
  @ApiOkResponse({ type: AdminTrackResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async update(
    @Param() { id }: AdminIdParamDto,
    @Body() dto: UpdateTrackDto,
  ): Promise<AdminTrackResponseDto> {
    return toAdminTrackResponse(await this.content.updateTrack(id, dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminContent_deleteTrack',
    summary: 'Удалить направление; курсы остаются',
  })
  @ApiNoContentResponse()
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async remove(@Param() { id }: AdminIdParamDto): Promise<void> {
    await this.content.deleteTrack(id);
  }

  @Put(':id/courses')
  @ApiOperation({
    operationId: 'adminContent_setTrackCourses',
    summary: 'Задать состав и порядок курсов направления',
  })
  @ApiOkResponse({ type: AdminTrackResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async setCourses(
    @Param() { id }: AdminIdParamDto,
    @Body() dto: SetTrackCoursesDto,
  ): Promise<AdminTrackResponseDto> {
    return toAdminTrackResponse(
      await this.content.setTrackCourses(id, dto.courseIds),
    );
  }
}
