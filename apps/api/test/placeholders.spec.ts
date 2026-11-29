import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brandPdf, drawLogo } from '../src/common/pdf';
import { ProcurementClient } from '../src/modules/lifecycle/procurement.client';
import { SettingsService } from '../src/modules/settings/settings.module';
import { isPlaceholderIssuer } from '../src/modules/site-config/placeholders';
import { SiteConfigService } from '../src/modules/site-config/site-config.module';
import { api, bearer, closeApp, db, login, testApp } from './helpers';

const B = '/api/v1';
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PNG = `data:image/png;base64,${PNG_B64}`;
const KEYS = ['branding.hospital_logo', 'branding.product_logo', 'branding.suite_logo', 'branding.company_logo', 'integrations.procurement_url', 'placeholders.confirmed', 'site_config.applied'];

describe('placeholders still to confirm', () => {
  afterAll(async () => {
    delete process.env.SITE_CONFIG_FILE;
    await db(await testApp()).query(`DELETE FROM setting WHERE key = ANY($1)`, [KEYS]);
    await closeApp();
  });

  it('lists every hospital detail with its status and where to change it', async () => {
    const app = await testApp();
    const res = await api(app).get(`${B}/admin/placeholders`).set(bearer(await login(app, 'admin')));
    expect(res.status).toBe(200);
    const by = Object.fromEntries((res.body as { code: string; status: string; detail: string }[]).map((i) => [i.code, i]));
    expect(Object.keys(by).sort()).toEqual(['branding.hospital_logo', 'branding.product_logo', 'integrations.procurement', 'medical.limits', 'medical.outpatient_pre_auth', 'payroll.gl_codes', 'payroll.pay_day', 'sso.host']);
    expect(by['payroll.pay_day']).toMatchObject({ status: 'placeholder', confirmable: true, where: { href: '/admin/settings#payroll.pay_day' } });
    expect(by['branding.hospital_logo']).toMatchObject({ status: 'missing', confirmable: false });
    // The PeopleTrack icon from the SynergyOne brand sheet ships as the default.
    expect(by['branding.product_logo'].status).toBe('set');
    expect(by['branding.product_logo'].detail).toMatch(/built-in default/);
    // The tests point PROCUREMENT_API_URL / _KEY at a mock; single sign-on is off.
    expect(by['integrations.procurement']).toMatchObject({ status: 'set' });
    expect(by['integrations.procurement'].detail).toMatch(/environment/);
    expect(by['sso.host'].status).toBe('missing');
  });

  it('treats the development Keycloak and example hosts as placeholders', () => {
    expect(isPlaceholderIssuer('http://keycloak:8080/realms/synergyone')).toBe(true);
    expect(isPlaceholderIssuer('http://localhost:8180/realms/synergyone')).toBe(true);
    expect(isPlaceholderIssuer('https://id.your-hospital.example/realms/synergyone')).toBe(true);
    expect(isPlaceholderIssuer('https://id.hospital.co.ke/realms/synergyone')).toBe(false);
  });

  it('confirms by hand only what cannot be checked, and records who did', async () => {
    const app = await testApp();
    const t = bearer(await login(app, 'admin'));
    const ok = await api(app).post(`${B}/admin/placeholders/payroll.pay_day/confirm`).set(t);
    expect(ok.status).toBe(200);
    const item = (ok.body as { code: string; status: string; confirmed_by: string | null }[]).find((i) => i.code === 'payroll.pay_day')!;
    expect(item.status).toBe('confirmed');
    expect(item.confirmed_by).toBeTruthy();
    expect((await api(app).post(`${B}/admin/placeholders/payroll.gl_codes/confirm`).set(t)).status).toBe(422);
    expect((await api(app).post(`${B}/admin/placeholders/nope/confirm`).set(t)).status).toBe(404);
    const undo = await api(app).delete(`${B}/admin/placeholders/payroll.pay_day/confirm`).set(t);
    expect((undo.body as { code: string; status: string }[]).find((i) => i.code === 'payroll.pay_day')!.status).toBe('placeholder');
    // Not shown among the ordinary settings.
    const settings = await api(app).get(`${B}/settings`).set(t);
    expect((settings.body as { key: string }[]).some((s) => s.key === 'placeholders.confirmed')).toBe(false);
  });

  it('the procurement URL setting wins over the environment; the key stays in the environment', async () => {
    const app = await testApp();
    const t = bearer(await login(app, 'admin'));
    expect((await api(app).put(`${B}/settings/integrations.procurement_url`).set(t).send({ value: 'ftp://nope' })).status).toBe(422);
    expect((await api(app).put(`${B}/settings/integrations.procurement_url`).set(t).send({ value: 'https://procurement.hospital.test/' })).status).toBe(200);
    const c = await app.get(ProcurementClient).connection();
    expect(c).toEqual({ url: 'https://procurement.hospital.test', apiKey: 'test-hr-key', source: 'setting' });
    await api(app).put(`${B}/settings/integrations.procurement_url`).set(t).send({ value: '' });
    expect((await app.get(ProcurementClient).connection()).source).toBe('environment');
  });

  it('logos are uploaded as PNG or JPEG, shown publicly, and drawn on documents', async () => {
    const app = await testApp();
    const t = bearer(await login(app, 'admin'));
    expect((await api(app).put(`${B}/settings/branding.hospital_logo`).set(t).send({ value: 'data:image/svg+xml;base64,PHN2Zz4=' })).status).toBe(422);
    expect((await api(app).put(`${B}/settings/branding.hospital_logo`).set(t).send({ value: PNG })).status).toBe(200);
    const pub = await api(app).get(`${B}/settings/public`);
    expect(pub.body).toMatchObject({ hospital_logo: PNG, product_logo: '/brand/peopletrack-icon.png', suite_logo: '/brand/synergyone-icon.png', company_logo: '/brand/synergy-informatics-logo.png' });
    const list = await api(app).get(`${B}/admin/placeholders`).set(t);
    expect((list.body as { code: string; status: string }[]).find((i) => i.code === 'branding.hospital_logo')!.status).toBe('set');

    const doc = brandPdf({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (b: Buffer) => chunks.push(b));
    const done = new Promise((r) => doc.on('end', r));
    drawLogo(doc, PNG);
    drawLogo(doc, 'not an image');
    doc.text('Payslip');
    doc.end();
    await done;
    expect(Buffer.concat(chunks).toString('latin1')).toMatch(/\/Subtype \/Image/);
  });

  it('the suite logos default to the built-in artwork, can be replaced, and go back when cleared', async () => {
    const app = await testApp();
    const t = bearer(await login(app, 'admin'));
    const listed = async () => Object.fromEntries(((await api(app).get(`${B}/settings`).set(t)).body as { key: string; value: unknown }[]).map((x) => [x.key, x.value]));
    expect((await listed())['branding.suite_logo']).toBe('/brand/synergyone-icon.png');
    // Only the key's own built-in path is accepted, not another file on the web server.
    expect((await api(app).put(`${B}/settings/branding.suite_logo`).set(t).send({ value: '/brand/peopletrack-icon.png' })).status).toBe(422);
    expect((await api(app).put(`${B}/settings/branding.hospital_logo`).set(t).send({ value: '/brand/synergyone-icon.png' })).status).toBe(422);
    expect((await api(app).put(`${B}/settings/branding.company_logo`).set(t).send({ value: PNG })).status).toBe(200);
    expect((await api(app).get(`${B}/settings/public`)).body.company_logo).toBe(PNG);
    const cleared = await api(app).put(`${B}/settings/branding.company_logo`).set(t).send({ value: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ value: '/brand/synergy-informatics-logo.png', updated_at: null });
    expect((await api(app).get(`${B}/settings/public`)).body.company_logo).toBe('/brand/synergy-informatics-logo.png');
  });

  it('config/site.json sets the procurement URL and logo files', async () => {
    const app = await testApp();
    const dir = mkdtempSync(join(tmpdir(), 'site-placeholders-'));
    process.env.SITE_CONFIG_FILE = join(dir, 'site.json');
    writeFileSync(join(dir, 'mark.png'), Buffer.from(PNG_B64, 'base64'));
    writeFileSync(process.env.SITE_CONFIG_FILE, JSON.stringify({ version: 1, integrations: { procurement_url: 'https://procurement.hospital.test/' }, branding: { product_logo_file: 'mark.png', hospital_logo_file: 'missing.png' } }));
    const r = await app.get(SiteConfigService).apply(true);
    expect(r.changes.join('\n')).toMatch(/Procurement URL/);
    expect(r.changes.join('\n')).toMatch(/PeopleTrack logo set from mark.png/);
    expect(r.warnings.join('\n')).toMatch(/missing.png not found/);
    const settings = app.get(SettingsService);
    expect(await settings.get('integrations.procurement_url')).toBe('https://procurement.hospital.test');
    expect(await settings.get('branding.product_logo')).toBe(PNG);
  });
});
