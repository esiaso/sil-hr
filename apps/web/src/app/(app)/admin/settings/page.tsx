'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import Link from 'next/link';
import type { PlaceholderItem, Setting } from '@sil/hr-shared';
import { Badge, Button, Input, Loading, PageHeader, ProblemBanner, Select } from '@/components/ui';
import { hr, unwrap } from '@/lib/api';
import { useSession } from '@/lib/session';

const BUILT_IN_LOGO_KEYS = ['branding.product_logo', 'branding.suite_logo', 'branding.company_logo'];

/** Reads a picked PNG or JPEG as a data URL (the API keeps images under about 300 KB). */
function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) return reject(new Error('Choose a PNG or JPEG image'));
    if (file.size > 300 * 1024) return reject(new Error('Image too large: keep it under 300 KB'));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

function ImageSettingRow({ s, canEdit }: { s: Setting; canEdit: boolean }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (value: string) => unwrap(hr.PUT('/api/v1/settings/{key}', { params: { path: { key: s.key } }, body: { value } })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settings'] }); void qc.invalidateQueries({ queryKey: ['placeholders'] }); },
  });
  const value = String(s.value ?? '');
  // The PeopleTrack, SynergyOne and Synergy Informatics logos ship with built-in artwork
  // (/brand/…); clearing an upload goes back to it. The hospital logo has none.
  const builtIn = value.startsWith('/brand/');
  const hasBuiltIn = builtIn || BUILT_IN_LOGO_KEYS.includes(s.key);
  // Shown on a white tile: the brand artwork is drawn for light backgrounds.
  return (
    <tr id={s.key} className="scroll-mt-24">
      <td>
        <code className="text-xs">{s.key}</code>
        <div className="muted text-xs">{s.description}</div>
        {(error ?? save.error) && <div className="text-xs text-red-600">{error ?? (save.error as Error).message}</div>}
      </td>
      <td className="w-72">
        {value ? (
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-block rounded-md bg-white p-1 leading-none ring-1 ring-[var(--border)]">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={value} alt={`Current ${s.key}`} className="max-h-12 max-w-[12rem] object-contain" /></span>
            {builtIn && <span className="muted text-xs">Built-in (SynergyOne brand sheet)</span>}
          </div>
        ) : <div className="muted mb-2 text-xs">None uploaded</div>}
        {canEdit && (
          <input
            type="file"
            accept="image/png,image/jpeg"
            aria-label={`Upload ${s.key}`}
            className="text-xs"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setError(null);
              try { save.mutate(await readImage(f)); } catch (err) { setError((err as Error).message); }
            }}
          />
        )}
      </td>
      <td className="w-20">{canEdit && value && !builtIn && <Button variant="secondary" busy={save.isPending} onClick={() => save.mutate('')}>{hasBuiltIn ? 'Use the built-in logo' : 'Remove'}</Button>}</td>
    </tr>
  );
}

function SettingRow({ s, canEdit }: { s: Setting; canEdit: boolean }) {
  const qc = useQueryClient();
  const initial = s.type === 'json' ? JSON.stringify(s.value) : String(s.value);
  const [value, setValue] = useState(initial);
  const save = useMutation({
    mutationFn: () => {
      const parsed = s.type === 'number' ? Number(value) : s.type === 'boolean' ? value === 'true' : s.type === 'json' ? JSON.parse(value) : value;
      return unwrap(hr.PUT('/api/v1/settings/{key}', { params: { path: { key: s.key } }, body: { value: parsed } }));
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settings'] }); void qc.invalidateQueries({ queryKey: ['placeholders'] }); },
  });
  return (
    <tr id={s.key} className="scroll-mt-24">
      <td>
        <code className="text-xs">{s.key}</code>
        <div className="muted text-xs">{s.description}</div>
        {save.error && <div className="text-xs text-red-600">{(save.error as Error).message}</div>}
      </td>
      <td className="w-72">
        {s.type === 'boolean' ? (
          <Select aria-label={s.key} value={value} disabled={!canEdit} onChange={(e) => setValue(e.target.value)}><option value="true">Yes</option><option value="false">No</option></Select>
        ) : (
          <Input aria-label={s.key} value={value} disabled={!canEdit} onChange={(e) => setValue(e.target.value)} />
        )}
      </td>
      <td className="w-20">{canEdit && value !== initial && <Button busy={save.isPending} onClick={() => save.mutate()}>Save</Button>}</td>
    </tr>
  );
}

export default function SettingsPage() {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => unwrap(hr.GET('/api/v1/settings')) });
  return (
    <div>
      <PageHeader title="Settings" description="Business configuration lives here, not in code: currency, timezone, date format, working week, leave year, password policy, webhook retries, logos and connections. Changes are audited." />
      <PlaceholdersCard canConfirm={can('setting:manage')} />
      {can('setting:manage') && <SiteConfigCard />}
      {can('user:manage') && <IdpSyncCard />}
      <ProblemBanner error={q.error} />
      {!q.data ? <Loading /> : (
        <div className="surface overflow-x-auto rounded-xl">
          <table className="data"><tbody>{q.data.map((s) => s.type === 'image' ? <ImageSettingRow key={s.key} s={s} canEdit={can('setting:manage')} /> : <SettingRow key={`${s.key}:${JSON.stringify(s.value)}`} s={s} canEdit={can('setting:manage')} />)}</tbody></table>
        </div>
      )}
    </div>
  );
}

const PLACEHOLDER_BADGE: Record<PlaceholderItem['status'], string> = { placeholder: 'Placeholder', missing: 'Not set', set: 'Set', confirmed: 'Confirmed' };

/**
 * Hospital facts and connections still holding placeholders (pay day, account codes, medical
 * limits, outpatient pre-authorisation, procurement, single sign-on, logos), with where to
 * change each. docs/PLACEHOLDERS.md has the same list.
 */
function PlaceholdersCard({ canConfirm }: { canConfirm: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['placeholders'], queryFn: () => unwrap(hr.GET('/api/v1/admin/placeholders')) });
  const confirm = useMutation({
    mutationFn: ({ code, on }: { code: string; on: boolean }) => unwrap(on ? hr.POST('/api/v1/admin/placeholders/{code}/confirm', { params: { path: { code } } }) : hr.DELETE('/api/v1/admin/placeholders/{code}/confirm', { params: { path: { code } } })),
    onSuccess: (data) => qc.setQueryData(['placeholders'], data),
  });
  if (!q.data && !q.error) return null;
  const open = (q.data ?? []).filter((i) => i.status === 'placeholder' || i.status === 'missing').length;
  return (
    <div className="surface mb-4 rounded-xl p-4 text-sm">
      <div className="font-semibold">Hospital details to confirm</div>
      <div className="muted text-xs">{open ? `${open} still hold a placeholder or are not set. Each one says where to change it.` : 'Everything has been filled in or confirmed.'}</div>
      <ProblemBanner error={q.error ?? confirm.error} />
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {(q.data ?? []).map((i) => (
          <li key={i.code} className="flex flex-wrap items-start justify-between gap-2 py-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{i.title}</span><Badge value={`setup ${i.status}`} label={PLACEHOLDER_BADGE[i.status]} /><span className="muted text-xs">{i.area}</span></div>
              <div className="muted text-xs">{i.detail}{i.confirmed_at ? ` Confirmed ${new Date(i.confirmed_at).toLocaleDateString('en-GB')}${i.confirmed_by ? ` by ${i.confirmed_by}` : ''}.` : ''}</div>
              <div className="text-xs">Change it: {i.where.href ? <Link className="text-[var(--accent)] hover:underline" href={i.where.href}>{i.where.label}</Link> : i.where.label}{i.also ? <span className="muted"> · Also: {i.also}</span> : null}</div>
            </div>
            {canConfirm && i.confirmable && (
              i.status === 'confirmed'
                ? <Button variant="secondary" busy={confirm.isPending && confirm.variables?.code === i.code} onClick={() => confirm.mutate({ code: i.code, on: false })}>Undo</Button>
                : <Button variant="secondary" busy={confirm.isPending && confirm.variables?.code === i.code} onClick={() => confirm.mutate({ code: i.code, on: true })}>Mark confirmed</Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** config/site.json: hospital facts applied from a file (see config/site.example.json). */
function SiteConfigCard() {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ['site-config'], queryFn: () => unwrap(hr.GET('/api/v1/admin/site-config')) });
  const apply = useMutation({ mutationFn: () => unwrap(hr.POST('/api/v1/admin/site-config/apply')), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['site-config'] }); void qc.invalidateQueries({ queryKey: ['settings'] }); } });
  const last = apply.data ?? st.data?.last_applied;
  return (
    <div className="surface mb-4 rounded-xl p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">Hospital configuration file</div>
          <div className="muted text-xs">{st.data ? (st.data.exists ? `${st.data.file}${st.data.pending ? ' · has changes not yet applied' : ' · applied'}` : `No file at ${st.data.file}. Copy config/site.example.json to config/site.json and fill in what you know.`) : 'Checking…'}</div>
        </div>
        {st.data?.exists && <Button variant={st.data.pending ? 'primary' : 'secondary'} busy={apply.isPending} onClick={() => apply.mutate()}>Apply now</Button>}
      </div>
      <ProblemBanner error={st.error ?? apply.error} />
      {last && (
        <div className="mt-3">
          {'at' in last && <div className="muted text-xs">Last applied {new Date(last.at).toLocaleString('en-GB')}</div>}
          {last.changes.length > 0 && <ul className="mt-1 list-disc pl-5">{last.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>}
          {'applied' in last && !last.changes.length && <div className="muted mt-1">Nothing changed.</div>}
          {last.warnings.length > 0 && <ul className="mt-1 list-disc pl-5 text-amber-700">{last.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

/** Staff pushed to the suite's identity provider (SynergyOne ID); see docs/SSO.md. */
function IdpSyncCard() {
  const qc = useQueryClient();
  const st = useQuery({ queryKey: ['idp-sync'], queryFn: () => unwrap(hr.GET('/api/v1/admin/idp-sync')) });
  const run = useMutation({
    mutationFn: (full: boolean) => unwrap(hr.POST('/api/v1/admin/idp-sync/run', { body: { full } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['idp-sync'] }),
  });
  if (st.data && !st.data.enabled) return null;
  const last = st.data?.last_run;
  return (
    <div className="surface mb-4 rounded-xl p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-semibold">Identity provider sync</div>
          <div className="muted text-xs">
            {st.data ? `Staff go to realm ${st.data.realm} every 5 minutes, everyone once a day. ${st.data.accounts.enabled} active, ${st.data.accounts.disabled} disabled${st.data.accounts.failing ? `, ${st.data.accounts.failing} failing` : ''}.` : 'Checking…'}
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" busy={run.isPending && run.variables === true} onClick={() => run.mutate(true)}>Send everyone</Button>
          <Button busy={run.isPending && run.variables === false} onClick={() => run.mutate(false)}>Sync now</Button>
        </div>
      </div>
      <ProblemBanner error={st.error ?? run.error} />
      {last && (
        <div className="muted mt-2 text-xs">
          Last run {new Date(last.at).toLocaleString('en-GB')}{last.full ? ' (everyone)' : ''}: {last.created} created, {last.updated} updated, {last.disabled} disabled, {last.unchanged} unchanged{last.failed ? `, ${last.failed} failed` : ''}{last.linked ? `, ${last.linked} sign-ins linked` : ''}.
        </div>
      )}
      {!!st.data?.failing.length && (
        <ul className="mt-2 list-disc pl-5 text-amber-700">
          {st.data.failing.map((f) => <li key={f.staff_number}>{f.staff_number} {f.name}: {f.error}</li>)}
        </ul>
      )}
    </div>
  );
}
