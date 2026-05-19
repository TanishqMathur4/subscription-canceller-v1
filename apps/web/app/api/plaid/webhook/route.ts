import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyPlaidWebhook } from '@/lib/plaid/service';
import { inngest } from '@/lib/inngest/client';

const WebhookBody = z.object({
  webhook_type: z.string(),
  webhook_code: z.string(),
  item_id: z.string(),
  error: z.unknown().nullable().optional(),
});

export async function POST(req: Request) {
  const rawBody = await req.text();

  const isValid = await verifyPlaidWebhook(
    rawBody,
    req.headers.get('plaid-verification') ?? '',
  );
  if (!isValid) return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });

  const body = WebhookBody.parse(JSON.parse(rawBody));

  if (
    body.webhook_type === 'TRANSACTIONS' &&
    (body.webhook_code === 'SYNC_UPDATES_AVAILABLE' || body.webhook_code === 'DEFAULT_UPDATE')
  ) {
    await inngest.send({
      name: 'plaid/sync-transactions',
      data: { plaidItemId: body.item_id },
    });
  }

  return NextResponse.json({ received: true });
}
