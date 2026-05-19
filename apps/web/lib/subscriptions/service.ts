import { createServerClient } from '@repo/db';
import type { Subscription } from '@repo/shared';

export async function getSubscriptions(userId: string): Promise<Subscription[]> {
  const db = createServerClient();
  const { data, error } = await db
    .from('subscriptions')
    .select(`
      id, user_id, merchant_id, amount_cents, billing_cycle,
      status, confidence, detected_at, confirmed_at,
      merchants ( name )
    `)
    .eq('user_id', userId)
    .order('detected_at', { ascending: false });

  if (error) throw new Error(error.message);

  return (data ?? []).map(row => ({
    id: row.id,
    userId: row.user_id,
    merchantId: row.merchant_id,
    merchantName: (row.merchants as { name: string } | null)?.name ?? '',
    amountCents: row.amount_cents,
    billingCycle: row.billing_cycle as Subscription['billingCycle'],
    status: row.status as Subscription['status'],
    confidence: row.confidence,
    detectedAt: row.detected_at,
    confirmedAt: row.confirmed_at,
  }));
}

export async function getSubscriptionById(
  userId: string,
  id: string,
): Promise<Subscription | null> {
  const db = createServerClient();
  const { data, error } = await db
    .from('subscriptions')
    .select('*, merchants(name)')
    .eq('id', id)
    .eq('user_id', userId)
    .single();

  if (error) return null;

  return {
    id: data.id,
    userId: data.user_id,
    merchantId: data.merchant_id,
    merchantName: (data.merchants as { name: string } | null)?.name ?? '',
    amountCents: data.amount_cents,
    billingCycle: data.billing_cycle as Subscription['billingCycle'],
    status: data.status as Subscription['status'],
    confidence: data.confidence,
    detectedAt: data.detected_at,
    confirmedAt: data.confirmed_at,
  };
}

export async function confirmSubscription(userId: string, id: string): Promise<void> {
  const db = createServerClient();
  const { error } = await db
    .from('subscriptions')
    .update({ status: 'active', confirmed_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', userId)
    .eq('status', 'pending_confirmation');

  if (error) throw new Error(error.message);
}

export async function rejectSubscription(userId: string, id: string): Promise<void> {
  const db = createServerClient();
  const { error } = await db
    .from('subscriptions')
    .delete()
    .eq('id', id)
    .eq('user_id', userId);

  if (error) throw new Error(error.message);
}

export async function upsertDetectedSubscription(
  userId: string,
  merchantSlug: string,
  amountCents: number,
  billingCycle: string,
  confidence: number,
): Promise<void> {
  const db = createServerClient();

  const { data: merchant } = await db
    .from('merchants')
    .select('id')
    .eq('slug', merchantSlug)
    .single();

  if (!merchant) return;

  const status = confidence >= 0.9 ? 'active' : 'pending_confirmation';

  await db.from('subscriptions').upsert(
    {
      user_id: userId,
      merchant_id: merchant.id,
      amount_cents: amountCents,
      billing_cycle: billingCycle,
      status,
      confidence,
      confirmed_at: status === 'active' ? new Date().toISOString() : null,
    },
    { onConflict: 'user_id,merchant_id', ignoreDuplicates: false },
  );
}
