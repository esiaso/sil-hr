'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { CompanyLogo, HospitalLogo, SuiteIcon, SynergyOneWordmark, Wordmark } from '@/components/brand';
import { CalendarCheck, LogIn, ShieldCheck, Wallet } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { BRAND, loginRequest } from '@sil/hr-shared';
import { Button, Field, Input, ProblemBanner } from '@/components/ui';
import { authPost } from '@/lib/api';
import { usePublicSettings } from '@/lib/session';

const HIGHLIGHTS = [
  { icon: CalendarCheck, text: 'Leave, attendance and rosters for every department' },
  { icon: Wallet, text: 'Payroll, payslips and statutory returns, month by month' },
  { icon: ShieldCheck, text: 'Approvals, audit trail and staff self-service' },
];

const mfaForm = z.object({ code: z.string().trim().min(6, 'Enter the 6-digit code or a recovery code').max(20) });

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') ?? '/';
  const ssoError = params.get('sso_error');
  const sso = useQuery({ queryKey: ['oidc-config'], queryFn: async () => (await fetch('/api/v1/auth/oidc/config')).json() as Promise<{ enabled: boolean; label: string; password_login?: 'everyone' | 'admins_only' }> });
  // With single sign-on as the way in, the password form is only for break-glass administrators.
  const adminsOnly = !!sso.data?.enabled && sso.data.password_login === 'admins_only';
  const [showPassword, setShowPassword] = useState(false);
  const settings = usePublicSettings();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const creds = useForm<z.infer<typeof loginRequest>>({ resolver: zodResolver(loginRequest) });
  const mfa = useForm<z.infer<typeof mfaForm>>({ resolver: zodResolver(mfaForm) });

  const finish = (r: { must_change_password?: boolean }) => router.replace(r.must_change_password ? '/account?change=1' : next.startsWith('/') && !next.startsWith('//') ? next : '/');

  const s = settings.data;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--canvas)] p-4 sm:p-8">
      {/* The SynergyOne suite sign-in, as in SupplyTrack: the form on the left, the suite panel on the right. */}
      <div className="surface grid w-full max-w-[1080px] overflow-hidden rounded-3xl shadow-[0_12px_40px_rgba(16,24,40,0.08)] md:grid-cols-2">
        <div className="flex flex-col justify-center p-6 sm:p-12 md:p-14">
          <div className="mb-8 sm:mb-10"><Wordmark size="lg" endorsement src={s?.product_logo} /></div>
          <h1 className="mb-1 text-[1.75rem] font-bold leading-tight sm:text-3xl">Sign in to {BRAND.name}</h1>
          <h2 className="muted mb-6 text-base font-normal" style={{ color: 'var(--muted)' }}>{BRAND.descriptor}</h2>
          {(s?.hospital_logo || s?.organisation_name) && (
            <div className="mb-6 flex items-center gap-3 rounded-xl bg-[var(--surface-2)] px-3 py-2.5">
              <HospitalLogo src={s?.hospital_logo} name={s?.organisation_name ?? ''} height={32} />
              <p className="text-sm font-medium text-[var(--title)]">{s?.organisation_name}</p>
            </div>
          )}
          <ProblemBanner error={error} />
          {ssoError && <ProblemBanner error={new Error(ssoError === 'no_account' ? 'You signed in at the identity provider, but there is no PeopleTrack account for you. Ask HR.' : adminsOnly ? 'Single sign-on did not complete. Try again.' : 'Single sign-on did not complete. Try again or use your password.')} />}
          {sso.data?.enabled && !mfaToken && (
            <>
              <a href="/auth/oidc/start" className="bg-brand-500 hover:bg-brand-600 mb-4 flex items-center justify-center gap-2 rounded-lg px-3 py-3 text-sm font-medium text-white shadow-sm"><LogIn size={18} aria-hidden />{sso.data.label}</a>
              {adminsOnly ? (
                !showPassword && <button type="button" className="muted w-full text-center text-xs underline" onClick={() => setShowPassword(true)}>Administrator sign-in with a password</button>
              ) : (
                <div className="muted mb-4 flex items-center gap-3 text-xs before:h-px before:flex-1 before:bg-[var(--border)] after:h-px after:flex-1 after:bg-[var(--border)]">or use your PeopleTrack password</div>
              )}
            </>
          )}
          {adminsOnly && !showPassword && !mfaToken ? null : !mfaToken ? (
            <form
              noValidate
              className="space-y-4"
              onSubmit={creds.handleSubmit(async (v) => {
                setError(null);
                try {
                  const r = await authPost<{ mfa_required: boolean; mfa_token?: string; must_change_password?: boolean }>('/auth/login', v);
                  if (r.mfa_required) setMfaToken(r.mfa_token!);
                  else finish(r);
                } catch (e) {
                  setError(e);
                }
              })}
            >
              <Field label="Username or email" htmlFor="username" error={creds.formState.errors.username?.message}>
                <Input id="username" autoComplete="username" autoFocus {...creds.register('username')} />
              </Field>
              <Field label="Password" htmlFor="password" error={creds.formState.errors.password?.message}>
                <Input id="password" type="password" autoComplete="current-password" {...creds.register('password')} />
              </Field>
              <Button type="submit" className="w-full justify-center" busy={creds.formState.isSubmitting}>
                Sign in
              </Button>
            </form>
          ) : (
            <form
              noValidate
              className="space-y-4"
              onSubmit={mfa.handleSubmit(async (v) => {
                setError(null);
                try {
                  finish(await authPost('/auth/mfa', { mfa_token: mfaToken, code: v.code }));
                } catch (e) {
                  setError(e);
                }
              })}
            >
              <p className="text-sm">Enter the code from your authenticator app, or one of your recovery codes.</p>
              <Field label="Code" htmlFor="code" error={mfa.formState.errors.code?.message}>
                <Input id="code" inputMode="numeric" autoComplete="one-time-code" autoFocus {...mfa.register('code')} />
              </Field>
              <Button type="submit" className="w-full justify-center" busy={mfa.formState.isSubmitting}>
                Verify
              </Button>
              <button type="button" className="muted w-full text-sm underline" onClick={() => setMfaToken(null)}>
                Start again
              </button>
            </form>
          )}
          <div className="mt-10 flex items-center gap-3 border-t border-[var(--border)] pt-5 md:mt-12">
            <span className="muted text-xs">Developed by</span>
            <CompanyLogo height={34} src={s?.company_logo} />
          </div>
        </div>

        <div
          aria-hidden
          className="relative m-3 hidden flex-col justify-between overflow-hidden rounded-2xl p-12 text-white md:flex"
          style={{ background: 'radial-gradient(120% 80% at 100% 0%, rgba(217, 119, 6, 0.42) 0%, rgba(217, 119, 6, 0) 55%), linear-gradient(155deg, #0B65B9 0%, #16345B 70%, #0E2340 100%)' }}
        >
          <span className="pointer-events-none absolute -top-[140px] -right-[160px] h-[420px] w-[420px] rounded-full border border-white/20" />
          <span className="pointer-events-none absolute -bottom-[120px] -left-[120px] h-[300px] w-[300px] rounded-full border border-white/20 bg-white/[0.06]" />

          <div className="relative flex items-center gap-3">
            <span className="rounded-xl bg-white px-2 py-1.5 leading-none shadow-sm"><SuiteIcon height={40} src={s?.suite_logo} /></span>
            <div>
              <SynergyOneWordmark inverse className="text-[1.0625rem]" />
              <div className="text-[11px] tracking-[0.18em] text-white/70 uppercase">Application Suite</div>
            </div>
          </div>

          <div className="relative">
            <p className="font-display mb-3 max-w-[400px] text-[2rem] leading-tight font-bold text-white">{BRAND.tagline}</p>
            <p className="mb-8 max-w-[400px] text-white/80">Human resources, payroll and staff self-service for the whole hospital.</p>
            <ul className="space-y-3.5">
              {HIGHLIGHTS.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-3">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ background: 'rgba(217, 119, 6, 0.32)', color: '#FCD34D' }}><Icon size={17} /></span>
                  <span className="text-sm text-white/90">{text}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="font-display relative text-[13px] font-semibold text-white/70">{BRAND.suiteTagline}</p>
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
