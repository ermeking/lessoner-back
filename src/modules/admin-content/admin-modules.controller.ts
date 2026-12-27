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
  CreateModuleDto,
  ModuleListQueryDto,
  UpdateModuleDto,
} from './dto/admin-content-request.dto';
import {
  AdminModuleResponseDto,
  toAdminModuleResponse,
} from './dto/admin-content-response.dto';

@ApiTags('admin-content')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/modules')
export class AdminModulesController {
  constructor(private readonly content: AdminContentService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminContent_listModules',
    summary: 'Модули по порядку; ?courseId= — только модули курса',
  })
  @ApiOkResponse({ type: [AdminModuleResponseDto] })
  @ApiErrors(...ADMIN_FILTERED_LIST_ERRORS)
  async list(
    @Query() query: ModuleListQueryDto,
  ): Promise<AdminModuleResponseDto[]> {
    return (await this.content.listModules(query.courseId)).map(
      toAdminModuleResponse,
    );
  }

  @Get(':id')
  @ApiOperation({ operationId: 'adminContent_getModule', summary: 'Модуль' })
  @ApiOkResponse({ type: AdminModuleResponseDto })
  @ApiErrors(...ADMIN_READ_ERRORS)
  async get(@Param() { id }: AdminIdParamDto): Promise<AdminModuleResponseDto> {
    return toAdminModuleResponse(await this.content.getModule(id));
  }

  @Post()
  @ApiOperation({
    operationId: 'adminContent_createModule',
    summary: 'Создать модуль в конце курса',
  })
  @ApiCreatedResponse({ type: AdminModuleResponseDto })
  @ApiErrors(...ADMIN_CREATE_ERRORS)
  async create(@Body() dto: CreateModuleDto): Promise<AdminModuleResponseDto> {
    return toAdminModuleResponse(await this.content.createModule(dto));
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'adminContent_updateModule',
    summary: 'Изменить модуль; не присланные поля не меняются',
  })
  @ApiOkResponse({ type: AdminModuleResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async update(
    @Param() { id }: AdminIdParamDto,
    @Body() dto: UpdateModuleDto,
  ): Promise<AdminModuleResponseDto> {
    return toAdminModuleResponse(await this.content.updateModule(id, dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminContent_deleteModule',
    summary: 'Удалить модуль вместе с уроками и заданиями',
  })
  @ApiNoContentResponse()
  @ApiErrors(...ADMIN_WRITE_ERRORS, 'HAS_SUBMISSIONS')
  async remove(@Param() { id }: AdminIdParamDto): Promise<void> {
    await this.content.deleteModule(id);
  }
}
