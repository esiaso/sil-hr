'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { DATA_SCOPES, formatDateTime, type SsoSetup, type User } from '@sil/hr-shared';
import { Badge, Button, Dialog, Empty, Field, Input, LoadMore, Loading, PageHeader, ProblemBanner, Select } from '@/components/ui';
import { hr, unwrap, withEtag } from '@/lib/api';
import { useLookups } from '@/lib/lookups';
import { useSession } from '@/lib/session';

type Assignment = { role_id: string; scope: string; branch_id?: string | null; department_id?: string | null };

function RolesEditor({ value, onChange }: { value: Assignment[]; onChange: (v: Assignment[]) => void }) {
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => unwrap(hr.GET('/api/v1/roles')) });
  const l = useLookups();
  const set = (i: number, patch: Partial<Assignment>) => onChange(value.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  return (
    <div className="space-y-2">
      {value.map((a, i) => (
        <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
          <Select aria-label="Role" value={a.role_id} onChange={(e) => set(i, { role_id: e.target.value })}>
            <option value="">Role…</option>
            {roles.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Data scope" value={a.scope} onChange={(e) => set(i, { scope: e.target.value, branch_id: null, department_id: null })}>
            {DATA_SCOPES.map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </Select>
          {a.scope === 'branch' ? (
            <Select aria-label="Branch" value={a.branch_id ?? ''} onChange={(e) => set(i, { branch_id: e.target.value })}>
              <option value="">Branch…</option>
              {l.branchOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          ) : a.scope === 'department' ? (
            <Select aria-label="Department" value={a.department_id ?? ''} onChange={(e) => set(i, { department_id: e.target.value })}>
              <option value="">Department…</option>
              {l.departmentOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          ) : (
            <span />
          )}
          <Button type="button" variant="ghost" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label="Remove role">
            ×
          </Button>
        </div>
      ))}
      <Button type="button" variant="secondary" onClick={() => onChange([...value, { role_id: '', scope: 'organisation' }])}>
        Add role
      </Button>
      <p className="muted text-xs">Scope limits what the role reaches: own record, direct reports, a department (and everything under it), a branch, or the whole organisation.</p>
    </div>
  );
}

/** Whether single sign-on is on, and whether PeopleTrack can add accounts at SynergyOne ID itself. */
function useSso() {
  const config = useQuery({ queryKey: ['oidc-config'], queryFn: () => unwrap(hr.GET('/api/v1/auth/oidc/config')) });
  const sync = useQuery({ queryKey: ['idp-sync'], enabled: !!config.data?.enabled, queryFn: () => unwrap(hr.GET('/api/v1/admin/idp-sync')) });
  return { enabled: !!config.data?.enabled, provisions: !!sync.data?.enabled, loaded: config.isFetched };
}

/** What to tell the admin after an SSO user was saved. */
function ssoNotice(email: string, setup: SsoSetup | null): string {
  if (!setup) return `They sign in with SynergyOne ID using the account for ${email}. It links to this user at their first sign-in.`;
  if (setup.account === 'existing') return `Linked to the SynergyOne ID account already there for ${email}. They sign in with its password.`;
  if (setup.email === 'sent') return `A SynergyOne ID account was created. An email went to ${email} with a link to choose a password (it works for 3 days).`;
  return `A SynergyOne ID account was created, but SynergyOne ID could not send the email to ${email}. Check its email settings, then use "Forgot password" on the sign-in page, or set a password in the SynergyOne ID admin console.`;
}

const toInput = (a: Assignment) => ({ role_id: a.role_id, scope: a.scope as never, ...(a.scope === 'branch' ? { branch_id: a.branch_id } : {}), ...(a.scope === 'department' ? { department_id: a.department_id } : {}) });

function UserDialog({ userId, onClose }: { userId: string | 'new'; onClose: () => void }) {
  const qc = useQueryClient();
  const isNew = userId === 'new';
  const existing = useQuery({ queryKey: ['user', userId], enabled: !isNew, queryFn: () => withEtag(hr.GET('/api/v1/users/{id}', { params: { path: { id: userId } } })) });
  const sso = useSso();
  const [form, setForm] = useState({ username: '', display_name: '', email: '', phone: '', password: '', sign_in: '' as '' | 'password' | 'sso' });
  const [roles, setRoles] = useState<Assignment[]>([]);
  const [resetTo, setResetTo] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  // New users sign in with SynergyOne ID when it is on, unless the admin picks a password.
  const signIn = form.sign_in || (isNew && sso.enabled ? 'sso' : 'password');
  useEffect(() => {
    const u = existing.data?.data;
    if (u) {
      setForm({ username: u.username, display_name: u.display_name, email: u.email ?? '', phone: u.phone ?? '', password: '', sign_in: u.sign_in });
      setRoles(u.roles.map((r) => ({ role_id: r.role_id, scope: r.scope, branch_id: r.branch_id, department_id: r.department_id })));
    }
  }, [existing.data]);
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['users'] });
    void qc.invalidateQueries({ queryKey: ['user', userId] });
  };
  const save = useMutation({
    mutationFn: async () => {
      if (isNew) {
        const body = { username: form.username, display_name: form.display_name, email: form.email || null, phone: form.phone || null, roles: roles.map(toInput) };
        const created = await unwrap(hr.POST('/api/v1/users', { body: signIn === 'sso' ? { ...body, sign_in: 'sso' } : { ...body, sign_in: 'password', password: form.password } }));
        return created.sign_in === 'sso' ? ssoNotice(created.email ?? '', created.sso_setup) : null;
      }
      await unwrap(hr.PATCH('/api/v1/users/{id}', { params: { path: { id: userId }, header: { 'If-Match': existing.data!.etag } }, body: { display_name: form.display_name, email: form.email || null, phone: form.phone || null } }));
      await unwrap(hr.PUT('/api/v1/users/{id}/roles', { params: { path: { id: userId } }, body: { roles: roles.map(toInput) } }));
      return null;
    },
    onSuccess: (message) => {
      done();
      if (message) setNotice(message);
      else onClose();
    },
  });
  const toSso = useMutation({
    mutationFn: () => unwrap(hr.PATCH('/api/v1/users/{id}', { params: { path: { id: userId }, header: { 'If-Match': existing.data!.etag } }, body: { sign_in: 'sso' } })),
    onSuccess: (saved) => {
      setNotice(`Password removed. ${ssoNotice(saved.email ?? '', saved.sso_setup)}`);
      done();
      void existing.refetch();
    },
  });
  const action = useMutation({
    mutationFn: async (what: 'disable' | 'enable' | 'unlock' | 'reset') => {
      if (what === 'unlock') return unwrap(hr.POST('/api/v1/users/{id}/unlock', { params: { path: { id: userId } } }));
      if (what === 'reset') return unwrap(hr.POST('/api/v1/users/{id}/password', { params: { path: { id: userId } }, body: { password: resetTo } }));
      return unwrap(hr.PATCH('/api/v1/users/{id}', { params: { path: { id: userId }, header: { 'If-Match': existing.data!.etag } }, body: { status: what === 'disable' ? 'disabled' : 'active' } }));
    },
    onSuccess: () => {
      setResetTo('');
      done();
      void existing.refetch();
    },
  });
  const u = existing.data?.data;
  if (isNew && notice) {
    return (
      <Dialog open title="User added" onClose={onClose}>
        <div className="space-y-4">
          <p className="text-sm">{notice}</p>
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog open wide title={isNew ? 'New user' : `User ${u?.username ?? ''}`} onClose={onClose}>
      {!isNew && !u ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <ProblemBanner error={save.error ?? action.error ?? toSso.error} />
          {notice && (
            <div role="status" className="rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
              {notice}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Username" htmlFor="u-username">
              <Input id="u-username" value={form.username} disabled={!isNew} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </Field>
            <Field label="Display name" htmlFor="u-name">
              <Input id="u-name" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
            </Field>
            <Field label="Email" htmlFor="u-email" hint={signIn === 'sso' ? 'Their SynergyOne ID account is matched by this email' : undefined}>
              <Input id="u-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Phone" htmlFor="u-phone">
              <Input id="u-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            {isNew && sso.enabled && (
              <Field
                label="Sign-in"
                htmlFor="u-signin"
                hint={
                  signIn === 'sso'
                    ? sso.provisions
                      ? 'No PeopleTrack password. A SynergyOne ID account is created for them (or their existing one is used) and they get an email to choose a password.'
                      : 'No PeopleTrack password. They sign in with their SynergyOne ID account, which links to this user by email at first sign-in.'
                    : 'A PeopleTrack password. They can still use SynergyOne ID if they have an account there with the same email.'
                }
              >
                <Select id="u-signin" value={signIn} onChange={(e) => setForm({ ...form, sign_in: e.target.value as 'password' | 'sso' })}>
                  <option value="sso">Single sign-on (SynergyOne ID)</option>
                  <option value="password">PeopleTrack password</option>
                </Select>
              </Field>
            )}
            {isNew && signIn === 'password' && (
              <Field label="Initial password" htmlFor="u-pw" hint="They must change it at first sign-in">
                <Input id="u-pw" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </Field>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Roles</h3>
            <RolesEditor value={roles} onChange={setRoles} />
          </div>
          {!isNew && u && (
            <div className="space-y-2 border-t border-[var(--border)] pt-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                Status: <Badge value={u.status} /> {u.mfa_enabled && <Badge value="2FA on" />}
                {u.sign_in === 'sso' ? <Badge value="sso" label={u.sso_linked ? 'Single sign-on' : 'Single sign-on (not yet linked)'} /> : u.sso_linked && <Badge value="sso" label="Password and single sign-on" />}
                {u.status === 'locked' && (
                  <Button variant="secondary" onClick={() => action.mutate('unlock')}>
                    Unlock
                  </Button>
                )}
                {u.status === 'disabled' ? (
                  <Button variant="secondary" onClick={() => action.mutate('enable')}>
                    Enable
                  </Button>
                ) : (
                  <Button variant="danger" onClick={() => action.mutate('disable')}>
                    Disable
                  </Button>
                )}
              </div>
              {sso.enabled && u.sign_in === 'password' && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Button variant="secondary" busy={toSso.isPending} disabled={!u.email} onClick={() => toSso.mutate()}>
                    Switch to single sign-on
                  </Button>
                  <span className="muted text-xs">{u.email ? 'Removes their PeopleTrack password; they sign in with SynergyOne ID.' : 'Add an email first: it matches their SynergyOne ID account.'}</span>
                </div>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <Field label={u.sign_in === 'sso' ? 'Give a PeopleTrack password' : 'Set a new password'} hint={u.sign_in === 'sso' ? 'Lets them sign in without SynergyOne ID too' : undefined} htmlFor="u-reset">
                  <Input id="u-reset" type="password" autoComplete="new-password" value={resetTo} onChange={(e) => setResetTo(e.target.value)} />
                </Field>
                <Button variant="secondary" disabled={!resetTo} onClick={() => action.mutate('reset')}>
                  Reset password
                </Button>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button busy={save.isPending} onClick={() => save.mutate()}>
              Save
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export default function UsersPage() {
  const { can, settings } = useSession();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['users', search, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => unwrap(hr.GET('/api/v1/users', { params: { query: { limit: 50, cursor: pageParam, search: search || undefined, status: (status || undefined) as User['status'] | undefined } } })),
    getNextPageParam: (p) => p.next_cursor ?? undefined,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  return (
    <div>
      <PageHeader title="Users" description="Accounts that sign in. Users are not employees: many staff never log in, and some accounts (auditors) are not staff." actions={can('user:manage') && <Button onClick={() => setOpen('new')}>New user</Button>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Input aria-label="Search" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" />
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-40">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
          <option value="locked">Locked</option>
        </Select>
      </div>
      <ProblemBanner error={q.error} />
      <div className="surface overflow-x-auto rounded-xl">
        {q.isLoading ? (
          <Loading />
        ) : !rows.length ? (
          <Empty>No users match.</Empty>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Username</th>
                <th>Name</th>
                <th>Roles</th>
                <th>Sign-in</th>
                <th>Status</th>
                <th>Last sign-in</th>
                {can('user:manage') && <th />}
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td className="font-mono text-xs">{u.username}</td>
                  <td>{u.display_name}</td>
                  <td className="text-xs">{u.roles.map((r) => `${r.name} (${r.scope.replace('_', ' ')})`).join(', ')}</td>
                  <td>{u.sign_in === 'sso' ? <Badge value="sso" label="Single sign-on" /> : <span className="text-xs">Password</span>}</td>
                  <td>
                    <Badge value={u.status} />
                  </td>
                  <td className="text-xs">{formatDateTime(u.last_login_at, settings.timezone, settings.date_format)}</td>
                  {can('user:manage') && (
                    <td>
                      <Button variant="ghost" onClick={() => setOpen(u.id)}>
                        Edit
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <LoadMore hasMore={!!q.hasNextPage} busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()} />
      {open && <UserDialog userId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
