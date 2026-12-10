import { Controller, Get, HttpCode, Injectable, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { loadEnv } from '../../config/env';
import { rootLogger } from '../../common/logger';
import { RequirePermissions } from '../../common/decorators';
import { ProblemException } from '../../common/problem';
import { ZBody, ZResponse } from '../../common/zod';
import { writeAudit } from '../audit/audit.subscriber';

/** Staff who may sign in to the suite; suspended and exited staff are disabled there. */
const ENABLED_STATUSES = ['onboarding', 'probation', 'active', 'on_notice'];
const LAST_RUN_KEY = 'idp_sync.last_run';
/** How long the "set your password" link for a new single sign-on user works: 3 days. */
const SETUP_LINK_LIFESPAN = 3 * 24 * 3600;
/** Attributes PeopleTrack owns on the identity-provider user; any others are left alone. */
const OWNED = ['employee_number', 'peopletrack_employee_id', 'department_code', 'department', 'branch_code', 'position'] as const;

export class IdpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

interface KcUser {
  id: string;
  username: string;
  email?: string;
  emailVerified?: boolean;
  firstName?: string;
  lastName?: string;
  enabled?: boolean;
  attributes?: Record<string, string[]>;
  [k: string]: unknown;
}

/** The few Keycloak Admin REST calls the sync needs, signed in as a service-account client. */
export class KeycloakAdmin {
  private token: { value: string; until: number } | null = null;

  constructor(private readonly cfg: { url: string; realm: string; clientId: string; clientSecret: string }) {}

  private get admin() {
    return `${this.cfg.url}/admin/realms/${encodeURIComponent(this.cfg.realm)}`;
  }

  private async bearer(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const res = await fetch(`${this.cfg.url}/realms/${encodeURIComponent(this.cfg.realm)}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${encodeURIComponent(this.cfg.clientId)}:${encodeURIComponent(this.cfg.clientSecret)}`).toString('base64')}` },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(10_000),
    }).catch((e: Error) => { throw new IdpError(503, `Identity provider unreachable: ${e.message}`); });
    if (!res.ok) throw new IdpError(res.status, `The identity provider refused the sync client (${res.status})`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, until: Date.now() + Math.max(10, body.expires_in - 30) * 1000 };
    return this.token.value;
  }

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    const res = await fetch(`${this.admin}${path}`, {
      method,
      headers: { authorization: `Bearer ${await this.bearer()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    }).catch((e: Error) => { throw new IdpError(503, `Identity provider unreachable: ${e.message}`); });
    if (res.status === 404 && method === 'GET') return res;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let msg = text;
      try { msg = (JSON.parse(text) as { errorMessage?: string; error?: string }).errorMessage ?? (JSON.parse(text) as { error?: string }).error ?? text; } catch { /* plain text */ }
      throw new IdpError(res.status, `${method} ${path.split('?')[0]}: ${res.status} ${msg}`.slice(0, 500));
    }
    return res;
  }

  async get(id: string): Promise<KcUser | null> {
    const res = await this.call('GET', `/users/${encodeURIComponent(id)}`);
    return res.status === 404 ? null : ((await res.json()) as KcUser);
  }

  async findByAttribute(name: string, value: string): Promise<KcUser | null> {
    const res = await this.call('GET', `/users?${new URLSearchParams({ q: `${name}:${value}`, exact: 'true', briefRepresentation: 'false', max: '2' })}`);
    const list = (await res.json()) as KcUser[];
    return list.find((u) => u.attributes?.[name]?.includes(value)) ?? null;
  }

  async findByUsername(username: string): Promise<KcUser | null> {
    const res = await this.call('GET', `/users?${new URLSearchParams({ username, exact: 'true', briefRepresentation: 'false' })}`);
    const list = (await res.json()) as KcUser[];
    return list.find((u) => u.username.toLowerCase() === username.toLowerCase()) ?? null;
  }

  async findByEmail(email: string): Promise<KcUser | null> {
    const res = await this.call('GET', `/users?${new URLSearchParams({ email, exact: 'true', briefRepresentation: 'false' })}`);
    const list = (await res.json()) as KcUser[];
    return list.find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
  }

  /** Has the identity provider email the user a link to do the given actions (e.g. set a password). */
  async executeActionsEmail(id: string, actions: string[], opts: { clientId?: string | null; lifespanSeconds?: number } = {}): Promise<void> {
    const qs = new URLSearchParams({ ...(opts.clientId ? { client_id: opts.clientId } : {}), ...(opts.lifespanSeconds ? { lifespan: String(opts.lifespanSeconds) } : {}) });
    await this.call('PUT', `/users/${encodeURIComponent(id)}/execute-actions-email${qs.size ? `?${qs}` : ''}`, actions);
  }

  async create(user: { username: string; [k: string]: unknown }): Promise<string> {
    const res = await this.call('POST', '/users', user);
    const id = res.headers.get('location')?.split('/').pop();
    if (id) return id;
    const found = await this.findByUsername(user.username);
    if (!found) throw new IdpError(500, 'Created the user but could not find it again');
    return found.id;
  }

  async update(user: KcUser): Promise<void> {
    await this.call('PUT', `/users/${encodeURIComponent(user.id)}`, user);
  }

  /** Ends every identity-provider session of the user (and so, by back-channel logout, every app's). */
  async logout(id: string): Promise<void> {
    await this.call('POST', `/users/${encodeURIComponent(id)}/logout`);
  }
}

interface Row {
  employee_id: string;
  staff_number: string;
  first_name: string;
  last_name: string;
  work_email: string | null;
  status: string;
  deleted: boolean;
  department_code: string | null;
  department: string | null;
  branch_code: string | null;
  position: string | null;
  user_id: string | null;
  username: string | null;
  external_subject: string | null;
  idp_user_id: string | null;
  synced_hash: string | null;
  was_enabled: boolean | null;
}

export interface SyncResult {
  at: string;
  full: boolean;
  created: number;
  updated: number;
  disabled: number;
  unchanged: number;
  failed: number;
  linked: number;
  errors: { staff_number: string; error: string }[];
}

/**
 * Pushes staff from PeopleTrack (the system of record) into the suite's identity provider,
 * Keycloak. Every pass compares each employee with what was last sent (a hash), so only
 * changes go out; a full pass (nightly) re-sends everyone to repair edits made in Keycloak.
 * Joiners get an account; movers get new department, branch and position attributes;
 * suspended and exited staff are disabled and signed out everywhere. Accounts are matched
 * by the employee_number attribute, then by username, so existing Keycloak users are
 * adopted rather than duplicated. A PeopleTrack sign-in account not yet linked to single
 * sign-on is linked to the Keycloak user here.
 */
@Injectable()
export class IdpSyncService {
  private kc: KeycloakAdmin | null = null;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  get enabled(): boolean {
    const c = loadEnv().idpSync;
    return !!(c.url && c.realm && c.clientId && c.clientSecret);
  }

  private client(): KeycloakAdmin {
    const c = loadEnv().idpSync;
    if (!this.enabled) throw new ProblemException(404, 'idp_sync_disabled', 'Staff sync to the identity provider is not configured (KEYCLOAK_SYNC_CLIENT_ID and KEYCLOAK_SYNC_CLIENT_SECRET)');
    this.kc ??= new KeycloakAdmin({ url: c.url!, realm: c.realm!, clientId: c.clientId!, clientSecret: c.clientSecret! });
    return this.kc;
  }

  /**
   * Makes sure a single sign-on user has an account at the identity provider and returns its id.
   * An account with the same username, or else the same email, is adopted as it is. Otherwise one
   * is created and the identity provider emails them a link to choose their password; a failed
   * email does not undo the account (the realm's email settings may be missing), it is reported.
   */
  async provisionAccount(u: { username: string; email: string; displayName: string }): Promise<{ id: string; account: 'created' | 'existing'; email: 'sent' | 'failed' | 'not_needed' }> {
    const kc = this.client();
    const found = (await kc.findByUsername(u.username)) ?? (await kc.findByEmail(u.email));
    if (found) return { id: found.id, account: 'existing', email: 'not_needed' };
    const [firstName, ...rest] = u.displayName.trim().split(/\s+/);
    const id = await kc.create({ username: u.username.toLowerCase(), email: u.email.toLowerCase(), emailVerified: true, firstName, lastName: rest.join(' ') || firstName, enabled: true });
    try {
      await kc.executeActionsEmail(id, ['UPDATE_PASSWORD'], { clientId: loadEnv().oidc.clientId, lifespanSeconds: SETUP_LINK_LIFESPAN });
      return { id, account: 'created', email: 'sent' };
    } catch (e) {
      rootLogger.warn({ err: (e as Error).message }, 'Identity provider could not email a new single sign-on user');
      return { id, account: 'created', email: 'failed' };
    }
  }

  /** For the scheduled job: does nothing (and counts nothing) when the sync is not configured. */
  async runScheduled(full: boolean): Promise<number> {
    if (!this.enabled) return 0;
    const r = await this.run(full);
    return r.created + r.updated + r.disabled;
  }

  async run(full = false): Promise<SyncResult> {
    const kc = this.client();
    const rows: Row[] = await this.dataSource.query(`
      SELECT e.id AS employee_id, e.staff_number, e.first_name, e.last_name, e.work_email, e.status, e.deleted_at IS NOT NULL AS deleted,
             d.code AS department_code, d.name AS department, b.code AS branch_code, p.title AS position,
             u.id AS user_id, u.username, u.external_subject,
             s.idp_user_id, s.synced_hash, s.enabled AS was_enabled
        FROM employee e
        LEFT JOIN department d ON d.id = e.department_id
        LEFT JOIN branch b ON b.id = e.branch_id
        LEFT JOIN position p ON p.id = e.position_id
        LEFT JOIN user_account u ON u.employee_id = e.id
        LEFT JOIN idp_sync_state s ON s.employee_id = e.id
       WHERE (e.deleted_at IS NULL AND e.status <> 'exited') OR s.employee_id IS NOT NULL
       ORDER BY e.staff_number`);
    const result: SyncResult = { at: new Date().toISOString(), full, created: 0, updated: 0, disabled: 0, unchanged: 0, failed: 0, linked: 0, errors: [] };

    for (const r of rows) {
      const enabled = !r.deleted && ENABLED_STATUSES.includes(r.status);
      const attributes: Record<(typeof OWNED)[number], string[]> = {
        employee_number: [r.staff_number],
        peopletrack_employee_id: [r.employee_id],
        department_code: r.department_code ? [r.department_code] : [],
        department: r.department ? [r.department] : [],
        branch_code: r.branch_code ? [r.branch_code] : [],
        position: r.position ? [r.position] : [],
      };
      const desired = {
        username: (r.username ?? r.staff_number).toLowerCase(),
        email: r.work_email?.toLowerCase() ?? undefined,
        firstName: r.first_name,
        lastName: r.last_name,
        enabled,
        attributes,
      };
      const hash = createHash('sha256').update(JSON.stringify(desired)).digest('hex');
      if (!full && hash === r.synced_hash && (r.idp_user_id || !enabled)) {
        result.unchanged++;
        continue;
      }
      try {
        let user = r.idp_user_id ? await kc.get(r.idp_user_id) : null;
        user ??= await kc.findByAttribute('employee_number', r.staff_number);
        user ??= await kc.findByUsername(desired.username);
        let id: string | null = user?.id ?? null;
        if (!user) {
          if (enabled) {
            id = await kc.create({ ...desired, emailVerified: !!desired.email });
            result.created++;
          }
        } else {
          const attrs: Record<string, string[]> = { ...(user.attributes ?? {}) };
          for (const k of OWNED) {
            if (attributes[k].length) attrs[k] = attributes[k];
            else delete attrs[k];
          }
          // The username is never renamed: other apps may key on it.
          await kc.update({ ...user, email: desired.email ?? user.email, emailVerified: desired.email ? true : user.emailVerified, firstName: desired.firstName, lastName: desired.lastName, enabled, attributes: attrs });
          if (!enabled && user.enabled !== false) {
            await kc.logout(user.id);
            result.disabled++;
          } else result.updated++;
        }
        // Link the sign-in account to this identity-provider user, so the first sign-on needs no
        // email match. An account linked to a user the identity provider no longer has (the
        // realm was rebuilt or the user deleted and re-created) is moved to the current one.
        const stale = id && r.user_id && r.external_subject && r.external_subject !== id && !(await kc.get(r.external_subject));
        if (id && r.user_id && (!r.external_subject || stale)) {
          // UPDATE … RETURNING answers [rows, count].
          const [, linked] = await this.dataSource.query(
            `UPDATE user_account SET external_subject = $2 WHERE id = $1 AND external_subject IS NOT DISTINCT FROM $3 AND NOT EXISTS (SELECT 1 FROM user_account WHERE external_subject = $2) RETURNING id`,
            [r.user_id, id, r.external_subject],
          );
          if (linked) {
            result.linked++;
            await writeAudit(this.dataSource.manager, { action: 'sso_linked', entityType: 'User', entityId: r.user_id, after: { via: 'idp_sync', ...(stale ? { replaced_missing_subject: true } : {}) } });
          }
        }
        await this.dataSource.query(
          `INSERT INTO idp_sync_state (employee_id, idp_user_id, synced_hash, enabled, synced_at, error, error_at) VALUES ($1, $2, $3, $4, now(), NULL, NULL)
           ON CONFLICT (employee_id) DO UPDATE SET idp_user_id = EXCLUDED.idp_user_id, synced_hash = EXCLUDED.synced_hash, enabled = EXCLUDED.enabled, synced_at = now(), error = NULL, error_at = NULL`,
          [r.employee_id, id, hash, enabled],
        );
      } catch (e) {
        if (e instanceof IdpError && (e.status === 503 || e.status === 401)) throw e; // the whole run cannot work; say so once
        const msg = (e as Error).message.slice(0, 500);
        result.failed++;
        if (result.errors.length < 20) result.errors.push({ staff_number: r.staff_number, error: msg });
        await this.dataSource.query(
          `INSERT INTO idp_sync_state (employee_id, enabled, error, error_at) VALUES ($1, $2, $3, now())
           ON CONFLICT (employee_id) DO UPDATE SET error = EXCLUDED.error, error_at = now()`,
          [r.employee_id, enabled, msg],
        );
      }
    }
    await this.dataSource.query(`INSERT INTO setting (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [LAST_RUN_KEY, JSON.stringify(result)]);
    if (result.failed) rootLogger.warn({ failed: result.failed }, 'Identity-provider sync: some staff could not be sent');
    return result;
  }

  async status() {
    const c = loadEnv().idpSync;
    const [last] = await this.dataSource.query(`SELECT value FROM setting WHERE key = $1`, [LAST_RUN_KEY]);
    const [counts] = await this.dataSource.query(`SELECT count(*) FILTER (WHERE idp_user_id IS NOT NULL AND enabled)::int AS enabled, count(*) FILTER (WHERE NOT enabled)::int AS disabled, count(*) FILTER (WHERE error IS NOT NULL)::int AS failing FROM idp_sync_state`);
    const failing: { staff_number: string; name: string; error: string; error_at: Date }[] = await this.dataSource.query(
      `SELECT e.staff_number, e.first_name || ' ' || e.last_name AS name, s.error, s.error_at FROM idp_sync_state s JOIN employee e ON e.id = s.employee_id WHERE s.error IS NOT NULL ORDER BY s.error_at DESC LIMIT 20`,
    );
    return {
      enabled: this.enabled,
      realm: c.realm,
      url: c.url,
      last_run: (last?.value as SyncResult | undefined) ?? null,
      accounts: counts as { enabled: number; disabled: number; failing: number },
      failing: failing.map((f) => ({ staff_number: f.staff_number, name: f.name, error: f.error, at: new Date(f.error_at).toISOString() })),
    };
  }
}

const syncResult = z.object({
  at: z.string(), full: z.boolean(), created: z.number().int(), updated: z.number().int(), disabled: z.number().int(), unchanged: z.number().int(), failed: z.number().int(), linked: z.number().int(),
  errors: z.array(z.object({ staff_number: z.string(), error: z.string() })),
});
const syncStatus = z.object({
  enabled: z.boolean(),
  realm: z.string().nullable(),
  url: z.string().nullable(),
  last_run: syncResult.nullable(),
  accounts: z.object({ enabled: z.number().int(), disabled: z.number().int(), failing: z.number().int() }),
  failing: z.array(z.object({ staff_number: z.string(), name: z.string(), error: z.string(), at: z.string() })),
});

@ApiTags('Admin: identity provider')
@Controller('admin/idp-sync')
export class IdpSyncController {
  constructor(private readonly sync: IdpSyncService) {}

  @Get()
  @RequirePermissions('user:manage')
  @ZResponse(syncStatus)
  status() {
    return this.sync.status();
  }

  /** Runs a pass now; `full` re-sends everyone, not only changes. */
  @Post('run')
  @RequirePermissions('user:manage')
  @HttpCode(200)
  @ZResponse(syncResult)
  async run(@ZBody(z.object({ full: z.boolean().default(false) })) dto: { full: boolean }) {
    try {
      return await this.sync.run(dto.full);
    } catch (e) {
      if (e instanceof IdpError) throw new ProblemException(502, 'idp_unavailable', e.message);
      throw e;
    }
  }
}
