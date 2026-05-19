import { inngest } from '../client';
import { createServerClient } from '@repo/db';
import { upsertDetectedSubscription } from '@/lib/subscriptions/service';

export const detectSubscriptions = inngest.createFunction(
  { id: 'detect-subscriptions', debounce: { period: '30s', key: 'event.data.userId' } },
  [{ event: 'subscriptions/detect' }],
  async ({ event, step }) => {
    const { userId, merchantSlug, amountCents, billingCycle } = event.data as {
      userId: string;
      merchantSlug: string;
      amountCents?: number;
      billingCycle?: string;
    };

    const db = createServerClient();

    // If we have explicit amount from email, use that with high confidence
    if (amountCents && billingCycle) {
      await step.run('upsert-from-email', async () => {
        await upsertDetectedSubscription(userId, merchantSlug, amountCents, billingCycle, 0.92);
      });
      return;
    }

    // Otherwise cluster bank transactions to derive amount + cycle
    const txCluster = await step.run('cluster-transactions', async () => {
      const { data } = await db
        .from('transactions')
        .select('amount_cents, date, billing_cycle')
        .eq('user_id', userId)
        .eq('merchant_slug', merchantSlug)
        .eq('is_recurring', true)
        .order('date', { ascending: false })
        .limit(12);
      return data ?? [];
    });

    if (txCluster.length < 2) return;

    const amounts = txCluster.map(t => t.amount_cents);
    const mostCommonAmount = mode(amounts);

    // Score confidence based on amount consistency and recurrence count
    const amountConsistency = amounts.filter(a => a === mostCommonAmount).length / amounts.length;
    const recurrenceScore = Math.min(txCluster.length / 6, 1); // 6 occurrences = full score
    const confidence = (amountConsistency * 0.6 + recurrenceScore * 0.4);

    if (confidence < 0.5) return;

    const inferredCycle = txCluster[0]?.billing_cycle ?? 'monthly';

    await step.run('upsert-subscription', async () => {
      await upsertDetectedSubscription(userId, merchantSlug, mostCommonAmount, inferredCycle, confidence);
    });
  },
);

function mode(arr: number[]): number {
  const freq = new Map<number, number>();
  for (const v of arr) freq.set(v, (freq.get(v) ?? 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1])[0][0];
}
