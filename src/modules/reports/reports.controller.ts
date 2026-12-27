import { Body, Controller, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { CreateReportDto } from './dto/reports-request.dto';
import { ReportCreatedResponseDto } from './dto/reports-response.dto';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @ApiOperation({
    operationId: 'reports_create',
    summary:
      'Сообщить о проблеме в уроке или задании; не больше 5 обращений в час',
  })
  @ApiCreatedResponse({ type: ReportCreatedResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'COURSE_NOT_PURCHASED',
    'NOT_FOUND',
    'RATE_LIMITED',
  )
  create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateReportDto,
  ): Promise<ReportCreatedResponseDto> {
    return this.reports.create(user, dto);
  }
}
