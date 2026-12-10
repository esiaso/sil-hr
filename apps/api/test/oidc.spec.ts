import { generateKeyPairSync } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, SignJWT } from 'jose';
import { loadEnv } from '../src/config/env';
import { api, bearer, closeApp, db, login, PASSWORD, testApp } from './helpers';

/**
 * A minimal OpenID provider (discovery, JWKS, token endpoint) standing in for Keycloak,
 * so the relying-party flow is tested without the real IdP.
 */
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let server: Server;
let issuer = '';
const codes = new Map<string, { sub: string; email: string; nonce: string; sid?: string }>();

beforeAll(async () => {
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256', use: 'sig' };
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer);
    if (url.pathname.endsWith('/.well-known/openid-configuration')) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, end_session_endpoint: `${issuer}/logout` }));
    } else if (url.pathname.endsWith('/jwks')) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
    } else if (url.pathname.endsWith('/token')) {
      let body = '';
      for await (const c of req) body += c;
      const p = new URLSearchParams(body);
      const grant = codes.get(p.get('code') ?? '');
      if (!grant || !p.get('code_verifier')) return void res.writeHead(400).end('{"error":"invalid_grant"}');
      const idToken = await new SignJWT({ email: grant.email, email_verified: true, nonce: grant.nonce, ...(grant.sid ? { sid: grant.sid } : {}) })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer(issuer)
        .setAudience('sil-hr')
        .setSubject(grant.sub)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: 'x', id_token: idToken, token_type: 'Bearer' }));
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}/realms/sil`;
  Object.assign(loadEnv().oidc, { issuer, clientId: 'sil-hr', clientSecret: 'secret', redirectUris: ['http://localhost:3320/auth/oidc/callback'] });
});

afterAll(async () => {
  await closeApp();
  await new Promise((r) => server.close(r));
});

async function signIn(sub: string, email: string, sid?: string) {
  const app = await testApp();
  const start = await api(app).post('/api/v1/auth/oidc/start').send({ redirect_uri: 'http://localhost:3320/auth/oidc/callback' });
  expect(start.status).toBe(200);
  const url = new URL(start.body.authorization_url);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  const code = `code-${Math.random()}`;
  codes.set(code, { sub, email, nonce: url.searchParams.get('nonce')!, sid });
  return api(app).post('/api/v1/auth/oidc/callback').send({ code, state: start.body.state });
}

describe('OpenID Connect single sign-on', () => {
  it('advertises itself and refuses unregistered redirect URIs', async () => {
    const app = await testApp();
    expect((await api(app).get('/api/v1/auth/oidc/config')).body.enabled).toBe(true);
    expect((await api(app).post('/api/v1/auth/oidc/start').send({ redirect_uri: 'https://evil.example/cb' })).body.code).toBe('invalid_redirect_uri');
  });

  it('links an existing account by verified email the first time, then by subject; issues HR tokens', async () => {
    const app = await testApp();
    const first = await signIn('kc-sub-001', 'auditor@example.org');
    expect(first.status).toBe(200);
    expect(first.body.access_token).toBeTruthy();
    const [u] = await db(app).query(`SELECT external_subject FROM user_account WHERE username = 'auditor'`);
    expect(u.external_subject).toBe('kc-sub-001');
    // Later sign-ins match the subject even if the email changed at the IdP.
    expect((await signIn('kc-sub-001', 'renamed@example.org')).status).toBe(200);
    const me = await api(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${first.body.access_token}`);
    expect(me.body.username).toBe('auditor');
  });

  it('never creates accounts, and refuses replayed or unknown state', async () => {
    const app = await testApp();
    const unknown = await signIn('kc-sub-999', 'stranger@example.org');
    expect(unknown.status).toBe(403);
    expect(unknown.body.code).toBe('no_account');
    const replay = await api(app).post('/api/v1/auth/oidc/callback').send({ code: 'whatever', state: 'not-a-real-state-value' });
    expect(replay.body.code).toBe('oidc_state');
  });
});

/** A logout token as the identity provider would post it (OpenID Connect Back-Channel Logout). */
function logoutToken(claims: { sid?: string; sub?: string }, opts: { audience?: string; jti?: string } = {}) {
  const t = new SignJWT({ ...(claims.sid ? { sid: claims.sid } : {}), events: { 'http://schemas.openid.net/event/backchannel-logout': {} } })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(issuer)
    .setAudience(opts.audience ?? 'sil-hr')
    .setIssuedAt()
    .setJti(opts.jti ?? `jti-${Math.random()}`);
  if (claims.sub) t.setSubject(claims.sub);
  return t.sign(privateKey);
}

describe('single sign-out across the suite', () => {
  it('sign-out here hands the browser to the identity provider, with the ID token as a hint', async () => {
    const app = await testApp();
    const s = await signIn('kc-sub-rec', 'recruiter@example.org', 'idp-session-1');
    expect(s.status).toBe(200);
    const end = await api(app).get('/api/v1/auth/oidc/end-session').set(bearer(s.body.access_token));
    expect(end.status).toBe(200);
    const url = new URL(end.body.url);
    expect(url.pathname).toMatch(/\/logout$/);
    expect(url.searchParams.get('client_id')).toBe('sil-hr');
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe(loadEnv().oidc.postLogoutRedirectUri);
    expect(url.searchParams.get('id_token_hint')).toBeTruthy();
    // A password login has no identity-provider session to end.
    expect((await api(app).get('/api/v1/auth/oidc/end-session').set(bearer(await login(app, 'hr.officer')))).body.url).toBeNull();
  });

  it('a back-channel logout ends the matching PeopleTrack login at once, and only that one', async () => {
    const app = await testApp();
    const a = (await signIn('kc-sub-rec', 'recruiter@example.org', 'idp-session-A')).body;
    const b = (await signIn('kc-sub-rec', 'recruiter@example.org', 'idp-session-B')).body;
    const jti = `jti-${Math.random()}`;
    const res = await api(app).post('/api/v1/auth/oidc/backchannel-logout').type('form').send({ logout_token: await logoutToken({ sid: 'idp-session-A' }, { jti }) });
    expect(res.status).toBe(200);
    expect(res.body.ended).toBe(1);
    expect((await api(app).get('/api/v1/auth/me').set(bearer(a.access_token))).status).toBe(401);
    expect((await api(app).post('/api/v1/auth/refresh').send({ refresh_token: a.refresh_token })).status).toBe(401);
    expect((await api(app).get('/api/v1/auth/me').set(bearer(b.access_token))).status).toBe(200);
    // Each token once; forged or mis-addressed tokens are refused.
    expect((await api(app).post('/api/v1/auth/oidc/backchannel-logout').type('form').send({ logout_token: await logoutToken({ sid: 'idp-session-A' }, { jti }) })).status).toBe(400);
    expect((await api(app).post('/api/v1/auth/oidc/backchannel-logout').type('form').send({ logout_token: await logoutToken({ sid: 'idp-session-B' }, { audience: 'another-app' }) })).status).toBe(400);
    // By subject: every login of that person ends.
    const bySub = await api(app).post('/api/v1/auth/oidc/backchannel-logout').type('form').send({ logout_token: await logoutToken({ sub: 'kc-sub-rec' }) });
    expect(bySub.body.ended).toBeGreaterThanOrEqual(1);
    expect((await api(app).get('/api/v1/auth/me').set(bearer(b.access_token))).status).toBe(401);
  });
});

describe('password sign-in limited to break-glass administrators', () => {
  afterAll(async () => {
    const app = await testApp();
    await api(app).put('/api/v1/settings/security.password_login').set(bearer(await login(app, 'admin'))).send({ value: 'everyone' });
  });

  it('once set to admins only, staff use single sign-on; administrators keep a password', async () => {
    const app = await testApp();
    const admin = await login(app, 'admin');
    expect((await api(app).put('/api/v1/settings/security.password_login').set(bearer(admin)).send({ value: 'nobody' })).status).toBe(422);
    expect((await api(app).put('/api/v1/settings/security.password_login').set(bearer(admin)).send({ value: 'admins_only' })).status).toBe(200);
    expect((await api(app).get('/api/v1/auth/oidc/config')).body.password_login).toBe('admins_only');
    const staff = await api(app).post('/api/v1/auth/login').send({ username: 'hr.officer', password: PASSWORD });
    expect(staff.status).toBe(403);
    expect(staff.body.code).toBe('password_login_disabled');
    // A wrong password still answers as a wrong password: the policy reveals nothing.
    expect((await api(app).post('/api/v1/auth/login').send({ username: 'hr.officer', password: 'Wrong#Password1' })).body.code).toBe('invalid_credentials');
    expect((await api(app).post('/api/v1/auth/login').send({ username: 'admin', password: PASSWORD })).status).toBe(200);
    // A fresh account (other suites may already have linked the sample ones to another subject).
    const email = `sso.${Math.random().toString(36).slice(2, 8)}@example.org`;
    const u = await api(app).post('/api/v1/users').set(bearer(admin)).send({ username: email.split('@')[0], display_name: 'SSO Only', email, password: PASSWORD, roles: [{ role_id: (await db(app).query(`SELECT id FROM role WHERE code = 'employee'`))[0].id, scope: 'own' }] });
    expect(u.status).toBe(201);
    await db(app).query(`UPDATE user_account SET must_change_password = false WHERE id = $1`, [u.body.id]);
    expect((await api(app).post('/api/v1/auth/login').send({ username: email, password: PASSWORD })).body.code).toBe('password_login_disabled');
    expect((await signIn(`kc-sub-${email}`, email)).status).toBe(200);
  });
});

describe('single sign-on users without the staff sync', () => {
  it('are added with no password and link to their identity at first sign-in, by email', async () => {
    const app = await testApp();
    const admin = await login(app, 'admin');
    const email = `sso.nosync.${Math.random().toString(36).slice(2, 8)}@example.org`;
    const u = await api(app).post('/api/v1/users').set(bearer(admin)).send({ username: email.split('@')[0], display_name: 'No Sync', email, sign_in: 'sso', roles: [] });
    expect(u.status).toBe(201);
    expect(u.body).toMatchObject({ sign_in: 'sso', sso_linked: false, must_change_password: false, sso_setup: null });
    const signedIn = await signIn(`kc-sub-${email}`, email);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.must_change_password).toBe(false);
    expect((await api(app).get(`/api/v1/users/${u.body.id}`).set(bearer(admin))).body.sso_linked).toBe(true);
  });
});
