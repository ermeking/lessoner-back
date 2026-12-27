import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminUsersService } from './admin-users.service';
import {
  GrantCourseDto,
  UserGrantParamsDto,
  UserIdParamDto,
  UsersListQueryDto,
} from './dto/admin-users-request.dto';
import {
  AdminGrantResponseDto,
  AdminUserDetailResponseDto,
  AdminUserResponseDto,
  AdminUsersPageResponseDto,
  toAdminGrantResponse,
  toAdminUserDetailResponse,
  toAdminUserResponse,
} from './dto/admin-users-response.dto';

@ApiTags('admin-users')
@Roles('ADMIN')
@Controller('admin/users')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get()
  @ApiOperation({
    operationId: 'adminUsers_list',
    summary: 'Пользователи: поиск по email и имени, страницы',
  })
  @ApiOkResponse({ type: AdminUsersPageResponseDto })
  @ApiErrors('VALIDATION_ERROR', 'UNAUTHORIZED', 'FORBIDDEN', 'USER_BLOCKED')
  async list(
    @Query() query: UsersListQueryDto,
  ): Promise<AdminUsersPageResponseDto> {
    const { items, total } = await this.users.list(query);
    return {
      items: items.map(toAdminUserResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  @Get(':id')
  @ApiOperation({
    operationId: 'adminUsers_get',
    summary: 'Пользователь: прогресс по курсам и выданные доступы',
  })
  @ApiOkResponse({ type: AdminUserDetailResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'USER_BLOCKED',
    'NOT_FOUND',
  )
  async get(
    @Param() { id }: UserIdParamDto,
  ): Promise<AdminUserDetailResponseDto> {
    return toAdminUserDetailResponse(await this.users.get(id));
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'adminUsers_block',
    summary:
      'Заблокировать пользователя и закрыть все его сессии; себя заблокировать нельзя',
  })
  @ApiOkResponse({ type: AdminUserResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'NOT_FOUND',
  )
  async block(
    @CurrentUser() actor: AuthUser,
    @Param() { id }: UserIdParamDto,
  ): Promise<AdminUserResponseDto> {
    return toAdminUserResponse(await this.users.block(actor, id));
  }

  @Post(':id/unblock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'adminUsers_unblock',
    summary: 'Разблокировать пользователя',
  })
  @ApiOkResponse({ type: AdminUserResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'NOT_FOUND',
  )
  async unblock(
    @Param() { id }: UserIdParamDto,
  ): Promise<AdminUserResponseDto> {
    return toAdminUserResponse(await this.users.unblock(id));
  }

  @Post(':id/grants')
  @ApiOperation({
    operationId: 'adminUsers_grantCourse',
    summary: 'Выдать доступ к платному курсу вручную (источник MANUAL)',
  })
  @ApiCreatedResponse({ type: AdminGrantResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'NOT_FOUND',
  )
  async grantCourse(
    @CurrentUser() actor: AuthUser,
    @Param() { id }: UserIdParamDto,
    @Body() dto: GrantCourseDto,
  ): Promise<AdminGrantResponseDto> {
    return toAdminGrantResponse(await this.users.grantCourse(actor, id, dto));
  }

  @Delete(':id/grants/:grantId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'adminUsers_revokeGrant',
    summary: 'Отозвать выданный доступ',
  })
  @ApiNoContentResponse()
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'NOT_FOUND',
  )
  async revokeGrant(
    @Param() { id, grantId }: UserGrantParamsDto,
  ): Promise<void> {
    await this.users.revokeGrant(id, grantId);
  }
}
