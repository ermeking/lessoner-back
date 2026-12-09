import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { OptionalAuth } from '../../common/decorators/optional-auth.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { LocaleQueryDto } from '../../common/dto/locale-query.dto';
import { CatalogService } from './catalog.service';
import {
  CourseDetailDto,
  LessonDetailDto,
  SitemapDto,
  TrackDetailDto,
  TrackSummaryDto,
} from './dto/catalog-response.dto';

@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('tracks')
  @OptionalAuth()
  @ApiOperation({
    operationId: 'catalog_listTracks',
    summary: 'Опубликованные направления',
  })
  @ApiOkResponse({ type: [TrackSummaryDto] })
  @ApiErrors('VALIDATION_ERROR')
  listTracks(@Query() query: LocaleQueryDto): Promise<TrackSummaryDto[]> {
    return this.catalog.listTracks(query.locale);
  }

  @Get('tracks/:slug')
  @OptionalAuth()
  @ApiOperation({
    operationId: 'catalog_getTrack',
    summary: 'Направление и его курсы',
  })
  @ApiOkResponse({ type: TrackDetailDto })
  @ApiErrors('VALIDATION_ERROR', 'NOT_FOUND')
  getTrack(
    @Param('slug') slug: string,
    @Query() query: LocaleQueryDto,
  ): Promise<TrackDetailDto> {
    return this.catalog.getTrack(slug, query.locale);
  }

  @Get('courses/:slug')
  @OptionalAuth()
  @ApiOperation({
    operationId: 'catalog_getCourse',
    summary: 'Курс и его программа',
  })
  @ApiOkResponse({ type: CourseDetailDto })
  @ApiErrors('VALIDATION_ERROR', 'NOT_FOUND')
  getCourse(
    @Param('slug') slug: string,
    @Query() query: LocaleQueryDto,
    @CurrentUser() user: AuthUser | null,
  ): Promise<CourseDetailDto> {
    return this.catalog.getCourse(slug, query.locale, user);
  }

  @Get('courses/:courseSlug/lessons/:lessonSlug')
  @OptionalAuth()
  @ApiOperation({
    operationId: 'catalog_getLesson',
    summary: 'Урок и его задания (без эталонов)',
  })
  @ApiOkResponse({ type: LessonDetailDto })
  @ApiErrors('VALIDATION_ERROR', 'NOT_FOUND', 'COURSE_NOT_PURCHASED')
  getLesson(
    @Param('courseSlug') courseSlug: string,
    @Param('lessonSlug') lessonSlug: string,
    @Query() query: LocaleQueryDto,
    @CurrentUser() user: AuthUser | null,
  ): Promise<LessonDetailDto> {
    return this.catalog.getLesson(courseSlug, lessonSlug, query.locale, user);
  }

  @Get('sitemap')
  @Public()
  @ApiOperation({
    operationId: 'catalog_getSitemap',
    summary: 'Slug-и публично доступных страниц для sitemap',
  })
  @ApiOkResponse({ type: SitemapDto })
  getSitemap(): Promise<SitemapDto> {
    return this.catalog.getSitemap();
  }
}
