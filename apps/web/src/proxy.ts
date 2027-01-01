import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@school/shared';

const PUBLIC_PATHS = ['/login', '/forgot-password', '/reset-password', '/accept-invitation', '/payment-complete'];

/**
 * Fast redirect for signed-out visitors. This is a UX convenience only — the API
 * validates the session and permissions on every request.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (!hasSession && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico|webp)$).*)'],
};
