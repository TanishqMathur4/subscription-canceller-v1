import { serve } from 'inngest/next';
import { inngest } from '@/lib/inngest/client';
import { syncTransactions } from '@/lib/inngest/jobs/sync-transactions';
import { classifyTransaction } from '@/lib/inngest/jobs/classify-transaction';
import { parseEmail } from '@/lib/inngest/jobs/parse-email';
import { detectSubscriptions } from '@/lib/inngest/jobs/detect-subscriptions';

// Long-running cancellation jobs run in apps/worker, not here.
// This endpoint handles the lighter pipeline jobs that don't need Playwright.
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [syncTransactions, classifyTransaction, parseEmail, detectSubscriptions],
});
