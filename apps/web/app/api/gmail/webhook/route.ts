import { NextResponse } from 'next/server';
import { z } from 'zod';
import { inngest } from '@/lib/inngest/client';

// Google Pub/Sub push message schema
const PubSubBody = z.object({
  message: z.object({
    data: z.string(), // base64-encoded JSON
    messageId: z.string(),
  }),
  subscription: z.string(),
});

export async function POST(req: Request) {
  const parsed = PubSubBody.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  const decoded = JSON.parse(
    Buffer.from(parsed.data.message.data, 'base64').toString('utf8'),
  ) as { emailAddress: string; historyId: string };

  await inngest.send({
    name: 'gmail/new-messages',
    data: { emailAddress: decoded.emailAddress, historyId: decoded.historyId },
  });

  // Must return 2xx or Google will retry
  return NextResponse.json({ received: true });
}
