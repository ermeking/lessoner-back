import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../../common/app-exception';
import { ErrorCode } from '../../../common/error-codes';
import { Locale, Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service';
import { SessionService } from '../session.service';
import {
  GoogleOAuthClient,
  GoogleOAuthError,
  GoogleProfile,
} from './google-oauth.client';
import { decodeFlowCookie, encodeFlowCookie } from './google-flow.cookie';
import {
  localeFromPath,
  planGoogleLogin,
  resolveRedirect,
} from './google.rules';

const PROVIDER = 'google';

@Injectable()
export class GoogleAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly google: GoogleOAuthClient,
  ) {}

  /** The Google page to send the browser to, and the cookie that remembers this attempt. */
  async start(redirect: string | undefined) {
    this.assertEnabled();
    const target = resolveRedirect(redirect);
    let started: Awaited<ReturnType<GoogleOAuthClient['begin']>>;
    try {
      started = await this.google.begin();
    } catch (error) {
      if (error instanceof GoogleOAuthError) throw oauthFailed();
      throw error;
    }
    const { url, flow } = started;
    return {
      url,
      cookie: encodeFlowCookie({
        ...flow,
        redirect: target,
        locale: localeFromPath(target),
      }),
    };
  }

  /** Finishes the flow; returns the session token and the page to send the user to. */
  async finish(
    rawCookie: unknown,
    query: string,
    userAgent: string | undefined,
  ): Promise<{ token: string; redirect: string }> {
    this.assertEnabled();
    const flow = decodeFlowCookie(rawCookie);
    if (!flow) throw oauthFailed();

    let profile: GoogleProfile;
    try {
      profile = await this.google.complete(query, flow);
    } catch (error) {
      if (error instanceof GoogleOAuthError) throw oauthFailed();
      throw error;
    }
    // Google must vouch for the mailbox: otherwise anyone could claim someone else's email.
    if (!profile.emailVerified) throw oauthFailed();

    const userId = await this.resolveUser(profile, flow.locale as Locale);
    const { token } = await this.sessions.create(userId, userAgent);
    return { token, redirect: resolveRedirect(flow.redirect) };
  }

  private assertEnabled(): void {
    if (!this.google.enabled) {
      throw new AppException(ErrorCode.NOT_FOUND, HttpStatus.NOT_FOUND);
    }
  }

  /** Two first-time sign-ins with one email at once: the loser of the race retries as a link. */
  private async resolveUser(
    profile: GoogleProfile,
    locale: Locale,
  ): Promise<string> {
    try {
      return await this.signInOrCreate(profile, locale);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return this.signInOrCreate(profile, locale);
      }
      throw error;
    }
  }

  private signInOrCreate(
    profile: GoogleProfile,
    locale: Locale,
  ): Promise<string> {
    const email = profile.email.trim().toLowerCase();
    return this.prisma.$transaction(async (tx) => {
      const linked = await tx.oAuthAccount.findUnique({
        where: {
          provider_providerUserId: {
            provider: PROVIDER,
            providerUserId: profile.sub,
          },
        },
        select: { user: { select: { id: true, blockedAt: true } } },
      });
      const byEmail = linked
        ? null
        : await tx.user.findUnique({
            where: { email },
            select: { id: true, blockedAt: true, emailVerifiedAt: true },
          });

      const plan = planGoogleLogin({
        linkedUser: linked && {
          id: linked.user.id,
          blocked: linked.user.blockedAt !== null,
        },
        emailUser: byEmail && {
          id: byEmail.id,
          blocked: byEmail.blockedAt !== null,
          emailVerified: byEmail.emailVerifiedAt !== null,
        },
      });

      switch (plan.kind) {
        case 'BLOCKED':
          // Thrown inside the transaction: nothing is linked or changed.
          throw new AppException(ErrorCode.USER_BLOCKED, HttpStatus.FORBIDDEN);

        case 'SIGN_IN':
          return plan.userId;

        case 'LINK':
          await tx.oAuthAccount.create({
            data: {
              userId: plan.userId,
              provider: PROVIDER,
              providerUserId: profile.sub,
            },
          });
          return plan.userId;

        case 'LINK_AND_TAKE_OVER':
          // Whoever registered this email never proved they own it. Google did, so the
          // account now belongs to the Google user: no password, and no session or
          // pending letter made before this moment survives.
          await tx.oAuthAccount.create({
            data: {
              userId: plan.userId,
              provider: PROVIDER,
              providerUserId: profile.sub,
            },
          });
          await tx.user.update({
            where: { id: plan.userId },
            data: { passwordHash: null, emailVerifiedAt: new Date() },
          });
          await tx.session.deleteMany({ where: { userId: plan.userId } });
          await tx.userToken.deleteMany({ where: { userId: plan.userId } });
          return plan.userId;

        case 'CREATE': {
          const user = await tx.user.create({
            data: {
              email,
              name: displayName(profile, email),
              locale,
              emailVerifiedAt: new Date(),
              oauthAccounts: {
                create: { provider: PROVIDER, providerUserId: profile.sub },
              },
            },
            select: { id: true },
          });
          return user.id;
        }
      }
    });
  }
}

function oauthFailed(): AppException {
  return new AppException(ErrorCode.OAUTH_FAILED, HttpStatus.BAD_REQUEST);
}

/** Google's name, or the part of the email before "@", cut to the length the API allows. */
function displayName(profile: GoogleProfile, email: string): string {
  const name = (profile.name ?? '').trim() || email.split('@')[0];
  return name.slice(0, 100);
}
