import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Configuration } from 'openid-client';

/** DI token: settings for Google sign-in, or null when it is not configured. */
export const GOOGLE_OAUTH_SETTINGS = Symbol('GOOGLE_OAUTH_SETTINGS');

export interface GoogleOAuthSettings {
  clientId: string;
  clientSecret: string;
  /** Where Google sends the browser back: `APP_URL/api/v1/auth/google/callback`. */
  redirectUri: string;
  issuer: URL;
  /** Only for the local mock of Google in tests (plain http). */
  allowInsecureRequests?: boolean;
}

export const GOOGLE_ISSUER = 'https://accounts.google.com';

/** What we keep between sending the user to Google and their return (in a short-lived cookie). */
export interface GoogleFlow {
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface GoogleProfile {
  /** Stable Google account id. */
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
}

/** The failure carries no detail for the user: the flow just did not work. */
export class GoogleOAuthError extends Error {}

type OpenIdClient = typeof import('openid-client');

/**
 * Authorization code flow with PKCE, state and nonce, done by openid-client.
 * The library is ESM-only, so it is loaded with a dynamic import.
 */
@Injectable()
export class GoogleOAuthClient {
  private readonly logger = new Logger(GoogleOAuthClient.name);
  private lib?: Promise<OpenIdClient>;
  private config?: Promise<Configuration>;

  constructor(
    @Inject(GOOGLE_OAUTH_SETTINGS)
    private readonly settings: GoogleOAuthSettings | null,
  ) {}

  get enabled(): boolean {
    return this.settings !== null;
  }

  async begin(): Promise<{ url: string; flow: GoogleFlow }> {
    try {
      const client = await this.load();
      const config = await this.getConfig();
      const flow: GoogleFlow = {
        state: client.randomState(),
        nonce: client.randomNonce(),
        codeVerifier: client.randomPKCECodeVerifier(),
      };
      const url = client.buildAuthorizationUrl(config, {
        redirect_uri: this.requireSettings().redirectUri,
        scope: 'openid email profile',
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: await client.calculatePKCECodeChallenge(
          flow.codeVerifier,
        ),
        code_challenge_method: 'S256',
      });
      return { url: url.href, flow };
    } catch (error) {
      // Most likely Google's discovery document could not be fetched.
      throw this.failure(error);
    }
  }

  /**
   * Checks state, exchanges the code (with the PKCE verifier) and validates the ID token
   * (issuer, audience, expiry, nonce). `query` is the callback's query string.
   */
  async complete(query: string, flow: GoogleFlow): Promise<GoogleProfile> {
    try {
      const client = await this.load();
      const config = await this.getConfig();
      const callbackUrl = new URL(this.requireSettings().redirectUri);
      callbackUrl.search = query;
      const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
        pkceCodeVerifier: flow.codeVerifier,
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims || typeof claims.email !== 'string') {
        throw new GoogleOAuthError('The ID token has no email');
      }
      return {
        sub: claims.sub,
        email: claims.email,
        emailVerified: claims.email_verified === true,
        name: typeof claims.name === 'string' ? claims.name : null,
      };
    } catch (error) {
      throw this.failure(error);
    }
  }

  /** Logs the kind of failure (never the code, state or tokens) and hides the rest. */
  private failure(error: unknown): GoogleOAuthError {
    this.logger.warn(
      `Google sign-in failed: ${error instanceof Error ? error.name : 'unknown error'}`,
    );
    return error instanceof GoogleOAuthError
      ? error
      : new GoogleOAuthError('Google sign-in failed');
  }

  private requireSettings(): GoogleOAuthSettings {
    if (!this.settings) throw new GoogleOAuthError('Google sign-in is off');
    return this.settings;
  }

  private load(): Promise<OpenIdClient> {
    this.lib ??= import('openid-client');
    return this.lib;
  }

  /** Discovery is done once; a failed attempt (network) is retried on the next request. */
  private getConfig(): Promise<Configuration> {
    this.config ??= this.discover().catch((error: unknown) => {
      this.config = undefined;
      throw error;
    });
    return this.config;
  }

  private async discover(): Promise<Configuration> {
    const client = await this.load();
    const settings = this.requireSettings();
    return client.discovery(
      settings.issuer,
      settings.clientId,
      settings.clientSecret,
      undefined,
      settings.allowInsecureRequests
        ? { execute: [client.allowInsecureRequests] }
        : undefined,
    );
  }
}
