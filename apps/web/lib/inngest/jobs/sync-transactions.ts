import { inngest } from '../client';
import { createServerClient } from '@repo/db';
import { getPlaidClient } from '@/lib/plaid/client';
import { getAccessTokenForItem } from '@/lib/plaid/service';

export const syncTransactions = inngest.createFunction(
  { id: 'sync-transactions', concurrency: { limit: 5 } },
  [{ event: 'plaid/sync-transactions' }],
  async ({ event, step }) => {
    const db = createServerClient();
    const plaid = getPlaidClient();

    // Resolve which connections to sync
    const connections = await step.run('resolve-connections', async () => {
      if (event.data.plaidItemId) {
        const { data } = await db
          .from('bank_connections')
          .select('id, user_id, plaid_item_id, encrypted_token, last_synced_at')
          .eq('plaid_item_id', event.data.plaidItemId);
        return data ?? [];
      }
      const { data } = await db
        .from('bank_connections')
        .select('id, user_id, plaid_item_id, encrypted_token, last_synced_at')
        .eq('user_id', event.data.userId);
      return data ?? [];
    });

    for (const conn of connections) {
      await step.run(`sync-${conn.id}`, async () => {
        const accessToken = await getAccessTokenForItem(conn.plaid_item_id);

        // Determine sync window based on tier
        const { data: profile } = await db
          .from('profiles')
          .select('tier')
          .eq('id', conn.user_id)
          .single();
        const daysBack = profile?.tier === 'paid' ? 730 : 90;
        const startDate = new Date(Date.now() - daysBack * 86400 * 1000)
          .toISOString()
          .split('T')[0];
        const endDate = new Date().toISOString().split('T')[0];

        const res = await plaid.transactionsGet({
          access_token: accessToken,
          start_date: startDate,
          end_date: endDate,
          options: { count: 500 },
        });

        const rows = res.data.transactions.map(t => ({
          user_id: conn.user_id,
          plaid_transaction_id: t.transaction_id,
          merchant_name: t.merchant_name ?? t.name ?? null,
          amount_cents: Math.round(t.amount * 100),
          date: t.date,
          raw_data: t as object,
        }));

        if (rows.length > 0) {
          await db.from('transactions').upsert(rows, { onConflict: 'plaid_transaction_id' });
        }

        await db
          .from('bank_connections')
          .update({ last_synced_at: new Date().toISOString() })
          .eq('id', conn.id);

        // Fan out classification for new unclassified transactions
        const { data: unclassified } = await db
          .from('transactions')
          .select('id, merchant_name, amount_cents, date')
          .eq('user_id', conn.user_id)
          .is('is_recurring', null)
          .limit(100);

        const events = (unclassified ?? []).map(tx => ({
          name: 'transaction/classify' as const,
          data: { transactionId: tx.id, userId: conn.user_id },
        }));

        if (events.length > 0) {
          await inngest.send(events);
        }
      });
    }
  },
);
