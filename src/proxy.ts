import { after, NextResponse, type NextRequest } from 'next/server';
import { marketingMeasurement } from '@/lib/analytics/marketing-attribution';
import { movedPage, needsSignIn } from '@/lib/marketing-routes';
import { recordMarketingViewSafely } from '@/lib/analytics/marketing-views';

/**
 * CSRF: for browser state-changing API calls require Origin or Referer
 * matching this host. Missing both is rejected (except webhooks/cron and
 * one-click unsubscribe, whose signed token is the only authorization and
 * which mail providers POST to without an Origin, per RFC 8058).
 */
function isValidOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const host = request.headers.get('host');

  if (!host) return false;

  if (origin) {
    try {
      if (new URL(origin).host === host) return true;
    } catch {
      return false;
    }
  }

  if (referer) {
    try {
      if (new URL(referer).host === host) return true;
    } catch {
      return false;
    }
  }

  // No Origin and no Referer — typical of non-browser clients.
  // Reject browser-like cookie-authenticated API mutations without proof of same origin.
  // Allow only when neither Origin nor Referer is present AND Content-Type is not a
  // browser form/json post without cookies would still need session — fail closed.
  return false;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // CSRF protection: validate origin on state-changing API requests
  const method = request.method.toUpperCase();
  if (
    pathname.startsWith('/api/') &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
    !pathname.startsWith('/api/webhooks/') && // Webhooks use signature verification
    !pathname.startsWith('/api/cron/') && // Cron uses Bearer secret
    pathname !== '/api/mcp' && // OAuth Bearer token only; cookies are ignored there
    pathname !== '/api/oauth/token' && // Called server-to-server by AI apps; PKCE-protected
    pathname !== '/api/oauth/register' && // Public client registration; grants no access by itself
    !pathname.startsWith('/api/unsubscribe/') // Signed token; RFC 8058 one-click POSTs carry no Origin
  ) {
    if (!isValidOrigin(request)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  const movedTo = movedPage(pathname);
  if (movedTo) {
    const url = request.nextUrl.clone();
    url.pathname = movedTo;
    return NextResponse.redirect(url, 308);
  }

  const customSession = request.cookies.get('sealsend_session')?.value;
  const isAuthenticated = !!customSession;

  if (!isAuthenticated && needsSignIn(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    // Preserve full path + query (needed for invite tokens)
    const redirectTarget = pathname + (request.nextUrl.search || '');
    url.searchParams.set('redirect', redirectTarget);
    return NextResponse.redirect(url);
  }

  const authPaths = ['/login', '/signup', '/forgot-password'];
  const isAuthRoute = authPaths.some((path) => pathname === path);
  if (isAuthRoute && isAuthenticated) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    // Preserve query params (e.g., ?plan=pro) so the dashboard can handle them
    return NextResponse.redirect(url);
  }

  const measurement = marketingMeasurement({ url: request.url, method, headers: request.headers, hasSession: isAuthenticated });
  const forwarded = new Headers(request.headers);
  // Never trust client-supplied internal attribution headers.
  forwarded.delete('x-sealsend-marketing-channel');
  if (measurement) {
    forwarded.set('x-sealsend-marketing-channel', measurement.channel);
    after(async () => { await recordMarketingViewSafely(measurement.path, measurement.channel); });
  }
  return NextResponse.next({ request: { headers: forwarded } });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|icons|manifest\\.json|opengraph-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
