import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadEnv } from '../src/config/env';
import { api, bearer, closeApp, db, idOf, login, PASSWORD, testApp, uniq } from './helpers';

/**
 * A stand-in for the Keycloak Admin REST API (users only), so the staff sync is tested
 * without a real identity provider. Behaves like Keycloak where the sync depends on it:
 * usernames and emails are unique (409), q= searches attributes, Location carries the id.
 */
interface KcUser { id: string; username: string; email?: string; firstName?: string; lastName?: string; enabled?: boolean; emailVerified?: boolean; attributes?: Record<string, string[]> }
const users = new Map<string, KcUser>();
const loggedOut: string[] = [];
const actionEmails: { id: string; actions: string[]; clientId: string | null; lifespan: string | null }[] = [];
let failEmail = false;
let puts = 0;
let server: Server;
let base = '';
let n = 0;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, base);
    let body = '';
    for await (const c of req) body += c;
    const json = (status: number, v?: unknown, headers: Record<string, string> = {}) => void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(v === undefined ? '' : JSON.stringify(v));
    if (url.pathname === '/realms/synergyone/protocol/openid-connect/token') {
      const ok = req.headers.authorization === `Basic ${Buffer.from('peopletrack-sync:sync-secret').toString('base64')}`;
      return ok ? json(200, { access_token: 'kc-admin-token', expires_in: 300 }) : json(401, { error: 'unauthorized_client' });
    }
    if (req.headers.authorization !== 'Bearer kc-admin-token') return json(401);
    const m = /^\/admin\/realms\/synergyone\/users(?:\/([^/]+))?(\/logout|\/execute-actions-email)?$/.exec(url.pathname);
    if (!m) return json(404);
    const [, id, logout] = m;
    if (!id && req.method === 'GET') {
      let list = [...users.values()];
      const q = url.searchParams.get('q');
      if (q) {
        const [k, v] = q.split(':');
        list = list.filter((u) => u.attributes?.[k]?.includes(v));
      }
      const username = url.searchParams.get('username');
      if (username) list = list.filter((u) => u.username === username.toLowerCase());
      const email = url.searchParams.get('email');
      if (email) list = list.filter((u) => u.email === email.toLowerCase());
      return json(200, list);
    }
    if (!id && req.method === 'POST') {
      const u = JSON.parse(body) as KcUser;
      if ([...users.values()].some((x) => x.username === u.username.toLowerCase())) return json(409, { errorMessage: 'User exists with same username' });
      if (u.email && [...users.values()].some((x) => x.email === u.email)) return json(409, { errorMessage: 'User exists with same email' });
      const newId = `kc-${++n}`;
      users.set(newId, { ...u, username: u.username.toLowerCase(), id: newId });
      return json(201, undefined, { location: `${base}/admin/realms/synergyone/users/${newId}` });
    }
    const u = users.get(id);
    if (!u) return json(404, { error: 'User not found' });
    if (logout === '/logout' && req.method === 'POST') { loggedOut.push(id); return json(204); }
    if (logout === '/execute-actions-email' && req.method === 'PUT') {
      if (failEmail) return json(500, { errorMessage: 'Failed to send execute actions email' });
      actionEmails.push({ id, actions: JSON.parse(body) as string[], clientId: url.searchParams.get('client_id'), lifespan: url.searchParams.get('lifespan') });
      return json(204);
    }
    if (req.method === 'GET') return json(200, u);
    if (req.method === 'PUT') {
      const next = JSON.parse(body) as KcUser;
      if (next.email && [...users.values()].some((x) => x.id !== id && x.email === next.email)) return json(409, { errorMessage: 'User exists with same email' });
      puts++;
      users.set(id, { ...next, id, username: u.username });
      return json(204);
    }
    return json(405);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(loadEnv().idpSync, { url: base, realm: 'synergyone', clientId: 'peopletrack-sync', clientSecret: 'sync-secret' });
  // Single sign-on is on (only its settings are read here; nobody signs in through it).
  Object.assign(loadEnv().oidc, { issuer: `${base}/realms/synergyone`, clientId: 'peopletrack' });
});

afterAll(async () => {
  await closeApp();
  await new Promise((r) => server.close(r));
});

const B = '/api/v1';
async function hire(extra: Record<string, unknown> = {}) {
  const app = await testApp();
  const hr = await login(app, 'hr.manager');
  const res = await api(app).post(`${B}/employees`).set(bearer(hr)).send({ first_name: 'Sync', last_name: `Person${uniq()}`, employment_type: 'permanent', status: 'active', hire_date: '2024-02-05', position_id: await idOf(app, 'position', 'code', 'RN-MED'), ...extra });
  expect(res.status).toBe(201);
  return res.body as { id: string; staff_number: string };
}
const byStaff = (staff: string) => [...users.values()].find((u) => u.attributes?.employee_number?.includes(staff));
async function run(full = false) {
  const app = await testApp();
  const res = await api(app).post(`${B}/admin/idp-sync/run`).set(bearer(await login(app, 'admin'))).send({ full });
  expect(res.status).toBe(200);
  return res.body as { created: number; updated: number; disabled: number; unchanged: number; failed: number; linked: number; errors: { staff_number: string; error: string }[] };
}

describe('staff sync to the identity provider', () => {
  it('creates joiners with their job attributes, sends only changes, and re-sends everyone on a full pass', async () => {
    const app = await testApp();
    const e = await hire({ work_email: `sync.${uniq().toLowerCase()}@hospital.example` });
    const first = await run();
    expect(first.created).toBeGreaterThan(0);
    const u = byStaff(e.staff_number)!;
    expect(u).toMatchObject({ username: e.staff_number.toLowerCase(), enabled: true, emailVerified: true, firstName: 'Sync' });
    expect(u.attributes).toMatchObject({ peopletrack_employee_id: [e.id] });
    expect(u.attributes!.position).toBeTruthy();

    const before = puts;
    const again = await run();
    expect(again.created + again.updated + again.disabled).toBe(0);
    expect(puts).toBe(before);

    // A mover: new position goes out as an attribute on the same account.
    await db(app).query(`UPDATE employee SET position_id = $2 WHERE id = $1`, [e.id, await idOf(app, 'position', 'code', 'RN-SUR')]);
    const moved = await run();
    expect(moved.updated).toBe(1);
    expect(byStaff(e.staff_number)!.id).toBe(u.id);

    const full = await run(true);
    expect(full.updated).toBeGreaterThan(1);
    const status = (await api(app).get(`${B}/admin/idp-sync`).set(bearer(await login(app, 'admin')))).body;
    expect(status).toMatchObject({ enabled: true, realm: 'synergyone' });
    expect(status.last_run.full).toBe(true);
    expect((await api(app).get(`${B}/admin/idp-sync`).set(bearer(await login(app, 'hr.officer')))).status).toBe(403);
  });

  it('suspended and exited staff are disabled and signed out everywhere; never created if they were never there', async () => {
    const app = await testApp();
    const e = await hire();
    await run();
    const id = byStaff(e.staff_number)!.id;
    await db(app).query(`UPDATE employee SET status = 'suspended' WHERE id = $1`, [e.id]);
    const r = await run();
    expect(r.disabled).toBe(1);
    expect(users.get(id)!.enabled).toBe(false);
    expect(loggedOut).toContain(id);

    const gone = await hire({ status: 'active' });
    await db(app).query(`UPDATE employee SET status = 'exited', exit_date = current_date WHERE id = $1`, [gone.id]);
    await run();
    expect(byStaff(gone.staff_number)).toBeUndefined();
  });

  it('adopts an existing identity-provider user instead of duplicating it, keeping attributes it does not own', async () => {
    const e = await hire();
    users.set('kc-existing', { id: 'kc-existing', username: 'someone.already', enabled: true, attributes: { employee_number: [e.staff_number], locale: ['sw'] } });
    await run();
    const mine = [...users.values()].filter((u) => u.attributes?.employee_number?.includes(e.staff_number));
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: 'kc-existing', username: 'someone.already' });
    expect(mine[0].attributes!.locale).toEqual(['sw']);
    expect(mine[0].attributes!.peopletrack_employee_id).toEqual([e.id]);
  });

  it('links the PeopleTrack sign-in account to the identity-provider user', async () => {
    const app = await testApp();
    const e = await hire();
    const admin = await login(app, 'admin');
    const username = `sync.${uniq().toLowerCase()}`;
    const u = (await api(app).post(`${B}/users`).set(bearer(admin)).send({ username, display_name: 'Sync Linked', password: PASSWORD, roles: [{ role_id: await idOf(app, 'role', 'code', 'employee'), scope: 'own' }] })).body;
    await api(app).put(`${B}/employees/${e.id}/user`).set(bearer(admin)).send({ user_id: u.id });
    const r = await run();
    expect(r.linked).toBeGreaterThanOrEqual(1);
    const kc = byStaff(e.staff_number)!;
    expect(kc.username).toBe(username);
    const [row] = await db(app).query(`SELECT external_subject FROM user_account WHERE id = $1`, [u.id]);
    expect(row.external_subject).toBe(kc.id);

    // The realm is rebuilt: the old user is gone. A full pass re-creates it and moves the link.
    users.delete(kc.id);
    const again = await run(true);
    expect(again.linked).toBeGreaterThanOrEqual(1);
    const fresh = byStaff(e.staff_number)!;
    expect(fresh.id).not.toBe(kc.id);
    const [row2] = await db(app).query(`SELECT external_subject FROM user_account WHERE id = $1`, [u.id]);
    expect(row2.external_subject).toBe(fresh.id);
  });

  it('one person who cannot be sent is reported and retried; the rest go through', async () => {
    const app = await testApp();
    users.set('kc-taken', { id: 'kc-taken', username: 'taken.email', email: 'taken@hospital.example', enabled: true, attributes: {} });
    const bad = await hire({ work_email: 'taken@hospital.example' });
    const ok = await hire();
    const r = await run();
    expect(r.failed).toBe(1);
    expect(r.errors[0]).toMatchObject({ staff_number: bad.staff_number });
    expect(r.errors[0].error).toMatch(/same email/);
    expect(byStaff(ok.staff_number)).toBeTruthy();
    const status = (await api(app).get(`${B}/admin/idp-sync`).set(bearer(await login(app, 'admin')))).body;
    expect(status.failing.map((f: { staff_number: string }) => f.staff_number)).toContain(bad.staff_number);
    // Fixed at the identity provider: the next pass sends it.
    users.delete('kc-taken');
    expect((await run()).created).toBe(1);
    expect((await api(app).get(`${B}/admin/idp-sync`).set(bearer(await login(app, 'admin')))).body.failing.map((f: { staff_number: string }) => f.staff_number)).not.toContain(bad.staff_number);
  });
});

describe('adding single sign-on users', () => {
  const employeeRole = async () => (await db(await testApp()).query(`SELECT id FROM role WHERE code = 'employee'`))[0].id as string;
  const addUser = async (body: Record<string, unknown>) => {
    const app = await testApp();
    return api(app).post(`${B}/users`).set(bearer(await login(app, 'admin'))).send({ display_name: 'Grace Wanjiru Otieno', roles: [{ role_id: await employeeRole(), scope: 'own' }], ...body });
  };

  it('creates the SynergyOne ID account, emails a set-password link and links it; no PeopleTrack password', async () => {
    const app = await testApp();
    const name = `sso.new${uniq()}`.toLowerCase();
    const res = await addUser({ username: name, email: `${name}@hospital.example`, sign_in: 'sso' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ sign_in: 'sso', sso_linked: true, must_change_password: false, sso_setup: { account: 'created', email: 'sent' } });
    const kc = [...users.values()].find((u) => u.username === name)!;
    expect(kc).toMatchObject({ email: `${name}@hospital.example`, firstName: 'Grace', lastName: 'Wanjiru Otieno', enabled: true, emailVerified: true });
    expect(actionEmails.at(-1)).toEqual({ id: kc.id, actions: ['UPDATE_PASSWORD'], clientId: 'peopletrack', lifespan: String(3 * 24 * 3600) });
    const [row] = await db(app).query(`SELECT password_hash, external_subject FROM user_account WHERE id = $1`, [res.body.id]);
    expect(row).toEqual({ password_hash: null, external_subject: kc.id });
    // There is no password to guess.
    expect((await api(app).post(`${B}/auth/login`).send({ username: name, password: PASSWORD })).body.code).toBe('invalid_credentials');
    const listed = await api(app).get(`${B}/users`).query({ search: name }).set(bearer(await login(app, 'admin')));
    expect(listed.body.data[0]).toMatchObject({ sign_in: 'sso', sso_linked: true });
  });

  it('adopts an account already at SynergyOne ID (by username or email) without emailing', async () => {
    const name = `sso.known${uniq()}`.toLowerCase();
    users.set(`kc-${name}`, { id: `kc-${name}`, username: `other.${name}`, email: `${name}@hospital.example`, enabled: true });
    const before = actionEmails.length;
    const res = await addUser({ username: name, email: `${name}@hospital.example`, sign_in: 'sso' });
    expect(res.status).toBe(201);
    expect(res.body.sso_setup).toEqual({ account: 'existing', email: 'not_needed' });
    expect(actionEmails.length).toBe(before);
    const [row] = await db(await testApp()).query(`SELECT external_subject FROM user_account WHERE id = $1`, [res.body.id]);
    expect(row.external_subject).toBe(`kc-${name}`);
  });

  it('keeps the account when SynergyOne ID cannot send the email, and says so', async () => {
    failEmail = true;
    try {
      const name = `sso.nomail${uniq()}`.toLowerCase();
      const res = await addUser({ username: name, email: `${name}@hospital.example`, sign_in: 'sso' });
      expect(res.status).toBe(201);
      expect(res.body.sso_setup).toEqual({ account: 'created', email: 'failed' });
    } finally {
      failEmail = false;
    }
  });

  it('needs an email, no password, and single sign-on turned on', async () => {
    const name = `sso.bad${uniq()}`.toLowerCase();
    expect((await addUser({ username: name, sign_in: 'sso' })).status).toBe(422);
    expect((await addUser({ username: name, email: `${name}@hospital.example`, sign_in: 'sso', password: PASSWORD })).status).toBe(422);
    expect((await addUser({ username: name, email: `${name}@hospital.example` })).status).toBe(422); // a password user needs a password
    const issuer = loadEnv().oidc.issuer;
    loadEnv().oidc.issuer = null;
    try {
      const res = await addUser({ username: name, email: `${name}@hospital.example`, sign_in: 'sso' });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('sso_not_configured');
    } finally {
      loadEnv().oidc.issuer = issuer;
    }
    expect([...users.values()].some((u) => u.username === name)).toBe(false);
  });

  it('a password user can be switched to single sign-on: the password goes', async () => {
    const app = await testApp();
    const admin = await login(app, 'admin');
    const name = `sso.switch${uniq()}`.toLowerCase();
    const created = await addUser({ username: name, email: `${name}@hospital.example`, password: PASSWORD });
    expect(created.body).toMatchObject({ sign_in: 'password', sso_linked: false, sso_setup: null });
    const current = await api(app).get(`${B}/users/${created.body.id}`).set(bearer(admin));
    const res = await api(app).patch(`${B}/users/${created.body.id}`).set(bearer(admin)).set('If-Match', current.headers.etag).send({ sign_in: 'sso' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sign_in: 'sso', sso_linked: true, must_change_password: false, sso_setup: { account: 'created', email: 'sent' } });
    expect((await api(app).post(`${B}/auth/login`).send({ username: name, password: PASSWORD })).body.code).toBe('invalid_credentials');
    // Setting a password gives them password sign-in back.
    expect((await api(app).post(`${B}/users/${created.body.id}/password`).set(bearer(admin)).send({ password: 'Another#Password42' })).status).toBe(204);
    expect((await api(app).get(`${B}/users/${created.body.id}`).set(bearer(admin))).body.sign_in).toBe('password');
  });
});
