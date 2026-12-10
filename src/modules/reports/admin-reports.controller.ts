import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  ReportIdParamDto,
  ReportsListQueryDto,
  UpdateReportDto,
} from './dto/reports-request.dto';
import {
  AdminReportResponseDto,
  AdminReportsPageResponseDto,
  toAdminReportResponse,
} from './dto/reports-response.dto';
import { ReportsService } from './reports.service';

@ApiTags('admin-reports')
@Roles('REVIEWER', 'ADMIN')
@Controller('admin/reports')
export class AdminReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminReports_list',
    summary: 'Обращения учеников, новые первыми; фильтр ?status=',
  })
  @ApiOkResponse({ type: AdminReportsPageResponseDto })
  @ApiErrors('VALIDATION_ERROR', 'UNAUTHORIZED', 'FORBIDDEN', 'USER_BLOCKED')
  async list(
    @Query() query: ReportsListQueryDto,
  ): Promise<AdminReportsPageResponseDto> {
    const { items, total } = await this.reports.list(query);
    return {
      items: items.map(toAdminReportResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  @Patch(':id')
  @ApiOperation({
    operationId: 'adminReports_update',
    summary: 'Сменить статус обращения: открыто, решено, отклонено',
  })
  @ApiOkResponse({ type: AdminReportResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'NOT_FOUND',
  )
  async update(
    @CurrentUser() actor: AuthUser,
    @Param() { id }: ReportIdParamDto,
    @Body() dto: UpdateReportDto,
  ): Promise<AdminReportResponseDto> {
    return toAdminReportResponse(await this.reports.update(actor, id, dto));
  }
}
