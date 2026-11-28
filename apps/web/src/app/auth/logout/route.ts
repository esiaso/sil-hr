import { NextRequest, NextResponse } from 'next/server';
import { ACCESS_COOKIE, API_URL, CSRF_HEADER, CSRF_VALUE, REFRESH_COOKIE, clearTokenCookies, problemResponse } from '@/lib/server-session';

/**
 * Ends the session at the API (revokes the refresh-token family) and clears cookies. When the
 * login came through single sign-on, answers with the identity provider's sign-out address,
 * so the browser ends the suite-wide session there too.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  if (req.headers.get(CSRF_HEADER) !== CSRF_VALUE) return problemResponse(403, 'csrf', 'Missing header');
  const token = req.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = req.cookies.get(REFRESH_COOKIE)?.value;
  let redirect = '/login';
  if (token) {
    const auth = { authorization: `Bearer ${token}` };
    // Asked first: once the session is revoked the token no longer works.
    const end = await fetch(`${API_URL}/api/v1/auth/oidc/end-session`, { headers: auth, cache: 'no-store' }).then((r) => (r.ok ? (r.json() as Promise<{ url: string | null }>) : null)).catch(() => null);
    if (end?.url) redirect = end.url;
    await fetch(`${API_URL}/api/v1/auth/logout`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(refresh ? { refresh_token: refresh } : {}), cache: 'no-store' }).catch(() => undefined);
  }
  const res = NextResponse.json({ redirect });
  clearTokenCookies(res);
  return res;
}
