import { createMiddlewareClient } from '@supabase/auth-helpers-nextjs';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const PUBLIC_PATHS = ['/', '/login', '/signup', '/api/plaid/webhook', '/api/gmail/webhook', '/api/internal/inngest'];

export async function middleware(req: NextRequest) {
  const res = NextResponse.next();
  const isPublic = PUBLIC_PATHS.some(p => req.nextUrl.pathname.startsWith(p));

  if (isPublic) return res;

  const supabase = createMiddlewareClient({ req, res });
  const { data: { session } } = await supabase.auth.getSession();

  if (!session) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = '/login';
    return NextResponse.redirect(loginUrl);
  }

  return res;
}

export const config = {
  matcher: ['/api/:path*', '/dashboard/:path*'],
};
