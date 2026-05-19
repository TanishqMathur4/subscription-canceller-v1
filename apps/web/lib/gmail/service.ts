import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { createServerClient } from '@repo/db';
import { getOAuthClient, getGmailClient } from './client';

const ALGORITHM = 'aes-256-gcm';

function encryptTokenBundle(tokens: object): string {
  const key = Buffer.from(process.env.APP_ENCRYPTION_KEY!, 'hex');
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const json = JSON.stringify(tokens);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptTokenBundle(stored: string): { access_token: string; refresh_token: string } {
  const [ivHex, tagHex, encHex] = stored.split(':');
  const key = Buffer.from(process.env.APP_ENCRYPTION_KEY!, 'hex');
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const json = decipher.update(Buffer.from(encHex, 'hex')) + decipher.final('utf8');
  return JSON.parse(json);
}

export async function exchangeCode(userId: string, code: string): Promise<void> {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);

  if (!tokens.access_token || !tokens.refresh_token) {
    throw new Error('Missing tokens from Google OAuth');
  }

  // Get the user's email address
  client.setCredentials(tokens);
  const { google } = await import('googleapis');
  const oauth2 = google.oauth2({ version: 'v2', auth: client });
  const { data } = await oauth2.userinfo.get();

  const db = createServerClient();
  await db.from('email_connections').upsert({
    user_id: userId,
    email_address: data.email!,
    encrypted_tokens: encryptTokenBundle(tokens),
  }, { onConflict: 'user_id' });

  // Register Gmail push notifications
  const gmail = getGmailClient(tokens.access_token, tokens.refresh_token!);
  await gmail.users.watch({
    userId: 'me',
    requestBody: { topicName: process.env.GMAIL_PUBSUB_TOPIC, labelIds: ['INBOX'] },
  });
}

export async function getEmailsForUser(
  emailAddress: string,
  historyId: string,
): Promise<Array<{ id: string; subject: string; body: string }>> {
  const db = createServerClient();
  const { data, error } = await db
    .from('email_connections')
    .select('encrypted_tokens')
    .eq('email_address', emailAddress)
    .single();

  if (error || !data) throw new Error(`Email connection not found for ${emailAddress}`);

  const { access_token, refresh_token } = decryptTokenBundle(data.encrypted_tokens);
  const gmail = getGmailClient(access_token, refresh_token);

  const historyRes = await gmail.users.history.list({
    userId: 'me',
    startHistoryId: historyId,
    historyTypes: ['messageAdded'],
  });

  const messageIds = (historyRes.data.history ?? [])
    .flatMap(h => h.messagesAdded ?? [])
    .map(m => m.message?.id)
    .filter((id): id is string => !!id);

  const messages = await Promise.all(
    messageIds.map(async id => {
      const msg = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
      const headers = msg.data.payload?.headers ?? [];
      const subject = headers.find(h => h.name === 'Subject')?.value ?? '';
      const bodyPart = msg.data.payload?.parts?.find(p => p.mimeType === 'text/plain');
      const body = bodyPart?.body?.data
        ? Buffer.from(bodyPart.body.data, 'base64').toString('utf8')
        : '';
      return { id, subject, body };
    }),
  );

  return messages;
}
