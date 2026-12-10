import { HttpStatus, Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AppException } from '../../common/app-exception';
import { BackgroundService } from '../../common/background.service';
import { ErrorCode } from '../../common/error-codes';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { MeSource } from './dto/me-response.dto';
import { SessionService } from './session.service';
import { TokensService } from './tokens.service';

const ARGON2_OPTIONS = { type: argon2.argon2id } as const;

const ME_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  locale: true,
  emailVerifiedAt: true,
} satisfies Prisma.UserSelect;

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
    const passwordHash = await argon2.hash(dto.password, ARGON2_OPTIONS);

    let user: MeSource;
    try {
      user = await this.prisma.user.create({
        data: { email, name: dto.name, locale: dto.locale, passwordHash },
        select: ME_SELECT,
      });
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
      select: { ...ME_SELECT, passwordHash: true, blockedAt: true },
    });

    // Unknown email and a Google-only account (no password) go through the same
    // argon2 work as a wrong password: same response, comparable time.
    const hashToCheck = found?.passwordHash ?? (await this.getDummyHash());
    const passwordOk = await argon2.verify(hashToCheck, dto.password);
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
    // Pick the public fields explicitly: passwordHash must never travel further.
    const user: MeSource = {
      id: found.id,
      name: found.name,
      email: found.email,
      role: found.role,
      locale: found.locale,
      emailVerifiedAt: found.emailVerifiedAt,
    };
    return { user, token };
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
    return user;
  }

  /** For a signed-in user who asks for the letter again. Already verified: nothing to do. */
  async sendVerifyEmail(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { ...ME_SELECT },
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
        select: { ...ME_SELECT, blockedAt: true },
      });
      if (!user || user.blockedAt) return;
      const token = await this.tokens.issue(user.id, 'PASSWORD_RESET');
      await this.mail.sendPasswordReset(user, token);
    });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    // Reject a bad link before spending argon2 time on it.
    await this.tokens.assertUsable(token, 'PASSWORD_RESET');
    const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);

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

  private async issueAndSendVerification(user: MeSource): Promise<void> {
    const token = await this.tokens.issue(user.id, 'EMAIL_VERIFY');
    await this.mail.sendVerifyEmail(user, token);
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= argon2.hash(
      randomBytes(16).toString('hex'),
      ARGON2_OPTIONS,
    );
    return this.dummyHash;
  }
}
