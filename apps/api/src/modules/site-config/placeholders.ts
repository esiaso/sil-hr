import { Controller, Delete, Get, HttpCode, Injectable, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { z } from 'zod';
import { placeholderItem, type PlaceholderItem } from '@sil/hr-shared';
import { loadEnv } from '../../config/env';
import { RequirePermissions } from '../../common/decorators';
import { notFound, unprocessable } from '../../common/problem';
import { RequestContext } from '../../common/request-context';
import { ZResponse } from '../../common/zod';
import { writeAudit } from '../audit/audit.subscriber';
import { ProcurementClient } from '../lifecycle/procurement.client';
import { BUILT_IN_LOGOS, SettingsService } from '../settings/settings.module';

/**
 * Hospital facts and connections that were not known when PeopleTrack was set up, so they
 * hold editable placeholders: pay day, general ledger codes, medical limits, whether
 * outpatient claims need a pre-authorisation, the procurement clearance endpoint, the logos
 * and where SynergyOne ID (Keycloak) is hosted. This lists each one, whether it is still a
 * placeholder, and where to change it. What can be checked is checked; the rest an
 * administrator confirms by hand (stored under the setting key below, not in the settings list).
 */
const CONFIRMED_KEY = 'placeholders.confirmed';
type Confirmations = Record<string, { at: string; by: string | null }>;

const CONFIRMABLE = ['payroll.pay_day', 'medical.limits', 'medical.outpatient_pre_auth'] as const;

/** True when an issuer still points at the development Keycloak or an example host. */
export function isPlaceholderIssuer(issuer: string): boolean {
  let host: string;
  try { host = new URL(issuer).hostname.toLowerCase(); } catch { return true; }
  return ['localhost', '127.0.0.1', 'keycloak', 'host.docker.internal'].includes(host) || /(^|\.)example(\.|$)|tbd|to-confirm|placeholder/.test(host);
}

@Injectable()
export class PlaceholdersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly settings: SettingsService,
    private readonly procurement: ProcurementClient,
  ) {}

  private async confirmations(): Promise<Confirmations> {
    const [row] = await this.dataSource.query(`SELECT value FROM setting WHERE key = $1`, [CONFIRMED_KEY]);
    return (row?.value ?? {}) as Confirmations;
  }

  async list(): Promise<PlaceholderItem[]> {
    const confirmed = await this.confirmations();
    const stored = new Set<string>((await this.dataSource.query(`SELECT key FROM setting`)).map((r: { key: string }) => r.key));
    const items: PlaceholderItem[] = [];
    const add = (i: Omit<PlaceholderItem, 'confirmable' | 'confirmed_at' | 'confirmed_by'>) => {
      const confirmable = (CONFIRMABLE as readonly string[]).includes(i.code);
      const c = confirmable ? confirmed[i.code] : undefined;
      items.push({ ...i, status: c ? 'confirmed' : i.status, confirmable, confirmed_at: c?.at ?? null, confirmed_by: c?.by ?? null });
    };

    // ------------------------------------------------------------ payroll
    const payDay = await this.settings.get('payroll.pay_day');
    add({
      code: 'payroll.pay_day', area: 'Payroll', title: 'Pay day',
      status: stored.has('payroll.pay_day') ? 'set' : 'placeholder',
      detail: `${payDay === 0 ? 'The last working day of the month' : `Day ${payDay} of the month (moved back to the previous working day)`}${stored.has('payroll.pay_day') ? '' : ', the default'}.`,
      where: { label: 'Administration → Settings → payroll.pay_day', href: '/admin/settings#payroll.pay_day' },
      also: 'config/site.json → payroll.pay_day',
    });
    const gl: { key: string; debit_account: string | null; credit_account: string | null }[] = await this.dataSource.query(`SELECT key, debit_account, credit_account FROM gl_account_map ORDER BY key`);
    const tbd = gl.filter((g) => /^TBD/i.test(g.debit_account ?? '') || /^TBD/i.test(g.credit_account ?? ''));
    add({
      code: 'payroll.gl_codes', area: 'Payroll', title: 'General ledger codes for the payroll journal',
      status: !gl.length ? 'missing' : tbd.length ? 'placeholder' : 'set',
      detail: !gl.length ? 'No account codes yet.' : tbd.length ? `${tbd.length} of ${gl.length} still start with TBD: ${tbd.map((t) => t.key).join(', ')}.` : `All ${gl.length} filled in.`,
      where: { label: 'Payroll → Setup → Accounts', href: '/payroll/setup?tab=accounts' },
      also: 'config/site.json → payroll.chart_of_accounts',
    });

    // ------------------------------------------------------------ medical
    const [{ n: limitRules }] = await this.dataSource.query(`SELECT count(*)::int AS n FROM medical_limit_rule r JOIN medical_category c ON c.id = r.category_id JOIN medical_scheme s ON s.id = c.scheme_id WHERE s.status = 'active' AND (r.effective_to IS NULL OR r.effective_to >= CURRENT_DATE)`);
    add({
      code: 'medical.limits', area: 'Medical', title: 'Medical scheme categories and limits',
      status: limitRules ? 'placeholder' : 'missing',
      detail: limitRules ? `${limitRules} limit line(s) in force. The example figures are placeholders until the scheme's real limits are entered and confirmed.` : 'No medical scheme limits yet.',
      where: { label: 'Medical → Setup', href: '/medical/setup' },
      also: 'config/site.json → medical (dated by effective_from)',
    });
    const outpatient: { name: string; pre_auth_required: boolean }[] = await this.dataSource.query(`SELECT c.name, c.pre_auth_required FROM medical_category c JOIN medical_scheme s ON s.id = c.scheme_id WHERE s.status = 'active' AND c.status = 'active' AND (c.code ILIKE '%outpatient%' OR c.name ILIKE '%outpatient%') ORDER BY c.name`);
    add({
      code: 'medical.outpatient_pre_auth', area: 'Medical', title: 'Do outpatient claims need a pre-authorisation?',
      status: outpatient.length ? 'placeholder' : 'missing',
      detail: outpatient.length ? outpatient.map((c) => `${c.name}: ${c.pre_auth_required ? 'yes, claims settle an approved pre-authorisation' : 'no, claimed directly'}`).join('; ') + '.' : 'No outpatient cover category yet.',
      where: { label: 'Medical → Setup → edit the category → "Claims need an approved pre-authorisation"', href: '/medical/setup' },
      also: 'config/site.json → medical.schemes[].categories[].pre_auth_required',
    });

    // ------------------------------------------------------------ connections
    const proc = await this.procurement.connection();
    add({
      code: 'integrations.procurement', area: 'Connections', title: 'Procurement exit clearance endpoint',
      status: proc.url && proc.apiKey ? 'set' : 'missing',
      detail: proc.url ? `${proc.url} (from the ${proc.source === 'setting' ? 'setting' : 'environment'})${proc.apiKey ? '' : ', but PROCUREMENT_API_KEY is not set'}.` : 'Not connected: HR records the asset and petty cash check by hand at exit.',
      where: { label: 'Administration → Settings → integrations.procurement_url', href: '/admin/settings#integrations.procurement_url' },
      also: 'The API key is PROCUREMENT_API_KEY in .env (never stored in the database)',
    });
    const oidc = loadEnv().oidc;
    add({
      code: 'sso.host', area: 'Connections', title: 'Where SynergyOne ID (Keycloak) is hosted',
      status: !oidc.issuer || !oidc.clientId ? 'missing' : isPlaceholderIssuer(oidc.issuer) ? 'placeholder' : 'set',
      detail: !oidc.issuer || !oidc.clientId ? 'Single sign-on is off; staff sign in with PeopleTrack passwords.' : `${oidc.issuer}${isPlaceholderIssuer(oidc.issuer) ? ' (the development or example address)' : ''}.`,
      where: { label: 'OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and OIDC_REDIRECT_URIS in .env, then restart', href: null },
      also: 'docs/SSO.md and docs/PLACEHOLDERS.md list every variable',
    });

    // ------------------------------------------------------------ logos
    add({
      code: 'branding.hospital_logo', area: 'Logos', title: 'Hospital logo',
      status: (await this.settings.get('branding.hospital_logo')) ? 'set' : 'missing',
      detail: (await this.settings.get('branding.hospital_logo')) ? 'Uploaded.' : 'None yet: sign-in, careers and payslips show the hospital name alone.',
      where: { label: 'Administration → Settings → branding.hospital_logo', href: '/admin/settings#branding.hospital_logo' },
      also: 'config/site.json → branding.hospital_logo_file',
    });
    const productLogo = await this.settings.get('branding.product_logo');
    add({
      code: 'branding.product_logo', area: 'Logos', title: 'PeopleTrack logo',
      status: 'set',
      detail: productLogo === BUILT_IN_LOGOS.product ? 'The PeopleTrack icon from the SynergyOne brand sheet (the built-in default).' : 'A replacement mark is uploaded.',
      where: { label: 'Administration → Settings → branding.product_logo', href: '/admin/settings#branding.product_logo' },
      also: 'config/site.json → branding.product_logo_file',
    });
    return items;
  }

  async confirm(code: string, on: boolean): Promise<PlaceholderItem[]> {
    if (!(CONFIRMABLE as readonly string[]).includes(code)) {
      if ((await this.list()).some((i) => i.code === code)) throw unprocessable('not_confirmable', 'This one is checked automatically: change the value instead');
      throw notFound('Placeholder');
    }
    const all = await this.confirmations();
    if (on) all[code] = { at: new Date().toISOString(), by: RequestContext.get()?.actorName ?? null };
    else delete all[code];
    await this.dataSource.query(`INSERT INTO setting (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [CONFIRMED_KEY, JSON.stringify(all)]);
    await writeAudit(this.dataSource.manager, { action: on ? 'confirm' : 'unconfirm', entityType: 'Placeholder', entityId: '00000000-0000-0000-0000-000000000000', after: { code } });
    return this.list();
  }
}

@ApiTags('Administration')
@Controller('admin/placeholders')
export class PlaceholdersController {
  constructor(private readonly svc: PlaceholdersService) {}

  @Get()
  @RequirePermissions('setting:read')
  @ZResponse(z.array(placeholderItem), 200, 'Hospital facts and connections that still hold placeholders, and where to change each')
  list() {
    return this.svc.list();
  }

  @Post(':code/confirm')
  @RequirePermissions('setting:manage')
  @HttpCode(200)
  @ZResponse(z.array(placeholderItem), 200, 'Marks a placeholder that cannot be checked automatically as confirmed')
  confirm(@Param('code') code: string) {
    return this.svc.confirm(code, true);
  }

  @Delete(':code/confirm')
  @RequirePermissions('setting:manage')
  @ZResponse(z.array(placeholderItem), 200, 'Takes back a confirmation')
  unconfirm(@Param('code') code: string) {
    return this.svc.confirm(code, false);
  }
}
