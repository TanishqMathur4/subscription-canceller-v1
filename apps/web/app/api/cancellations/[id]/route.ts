import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { getCancellationStatus } from '@/lib/cancellations/service';

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const attempt = await getCancellationStatus(user.id, params.id);
  if (!attempt) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json(attempt);
}
