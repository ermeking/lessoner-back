import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Put,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminContentService } from './admin-content.service';
import { ADMIN_READ_ERRORS, ADMIN_WRITE_ERRORS } from './admin-docs';
import { AdminTranslationsService } from './admin-translations.service';
import {
  ReorderDto,
  ReorderParamsDto,
  SetTranslationStatusDto,
  TranslationParamsDto,
  UpsertTranslationDto,
} from './dto/admin-content-request.dto';
import {
  AdminTranslationResponseDto,
  AdminTreeResponseDto,
} from './dto/admin-content-response.dto';

/** What is not tied to one entity: the content tree, order of children and translations of any entity. */
@ApiTags('admin-content')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin')
export class AdminContentController {
  constructor(
    private readonly content: AdminContentService,
    private readonly translations: AdminTranslationsService,
  ) {}

  @Get('content/tree')
  @ApiOperation({
    operationId: 'adminContent_getTree',
    summary:
      'Всё дерево контента с матрицей статусов переводов по языкам (для навигации в админке)',
  })
  @ApiOkResponse({ type: AdminTreeResponseDto })
  @ApiErrors('UNAUTHORIZED', 'FORBIDDEN', 'USER_BLOCKED')
  getTree(): Promise<AdminTreeResponseDto> {
    return this.content.getTree();
  }

  @Put(':parent/:id/order')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminContent_reorder',
    summary:
      'Задать порядок детей родителя: courses → модули, modules → уроки, lessons → задания',
  })
  @ApiNoContentResponse()
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  async reorder(
    @Param() { parent, id }: ReorderParamsDto,
    @Body() dto: ReorderDto,
  ): Promise<void> {
    await this.content.reorder(parent, id, dto.ids);
  }

  @Get(':entity/:id/translations/:locale')
  @ApiOperation({
    operationId: 'adminContent_getTranslation',
    summary:
      'Перевод в любом статусе; 404, если на этом языке перевода ещё нет',
  })
  @ApiOkResponse({ type: AdminTranslationResponseDto })
  @ApiErrors(...ADMIN_READ_ERRORS)
  getTranslation(
    @Param() { entity, id, locale }: TranslationParamsDto,
  ): Promise<AdminTranslationResponseDto> {
    return this.translations.get(entity, id, locale);
  }

  @Put(':entity/:id/translations/:locale')
  @ApiOperation({
    operationId: 'adminContent_upsertTranslation',
    summary:
      'Создать или заменить тексты перевода. Новый перевод — DRAFT, статус существующего не меняется',
  })
  @ApiOkResponse({ type: AdminTranslationResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS)
  upsertTranslation(
    @Param() { entity, id, locale }: TranslationParamsDto,
    @Body() dto: UpsertTranslationDto,
  ): Promise<AdminTranslationResponseDto> {
    return this.translations.upsert(entity, id, locale, dto);
  }

  @Patch(':entity/:id/translations/:locale/status')
  @ApiOperation({
    operationId: 'adminContent_setTranslationStatus',
    summary:
      'Сменить статус перевода: DRAFT → REVIEW → PUBLISHED; снять с публикации — PUBLISHED → DRAFT',
  })
  @ApiOkResponse({ type: AdminTranslationResponseDto })
  @ApiErrors(...ADMIN_WRITE_ERRORS, 'INVALID_STATUS_TRANSITION')
  setTranslationStatus(
    @Param() { entity, id, locale }: TranslationParamsDto,
    @Body() dto: SetTranslationStatusDto,
  ): Promise<AdminTranslationResponseDto> {
    return this.translations.setStatus(entity, id, locale, dto.status);
  }
}
