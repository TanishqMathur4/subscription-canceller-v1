import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { exchangePublicToken } from '@/lib/plaid/service';
import { inngest } from '@/lib/inngest/client';

const Body = z.object({
  public_token: z.string(),
  institution_name: z.string().optional(),
});

export async function POST(req: Request) {
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  const { public_token, institution_name } = parsed.data;
  const connectionId = await exchangePublicToken(user.id, public_token, institution_name);

  // Kick off initial transaction sync
  await inngest.send({ name: 'plaid/sync-transactions', data: { userId: user.id, connectionId } });

  return NextResponse.json({ connection_id: connectionId }, { status: 201 });
}
