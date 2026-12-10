import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppException } from '../../common/app-exception';
import { BackgroundService } from '../../common/background.service';
import {
  ME_SELECT,
  type MeSource,
  toMeSource,
} from '../../common/dto/me-response.dto';
import { ErrorCode } from '../../common/error-codes';
import { hashPassword, verifyPassword } from '../../common/password';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { type MailRecipient, MailService } from '../mail/mail.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { SessionService } from './session.service';
import { TokensService } from './tokens.service';

export interface AuthResult {
  user: MeSource;
  /** Raw session token for the cookie. */
  token: string;
}

@Injectable()
export class AuthService {
  // Verified against when the email is unknown, so a missing account takes as long as a wrong password.
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly tokens: TokensService,
    private readonly mail: MailService,
    private readonly background: BackgroundService,
  ) {}

  async register(dto: RegisterDto, userAgent?: string): Promise<AuthResult> {
    const email = dto.email.toLowerCase();
    const passwordHash = await hashPassword(dto.password);

    let user: MeSource;
    try {
      user = toMeSource(
        await this.prisma.user.create({
          data: { email, name: dto.name, locale: dto.locale, passwordHash },
          select: ME_SELECT,
        }),
      );
    } catch (error) {
      // Two simultaneous registrations with one email: the unique index decides.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppException(ErrorCode.EMAIL_TAKEN, HttpStatus.CONFLICT);
      }
      throw error;
    }

    const { token } = await this.sessions.create(user.id, userAgent);
    // The letter must not slow down or break registration.
    this.background.run('verify-email', () =>
      this.issueAndSendVerification(user),
    );
    return { user, token };
  }

  async login(dto: LoginDto, userAgent?: string): Promise<AuthResult> {
    const found = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
      select: { ...ME_SELECT, blockedAt: true },
    });

    // Unknown email and a Google-only account (no password) go through the same
    // argon2 work as a wrong password: same response, comparable time.
    const hashToCheck = found?.passwordHash ?? (await this.getDummyHash());
    const passwordOk = await verifyPassword(hashToCheck, dto.password);
    if (!found || !found.passwordHash || !passwordOk) {
      throw new AppException(
        ErrorCode.INVALID_CREDENTIALS,
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Checked only after the password, so the block status is not revealed to strangers.
    if (found.blockedAt) {
      await this.sessions.destroyAllForUser(found.id);
      throw new AppException(ErrorCode.USER_BLOCKED, HttpStatus.FORBIDDEN);
    }

    const { token } = await this.sessions.create(found.id, userAgent);
    // toMeSource drops the hash: it must never travel further.
    return { user: toMeSource(found), token };
  }

  logout(sessionId: string): Promise<void> {
    return this.sessions.destroy(sessionId);
  }

  logoutAll(userId: string): Promise<void> {
    return this.sessions.destroyAllForUser(userId);
  }

  async me(userId: string): Promise<MeSource> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: ME_SELECT,
    });
    if (!user) {
      // The session outlived its user; cannot happen with ON DELETE CASCADE, but fail closed.
      throw new AppException(ErrorCode.UNAUTHORIZED, HttpStatus.UNAUTHORIZED);
    }
    return toMeSource(user);
  }

  /** For a signed-in user who asks for the letter again. Already verified: nothing to do. */
  async sendVerifyEmail(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        locale: true,
        emailVerifiedAt: true,
      },
    });
    if (!user || user.emailVerifiedAt) return;
    await this.issueAndSendVerification(user);
  }

  async verifyEmail(token: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const userId = await this.tokens.consume(tx, token, 'EMAIL_VERIFY');
      await tx.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      });
    });
  }

  /**
   * Returns at once; the lookup and the letter happen in the background, so neither the
   * answer nor its time reveals whether the email is registered.
   */
  forgotPassword(email: string): void {
    this.background.run('password-reset', async () => {
      const user = await this.prisma.user.findUnique({
        where: { email: email.toLowerCase() },
        select: {
          id: true,
          name: true,
          email: true,
          locale: true,
          blockedAt: true,
        },
      });
      if (!user || user.blockedAt) return;
      const token = await this.tokens.issue(user.id, 'PASSWORD_RESET');
      await this.mail.sendPasswordReset(user, token);
    });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    // Reject a bad link before spending argon2 time on it.
    await this.tokens.assertUsable(token, 'PASSWORD_RESET');
    const passwordHash = await hashPassword(password);

    await this.prisma.$transaction(async (tx) => {
      const userId = await this.tokens.consume(tx, token, 'PASSWORD_RESET');
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      // Whoever knew the old password (or stole a session) is signed out everywhere.
      await tx.session.deleteMany({ where: { userId } });
      await tx.userToken.deleteMany({
        where: { userId, type: 'PASSWORD_RESET', usedAt: null },
      });
    });
  }

  private async issueAndSendVerification(
    user: MailRecipient & { id: string },
  ): Promise<void> {
    const token = await this.tokens.issue(user.id, 'EMAIL_VERIFY');
    await this.mail.sendVerifyEmail(user, token);
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= hashPassword(randomBytes(16).toString('hex'));
    return this.dummyHash;
  }
}
