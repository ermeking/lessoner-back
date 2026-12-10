import { HttpStatus, Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AppException } from '../../common/app-exception';
import { ErrorCode } from '../../common/error-codes';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { MeSource } from './dto/me-response.dto';
import { SessionService } from './session.service';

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

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= argon2.hash(
      randomBytes(16).toString('hex'),
      ARGON2_OPTIONS,
    );
    return this.dummyHash;
  }
}
