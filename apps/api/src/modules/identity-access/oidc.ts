import { Controller, Get, HttpCode, Injectable, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import type Redis from 'ioredis';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { LoginOutcome, loginResponse } from '@sil/hr-shared';
import { loadEnv } from '../../config/env';
import { AllowPendingPassword, Public, UsersOnly } from '../../common/decorators';
import { ProblemException, unauthorised } from '../../common/problem';
import { InjectRedis } from '../../common/redis';
import { ZBody, ZResponse } from '../../common/zod';
import { writeAudit } from '../audit/audit.subscriber';
import { SettingsService } from '../settings/settings.module';
import type { AuthedRequest } from './auth.guard';
import { AuthService, clientInfo } from './auth.service';
import { LoginHistory, User } from './identity.entities';

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

const STATE_TTL = 600;

/**
 * OpenID Connect relying party (authorization code flow with PKCE). Staff sign in at the
 * organisation's identity provider; HR maps the returned identity to an existing user
 * account (by subject, or the first time by verified email) and issues its own tokens.
 * Accounts are never created here: HR provisions the identity provider (SCIM), not the
 * other way round. Local passwords keep working as a fallback.
 */
@Injectable()
export class OidcService {
  private discovery: Discovery | null = null;
  private jwks: JWTVerifyGetKey | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRedis() private readonly redis: Redis,
    private readonly auth: AuthService,
  ) {}

  get enabled(): boolean {
    const o = loadEnv().oidc;
    return !!(o.issuer && o.clientId);
  }

  private async meta(): Promise<Discovery> {
    if (this.discovery) return this.discovery;
    const o = loadEnv().oidc;
    const res = await fetch(`${o.issuer!.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!res?.ok) throw new ProblemException(503, 'idp_unavailable', 'The identity provider cannot be reached; sign in with your password');
    this.discovery = (await res.json()) as Discovery;
    this.jwks = createRemoteJWKSet(new URL(this.discovery.jwks_uri));
    return this.discovery;
  }

  /** Starts a sign-in: returns the IdP URL; state, nonce and the PKCE verifier wait in Redis. */
  async start(redirectUri: string): Promise<{ authorization_url: string; state: string }> {
    if (!this.enabled) throw new ProblemException(404, 'oidc_disabled', 'Single sign-on is not configured');
    const d = await this.meta();
    const o = loadEnv().oidc;
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    await this.redis.set(`silhr:oidc:${state}`, JSON.stringify({ nonce, verifier, redirectUri }), 'EX', STATE_TTL);
    const url = new URL(d.authorization_endpoint);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: o.clientId!,
      redirect_uri: redirectUri,
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    }).toString();
    return { authorization_url: url.toString(), state };
  }

  async callback(code: string, state: string) {
    const saved = await this.redis.getdel(`silhr:oidc:${state}`);
    if (!saved) throw unauthorised('This sign-in link has expired; start again', 'oidc_state');
    const { nonce, verifier, redirectUri } = JSON.parse(saved) as { nonce: string; verifier: string; redirectUri: string };
    const d = await this.meta();
    const o = loadEnv().oidc;
    const res = await fetch(d.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...(o.clientSecret ? { authorization: `Basic ${Buffer.from(`${encodeURIComponent(o.clientId!)}:${encodeURIComponent(o.clientSecret)}`).toString('base64')}` } : {}) },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, ...(o.clientSecret ? {} : { client_id: o.clientId! }) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw unauthorised('The identity provider refused the sign-in', 'oidc_token');
    const tokens = (await res.json()) as { id_token?: string };
    if (!tokens.id_token) throw unauthorised('No identity token returned', 'oidc_token');
    let claims: { sub: string; sid?: string; email?: string; email_verified?: boolean; nonce?: string; preferred_username?: string };
    try {
      claims = (await jwtVerify(tokens.id_token, this.jwks!, { issuer: d.issuer, audience: o.clientId! })).payload as typeof claims;
    } catch {
      throw unauthorised('The identity token is not valid', 'oidc_id_token');
    }
    if (claims.nonce !== nonce) throw unauthorised('The identity token does not match this sign-in', 'oidc_nonce');

    const repo = this.dataSource.getRepository(User);
    let user = await repo.findOneBy({ externalSubject: claims.sub });
    if (!user && claims.email && claims.email_verified !== false) {
      user = await repo.createQueryBuilder('u').where('lower(u.email) = lower(:e)', { e: claims.email }).andWhere('u.external_subject IS NULL').getOne();
      if (user) {
        user.externalSubject = claims.sub;
        await repo.save(user);
        await writeAudit(this.dataSource.manager, { action: 'sso_linked', entityType: 'User', entityId: user.id, after: { issuer: d.issuer } });
      }
    }
    const who = claims.email ?? claims.preferred_username ?? claims.sub;
    if (!user) {
      await this.dataSource.getRepository(LoginHistory).insert({ userId: null, username: who.slice(0, 200), outcome: LoginOutcome.BAD_CREDENTIALS, method: 'oidc', ...clientInfo() });
      throw new ProblemException(403, 'no_account', 'You signed in at the identity provider, but there is no PeopleTrack account for you. Ask HR.');
    }
    if (user.status !== 'active') throw new ProblemException(403, 'account_disabled', 'This account is disabled');
    return this.auth.completeExternal(user, 'oidc', clientInfo(), { issuer: d.issuer, subject: claims.sub, sid: claims.sid ?? null, idToken: tokens.id_token });
  }

  /**
   * OpenID Connect Back-Channel Logout 1.0: the identity provider posts a signed logout token
   * when a person signs out there (or an admin ends their sessions). The matching PeopleTrack
   * logins end at once: their refresh tokens are revoked, and access tokens carrying that
   * session stop working on the next request.
   */
  async backchannelLogout(logoutToken: string): Promise<number> {
    if (!this.enabled) throw new ProblemException(404, 'oidc_disabled', 'Single sign-on is not configured');
    const d = await this.meta();
    let claims: { sub?: string; sid?: string; jti?: string; nonce?: unknown; events?: Record<string, unknown> };
    try {
      claims = (await jwtVerify(logoutToken, this.jwks!, { issuer: d.issuer, audience: loadEnv().oidc.clientId!, maxTokenAge: '10m' })).payload as typeof claims;
    } catch {
      throw new ProblemException(400, 'invalid_logout_token', 'The logout token is not valid');
    }
    if (!claims.events || !(BACKCHANNEL_EVENT in claims.events) || claims.nonce !== undefined || (!claims.sid && !claims.sub) || !claims.jti) {
      throw new ProblemException(400, 'invalid_logout_token', 'The logout token is not valid');
    }
    // Each logout token is used once.
    if ((await this.redis.set(`silhr:oidc:logout:${claims.jti}`, '1', 'EX', 900, 'NX')) !== 'OK') {
      throw new ProblemException(400, 'invalid_logout_token', 'That logout token was already used');
    }
    return this.auth.revokeExternal(d.issuer, claims.sid ? { sid: claims.sid } : { subject: claims.sub });
  }

  /**
   * Where to send the browser after signing out here, so the identity provider ends its own
   * session too (RP-initiated logout). Null when this login did not come from it.
   */
  async endSessionUrl(familyId: string | undefined): Promise<string | null> {
    if (!this.enabled) return null;
    const session = await this.auth.externalSession(familyId);
    if (!session) return null;
    const d = await this.meta().catch(() => null);
    if (!d?.end_session_endpoint || d.issuer !== session.issuer) return null;
    const o = loadEnv().oidc;
    const url = new URL(d.end_session_endpoint);
    url.search = new URLSearchParams({
      client_id: o.clientId!,
      post_logout_redirect_uri: o.postLogoutRedirectUri,
      ...(session.id_token ? { id_token_hint: session.id_token } : {}),
    }).toString();
    return url.toString();
  }
}

const BACKCHANNEL_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

@ApiTags('Auth')
@Controller('auth/oidc')
export class OidcController {
  constructor(
    private readonly oidc: OidcService,
    private readonly settings: SettingsService,
  ) {}

  @Get('config')
  @Public()
  @ZResponse(z.object({ enabled: z.boolean(), label: z.string(), password_login: z.enum(['everyone', 'admins_only']) }))
  async config() {
    return { enabled: this.oidc.enabled, label: loadEnv().oidc.label, password_login: this.oidc.enabled ? await this.settings.get('security.password_login') : 'everyone' };
  }

  @Post('backchannel-logout')
  @Public()
  @HttpCode(200)
  @ZResponse(z.object({ ended: z.number().int() }))
  async backchannelLogout(@ZBody(z.object({ logout_token: z.string().min(20).max(8000) })) dto: { logout_token: string }) {
    return { ended: await this.oidc.backchannelLogout(dto.logout_token) };
  }

  @Get('end-session')
  @UsersOnly()
  @AllowPendingPassword()
  @ZResponse(z.object({ url: z.string().nullable() }))
  async endSession(@Req() req: AuthedRequest) {
    return { url: await this.oidc.endSessionUrl(req.tokenSid) };
  }

  @Post('start')
  @Public()
  @HttpCode(200)
  @ZResponse(z.object({ authorization_url: z.string(), state: z.string() }))
  start(@ZBody(z.object({ redirect_uri: z.url() })) dto: { redirect_uri: string }) {
    const allowed = loadEnv().oidc.redirectUris;
    if (!allowed.includes(dto.redirect_uri)) throw new ProblemException(400, 'invalid_redirect_uri', 'That redirect URI is not registered');
    return this.oidc.start(dto.redirect_uri);
  }

  @Post('callback')
  @Public()
  @HttpCode(200)
  @ZResponse(loginResponse)
  callback(@ZBody(z.object({ code: z.string().min(1).max(4000), state: z.string().min(10).max(200) })) dto: { code: string; state: string }) {
    return this.oidc.callback(dto.code, dto.state);
  }
}

