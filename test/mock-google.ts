import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GoogleOAuthSettings } from '../src/modules/auth/google/google-oauth.client';

export interface MockGoogleAccount {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string;
}

interface IssuedCode {
  account: MockGoogleAccount;
  codeChallenge: string;
  nonce: string;
  redirectUri: string;
  /** Test knob: put a different nonce into the ID token. */
  idTokenNonce?: string;
}

const CLIENT_ID = 'test-client-id';
const CLIENT_SECRET = 'test-client-secret';

/**
 * A stand-in for Google: serves the OIDC discovery document and the token endpoint on
 * localhost, and checks what a real provider checks (PKCE, client secret, redirect URI,
 * single use of the code). The ID token is not signed: openid-client does not check the
 * signature of a token received straight from the token endpoint.
 */
export class MockGoogle {
  private server?: Server;
  private baseUrl = '';
  private readonly codes = new Map<string, IssuedCode>();

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req).then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(0, '127.0.0.1', resolve),
    );
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  /** Settings for the app under test, pointing at this mock instead of Google. */
  settings(redirectUri: string): GoogleOAuthSettings {
    return {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      redirectUri,
      issuer: new URL(this.baseUrl),
      allowInsecureRequests: true,
    };
  }

  /**
   * What the user does on Google's page: agrees to sign in as `account`.
   * Returns the `code` that Google would put in the callback address.
   */
  approve(
    authorizationUrl: string,
    account: MockGoogleAccount,
    options: { idTokenNonce?: string } = {},
  ): string {
    const params = new URL(authorizationUrl).searchParams;
    expectParam(params.get('client_id'), CLIENT_ID);
    expectParam(params.get('response_type'), 'code');
    expectParam(params.get('code_challenge_method'), 'S256');
    const code = randomBytes(16).toString('hex');
    this.codes.set(code, {
      account,
      codeChallenge: params.get('code_challenge')!,
      nonce: params.get('nonce')!,
      redirectUri: params.get('redirect_uri')!,
      idTokenNonce: options.idTokenNonce,
    });
    return code;
  }

  private async handle(
    req: IncomingMessage,
  ): Promise<{ status: number; body: unknown }> {
    if (req.url === '/.well-known/openid-configuration') {
      return {
        status: 200,
        body: {
          issuer: this.baseUrl,
          authorization_endpoint: `${this.baseUrl}/authorize`,
          token_endpoint: `${this.baseUrl}/token`,
          jwks_uri: `${this.baseUrl}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
        },
      };
    }
    if (req.url === '/token' && req.method === 'POST') {
      return this.token(await readForm(req));
    }
    return { status: 404, body: { error: 'not_found' } };
  }

  private token(form: URLSearchParams): { status: number; body: unknown } {
    const fail = (error: string) => ({ status: 400, body: { error } });
    if (form.get('grant_type') !== 'authorization_code')
      return fail('unsupported_grant_type');
    if (
      form.get('client_id') !== CLIENT_ID ||
      form.get('client_secret') !== CLIENT_SECRET
    ) {
      return { status: 401, body: { error: 'invalid_client' } };
    }
    const code = form.get('code') ?? '';
    const issued = this.codes.get(code);
    // A code works once, like at Google.
    this.codes.delete(code);
    if (!issued) return fail('invalid_grant');
    if (form.get('redirect_uri') !== issued.redirectUri)
      return fail('invalid_grant');
    const verifier = form.get('code_verifier') ?? '';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (challenge !== issued.codeChallenge) return fail('invalid_grant');

    const now = Math.floor(Date.now() / 1000);
    return {
      status: 200,
      body: {
        access_token: randomBytes(16).toString('hex'),
        token_type: 'Bearer',
        expires_in: 3600,
        id_token: unsignedJwt({
          iss: this.baseUrl,
          aud: CLIENT_ID,
          iat: now,
          exp: now + 3600,
          nonce: issued.idTokenNonce ?? issued.nonce,
          ...issued.account,
          email_verified: issued.account.email_verified ?? true,
        }),
      },
    };
  }
}

function expectParam(actual: string | null, expected: string): void {
  if (actual !== expected) {
    throw new Error(
      `Authorization request: expected ${expected}, got ${actual}`,
    );
  }
}

function unsignedJwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'RS256', typ: 'JWT' })}.${part(payload)}.mock-signature`;
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}
