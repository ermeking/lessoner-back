import { Injectable } from '@nestjs/common';
import { Role } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service';
import {
  generateToken,
  hashToken,
  isSessionExpired,
  sessionExpiry,
  shouldExtendSession,
} from './session.rules';

export type SessionLookup =
  | { status: 'none' }
  | { status: 'blocked'; userId: string }
  | {
      status: 'ok';
      sessionId: string;
      user: { id: string; role: Role };
      /** True when the expiry was prolonged, so the cookie must be re-issued. */
      extended: boolean;
    };

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates a session and returns the raw token for the cookie; only its hash is stored. */
  async create(userId: string, userAgent?: string) {
    const token = generateToken();
    const now = new Date();
    await this.prisma.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        userAgent: userAgent?.slice(0, 255),
        expiresAt: sessionExpiry(now),
        lastUsedAt: now,
      },
    });
    return { token };
  }

  /** Finds the live session for a cookie token, prolonging it if it was last used over a day ago. */
  async lookup(token: string): Promise<SessionLookup> {
    const now = new Date();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        expiresAt: true,
        lastUsedAt: true,
        user: { select: { id: true, role: true, blockedAt: true } },
      },
    });
    if (!session) return { status: 'none' };

    if (isSessionExpired(session.expiresAt, now)) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      return { status: 'none' };
    }

    if (session.user.blockedAt) {
      await this.destroyAllForUser(session.user.id);
      return { status: 'blocked', userId: session.user.id };
    }

    const extended = shouldExtendSession(session.lastUsedAt, now);
    if (extended) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { lastUsedAt: now, expiresAt: sessionExpiry(now) },
      });
    }
    return {
      status: 'ok',
      sessionId: session.id,
      user: { id: session.user.id, role: session.user.role },
      extended,
    };
  }

  async destroy(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  async destroyAllForUser(userId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { userId } });
  }

  /** For password change: every session except the one the user is working in. */
  async destroyOthers(userId: string, keepSessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { userId, id: { not: keepSessionId } },
    });
  }
}
