import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AUTH_THROTTLE } from '../../common/auth-throttle';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { MeResponseDto, toMeResponse } from '../../common/dto/me-response.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { UpdateMeDto } from './dto/update-me.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users/me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Patch()
  @ApiOperation({
    operationId: 'users_updateMe',
    summary: 'Изменить имя и язык интерфейса; не присланные поля не меняются',
  })
  @ApiOkResponse({ type: MeResponseDto })
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'RATE_LIMITED',
  )
  async updateMe(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateMeDto,
  ): Promise<MeResponseDto> {
    return toMeResponse(await this.users.updateMe(user.id, dto));
  }

  @Post('password')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'users_changePassword',
    summary:
      'Сменить пароль (или задать первый, если вход только через Google); остальные сессии закрываются',
  })
  @ApiNoContentResponse()
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'INVALID_CREDENTIALS',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'RATE_LIMITED',
  )
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.users.changePassword(user, dto);
  }
}
