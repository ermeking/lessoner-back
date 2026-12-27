import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/app-exception';
import { ErrorCode } from '../../common/error-codes';
import { Prisma, TokenType } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { generateToken, hashToken } from './session.rules';
import { isTokenUsable, tokenExpiry } from './token.rules';

/** One-time tokens sent by email. Only the SHA-256 hash is stored. */
@Injectable()
export class TokensService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issues a token and returns its raw value for the link. Earlier unused tokens of the
   * same kind stop working: only the latest letter's link is valid.
   */
  async issue(userId: string, type: TokenType): Promise<string> {
    const token = generateToken();
    await this.prisma.$transaction([
      this.prisma.userToken.deleteMany({
        where: { userId, type, usedAt: null },
      }),
      this.prisma.userToken.create({
        data: {
          userId,
          type,
          tokenHash: hashToken(token),
          expiresAt: tokenExpiry(type, new Date()),
        },
      }),
    ]);
    return token;
  }

  /** Cheap check before expensive work (hashing a password); does not consume the token. */
  async assertUsable(token: string, type: TokenType): Promise<void> {
    await this.findUsable(this.prisma, token, type);
  }

  /**
   * Marks the token as used and returns its user. Call inside a transaction together with
   * the change the token authorises, so a failure leaves the token usable.
   */
  async consume(
    tx: Prisma.TransactionClient,
    token: string,
    type: TokenType,
  ): Promise<string> {
    const record = await this.findUsable(tx, token, type);
    // The condition `usedAt: null` makes concurrent use of one token succeed only once.
    const { count } = await tx.userToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count !== 1) throw invalidToken();
    return record.userId;
  }

  private async findUsable(
    client: Prisma.TransactionClient | PrismaService,
    token: string,
    type: TokenType,
  ) {
    const record = await client.userToken.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        userId: true,
        type: true,
        usedAt: true,
        expiresAt: true,
      },
    });
    if (!record || !isTokenUsable(record, type, new Date())) {
      throw invalidToken();
    }
    return record;
  }
}

function invalidToken(): AppException {
  return new AppException(ErrorCode.TOKEN_INVALID, HttpStatus.BAD_REQUEST);
}
