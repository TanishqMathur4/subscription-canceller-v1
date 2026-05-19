import { createServerClient } from '@repo/db';
import { inngest } from '../inngest/client.js';

export const verifyCancellation = inngest.createFunction(
  { id: 'verify-cancellation' },
  [{ event: 'cancellation/verify' }],
  async ({ event, step }) => {
    const { subscriptionId, merchantId } = event.data as {
      subscriptionId: string;
      merchantId: string;
    };

    const db = createServerClient();

    // Check if the merchant charged again in the past 60 days
    const recharged = await step.run('check-for-recharge', async () => {
      const { data: sub } = await db
        .from('subscriptions')
        .select('user_id, cancelled_at, amount_cents')
        .eq('id', subscriptionId)
        .single();

      if (!sub?.cancelled_at) return false;

      const { data: merchant } = await db
        .from('merchants')
        .select('slug')
        .eq('id', merchantId)
        .single();

      if (!merchant) return false;

      const { data: recharge } = await db
        .from('transactions')
        .select('id')
        .eq('user_id', sub.user_id)
        .eq('merchant_slug', merchant.slug)
        .gte('date', sub.cancelled_at.split('T')[0])
        .limit(1)
        .single();

      return !!recharge;
    });

    if (recharged) {
      await step.run('handle-recharge', async () => {
        // Reset subscription status so user can re-initiate cancellation
        await db.from('subscriptions').update({ status: 'active' }).eq('id', subscriptionId);

        // TODO: push notification / email to user alerting them to the recharge
        // For now log it — notification system is V2
        console.warn(`Recharge detected for subscription ${subscriptionId}`);
      });
    }
  },
);
