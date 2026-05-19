import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { ConfirmSubscriptionSchema } from '@repo/shared';
import { confirmSubscription, rejectSubscription, getSubscriptionById } from '@/lib/subscriptions/service';

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const subscription = await getSubscriptionById(user.id, params.id);
  if (!subscription) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json(subscription);
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = ConfirmSubscriptionSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  if (parsed.data.action === 'confirm') {
    await confirmSubscription(user.id, params.id);
  } else {
    await rejectSubscription(user.id, params.id);
  }

  return NextResponse.json({ success: true });
}
