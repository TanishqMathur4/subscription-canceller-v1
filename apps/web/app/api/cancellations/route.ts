import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { InitiateCancellationSchema } from '@repo/shared';
import { initiateCancellation } from '@/lib/cancellations/service';

export async function POST(req: Request) {
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = InitiateCancellationSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  const result = await initiateCancellation(user.id, parsed.data.subscriptionId);
  return NextResponse.json(result, { status: 201 });
}
