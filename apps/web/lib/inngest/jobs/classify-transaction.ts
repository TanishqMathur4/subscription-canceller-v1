import { inngest } from '../client';
import { createServerClient } from '@repo/db';
import { classifyTransaction as aiClassify } from '@repo/ai';

export const classifyTransaction = inngest.createFunction(
  { id: 'classify-transaction', concurrency: { limit: 20 } },
  [{ event: 'transaction/classify' }],
  async ({ event, step }) => {
    const { transactionId, userId } = event.data as { transactionId: string; userId: string };
    const db = createServerClient();

    const tx = await step.run('fetch-transaction', async () => {
      const { data } = await db
        .from('transactions')
        .select('id, merchant_name, amount_cents, date')
        .eq('id', transactionId)
        .single();
      return data;
    });

    if (!tx || !tx.merchant_name) return;

    const result = await step.run('classify', async () =>
      aiClassify(tx.merchant_name!, tx.amount_cents, tx.date),
    );

    await step.run('store-classification', async () => {
      await db.from('transactions').update({
        is_recurring: result.isRecurring,
        merchant_slug: result.merchantSlug,
        classification_confidence: result.confidence,
        billing_cycle: result.billingCycle,
      }).eq('id', transactionId);
    });

    if (result.isRecurring && result.merchantSlug && result.confidence > 0.7) {
      await inngest.send({
        name: 'subscriptions/detect',
        data: { userId, merchantSlug: result.merchantSlug },
      });
    }
  },
);
