import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  ME_SELECT,
  type MeSource,
  toMeSource,
} from '../../common/dto/me-response.dto';
import { ErrorCode } from '../../common/error-codes';
import { hashPassword, verifyPassword } from '../../common/password';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { ChangePasswordDto } from './dto/change-password.dto';
import { DeleteMeDto } from './dto/delete-me.dto';
import { UpdateMeDto } from './dto/update-me.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Only the fields that were sent change; role, email and the rest are not in the DTO at all. */
  async updateMe(userId: string, dto: UpdateMeDto): Promise<MeSource> {
    const data: Prisma.UserUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.locale !== undefined) data.locale = dto.locale;

    try {
      return toMeSource(
        await this.prisma.user.update({
          where: { id: userId },
          data,
          select: ME_SELECT,
        }),
      );
    } catch (error) {
      // The session outlived its user; cannot happen with ON DELETE CASCADE, but fail closed.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new AppException(ErrorCode.UNAUTHORIZED, HttpStatus.UNAUTHORIZED);
      }
      throw error;
    }
  }

  /**
   * A user who has a password proves it first; one who signs in only through Google has
   * nothing to prove and sets the first password. Afterwards every other session is closed:
   * whoever held the old password or a stolen session is signed out.
   */
  async changePassword(user: AuthUser, dto: ChangePasswordDto): Promise<void> {
    await this.provePassword(user.id, dto.currentPassword);

    const passwordHash = await hashPassword(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await tx.session.deleteMany({
        where: { userId: user.id, id: { not: user.sessionId } },
      });
      // A reset link requested before the change must not work after it.
      await tx.userToken.deleteMany({
        where: { userId: user.id, type: 'PASSWORD_RESET', usedAt: null },
      });
    });
  }

  /**
   * Deletes the account with everything that belongs to it: sessions, progress, submissions, hints,
   * grants and reports go with the row (ON DELETE CASCADE). An administrator cannot do it: the site
   * could lose the only one, as with blocking oneself.
   */
  async deleteMe(user: AuthUser, dto: DeleteMeDto): Promise<void> {
    if (user.role === 'ADMIN') {
      throw new AppException(ErrorCode.FORBIDDEN, HttpStatus.FORBIDDEN);
    }
    await this.provePassword(user.id, dto.currentPassword);
    await this.prisma.user.deleteMany({ where: { id: user.id } });
  }

  /** One who signs in only through Google has no password and nothing to prove. */
  private async provePassword(
    userId: string,
    currentPassword: string | undefined,
  ): Promise<void> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (!row) {
      throw new AppException(ErrorCode.UNAUTHORIZED, HttpStatus.UNAUTHORIZED);
    }
    if (row.passwordHash === null) return;

    const proven =
      typeof currentPassword === 'string' &&
      (await verifyPassword(row.passwordHash, currentPassword));
    // A missing current password is answered like a wrong one.
    if (!proven) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        HttpStatus.UNAUTHORIZED,
      );
    }
  }
}
