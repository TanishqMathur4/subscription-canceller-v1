import { chromium } from '@playwright/test';
import { createServerClient } from '@repo/db';
import { inngest } from '../inngest/client.js';

interface ScriptStep {
  action: 'navigate' | 'click' | 'fill' | 'wait';
  selector?: string;
  value?: string;
  url?: string;
}

export const runCancellationScript = inngest.createFunction(
  {
    id: 'run-cancellation-script',
    concurrency: { limit: 3 }, // Cap Playwright concurrency
    retries: 2,
  },
  [{ event: 'cancellation/run-script' }],
  async ({ event, step }) => {
    const { attemptId, idempotencyKey, subscriptionId, merchantId } = event.data as {
      attemptId: string;
      idempotencyKey: string;
      subscriptionId: string;
      merchantId: string;
    };

    const db = createServerClient();

    // Idempotency check — if this attempt already completed, skip
    const existing = await step.run('idempotency-check', async () => {
      const { data } = await db
        .from('cancellation_attempts')
        .select('result')
        .eq('idempotency_key', idempotencyKey)
        .single();
      return data;
    });

    if (existing?.result === 'success') return { skipped: true };

    const script = await step.run('fetch-script', async () => {
      const { data } = await db
        .from('cancellation_scripts')
        .select('script_steps, success_selector')
        .eq('merchant_id', merchantId)
        .eq('is_active', true)
        .order('version', { ascending: false })
        .limit(1)
        .single();
      return data;
    });

    if (!script) {
      await markAttemptFailed(db, attemptId, 'No active cancellation script found');
      await checkAndDisableMerchant(db, merchantId);
      return;
    }

    const screenshotUrl = await step.run('execute-playwright', async () => {
      return executeScript(
        script.script_steps as ScriptStep[],
        script.success_selector,
        attemptId,
        db,
      );
    });

    if (screenshotUrl) {
      await step.run('mark-success', async () => {
        await db.from('cancellation_attempts').update({
          result: 'success',
          finished_at: new Date().toISOString(),
          screenshot_url: screenshotUrl,
        }).eq('id', attemptId);

        await db.from('subscriptions').update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
        }).eq('id', subscriptionId);

        // Append to savings log
        const { data: sub } = await db
          .from('subscriptions')
          .select('user_id, amount_cents')
          .eq('id', subscriptionId)
          .single();

        if (sub) {
          await db.from('savings_log').insert({
            user_id: sub.user_id,
            subscription_id: subscriptionId,
            amount_cents: sub.amount_cents,
          });
        }
      });

      // Schedule 60-day verification
      await inngest.send({
        name: 'cancellation/verify',
        data: { subscriptionId, merchantId },
        // Inngest scheduled events: fire in 60 days
        ts: Date.now() + 60 * 24 * 60 * 60 * 1000,
      });
    }
  },
);

async function executeScript(
  steps: ScriptStep[],
  successSelector: string | null,
  attemptId: string,
  db: ReturnType<typeof createServerClient>,
): Promise<string | null> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  let screenshotPath: string | null = null;

  try {
    for (const step of steps) {
      switch (step.action) {
        case 'navigate':
          await page.goto(step.url!);
          break;
        case 'click':
          await page.click(step.selector!);
          break;
        case 'fill':
          await page.fill(step.selector!, step.value!);
          break;
        case 'wait':
          await page.waitForSelector(step.selector!);
          break;
      }
    }

    if (successSelector) {
      await page.waitForSelector(successSelector, { timeout: 10_000 });
    }

    const screenshotBuffer = await page.screenshot({ fullPage: true });
    screenshotPath = await uploadScreenshot(screenshotBuffer, attemptId);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await db.from('cancellation_attempts').update({
      result: 'failed',
      finished_at: new Date().toISOString(),
      error_log: errorMsg,
    }).eq('id', attemptId);
  } finally {
    await browser.close();
  }

  return screenshotPath;
}

async function uploadScreenshot(buffer: Buffer, attemptId: string): Promise<string> {
  const db = createServerClient();
  const path = `cancellation-screenshots/${attemptId}.png`;

  const { data, error } = await db.storage
    .from('screenshots')
    .upload(path, buffer, { contentType: 'image/png', upsert: true });

  if (error) throw new Error(`Screenshot upload failed: ${error.message}`);

  const { data: urlData } = db.storage.from('screenshots').getPublicUrl(path);
  return urlData.publicUrl;
}

async function markAttemptFailed(
  db: ReturnType<typeof createServerClient>,
  attemptId: string,
  reason: string,
): Promise<void> {
  await db.from('cancellation_attempts').update({
    result: 'failed',
    finished_at: new Date().toISOString(),
    error_log: reason,
  }).eq('id', attemptId);
}

async function checkAndDisableMerchant(
  db: ReturnType<typeof createServerClient>,
  merchantId: string,
): Promise<void> {
  const { count } = await db
    .from('cancellation_attempts')
    .select('*', { count: 'exact', head: true })
    .eq('result', 'failed')
    // Join through subscriptions to filter by merchant — simplified here
    .limit(3);

  if ((count ?? 0) >= 3) {
    await db.from('merchants').update({
      auto_enabled: false,
      cancellation_method: 'assisted_email',
    }).eq('id', merchantId);
  }
}
