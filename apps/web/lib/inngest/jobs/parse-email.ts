import { inngest } from '../client';
import { createServerClient } from '@repo/db';
import { parseEmail as aiParseEmail } from '@repo/ai';
import { getEmailsForUser } from '@/lib/gmail/service';

export const parseEmail = inngest.createFunction(
  { id: 'parse-email', concurrency: { limit: 10 } },
  [{ event: 'gmail/new-messages' }],
  async ({ event, step }) => {
    const { emailAddress, historyId } = event.data as { emailAddress: string; historyId: string };
    const db = createServerClient();

    const emails = await step.run('fetch-emails', async () =>
      getEmailsForUser(emailAddress, historyId),
    );

    for (const email of emails) {
      await step.run(`parse-${email.id}`, async () => {
        const result = await aiParseEmail(email.subject, email.body);

        if (result.emailType === 'trial_ending') {
          // Surface an alert — for now we store a signal on the subscription
          const { data: conn } = await db
            .from('email_connections')
            .select('user_id')
            .eq('email_address', emailAddress)
            .single();
          if (!conn) return;

          await inngest.send({
            name: 'subscriptions/detect',
            data: { userId: conn.user_id, merchantSlug: result.merchantName.toLowerCase().replace(/\s+/g, '_') },
          });
        }

        if (result.emailType === 'receipt' && result.merchantName && result.amountCents) {
          const { data: conn } = await db
            .from('email_connections')
            .select('user_id')
            .eq('email_address', emailAddress)
            .single();
          if (!conn) return;

          await inngest.send({
            name: 'subscriptions/detect',
            data: {
              userId: conn.user_id,
              merchantSlug: result.merchantName.toLowerCase().replace(/\s+/g, '_'),
              amountCents: result.amountCents,
              billingCycle: result.billingCycle,
            },
          });
        }
      });
    }

    // Update Gmail history cursor
    await step.run('update-history-id', async () => {
      await db
        .from('email_connections')
        .update({ history_id: historyId })
        .eq('email_address', emailAddress);
    });
  },
);
