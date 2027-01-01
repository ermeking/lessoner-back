import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AUTH_THROTTLE } from '../../common/auth-throttle';
import { ApiErrors } from '../../common/decorators/api-errors.decorator';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { MeResponseDto, toMeResponse } from '../../common/dto/me-response.dto';
import type { Env } from '../../config/env.schema';
import {
  SESSION_COOKIE,
  sessionClearCookieOptions,
} from '../auth/session.rules';
import { ChangePasswordDto } from './dto/change-password.dto';
import { DeleteMeDto } from './dto/delete-me.dto';
import { UpdateMeDto } from './dto/update-me.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller('users/me')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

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

  /** POST and not DELETE: the password travels in the body, and proxies may drop the body of DELETE. */
  @Post('delete')
  @Throttle(AUTH_THROTTLE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'users_deleteMe',
    summary:
      'Удалить свой аккаунт со всеми данными без возможности восстановления; администратору нельзя (403)',
  })
  @ApiNoContentResponse()
  @ApiErrors(
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'INVALID_CREDENTIALS',
    'FORBIDDEN',
    'ORIGIN_FORBIDDEN',
    'USER_BLOCKED',
    'RATE_LIMITED',
  )
  async deleteMe(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteMeDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.users.deleteMe(user, dto);
    res.clearCookie(
      SESSION_COOKIE,
      sessionClearCookieOptions(
        this.config.get('NODE_ENV', { infer: true }) === 'production',
      ),
    );
  }
}
