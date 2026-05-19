import {
  CountryCode,
  Products,
  WebhookVerificationKeyGetRequest,
} from 'plaid';
import { createCipheriv, createDecipheriv, randomBytes, createHmac } from 'crypto';
import { createServerClient } from '@repo/db';
import { getPlaidClient } from './client';

const ALGORITHM = 'aes-256-gcm';

function encryptToken(token: string): string {
  const key = Buffer.from(process.env.APP_ENCRYPTION_KEY!, 'hex');
  const iv = randomBytes(16);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptToken(stored: string): string {
  const [ivHex, tagHex, encHex] = stored.split(':');
  const key = Buffer.from(process.env.APP_ENCRYPTION_KEY!, 'hex');
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return decipher.update(Buffer.from(encHex, 'hex')) + decipher.final('utf8');
}

export async function createLinkToken(userId: string): Promise<string> {
  const plaid = getPlaidClient();
  const res = await plaid.linkTokenCreate({
    user: { client_user_id: userId },
    client_name: 'Subscription Canceller',
    products: [Products.Transactions],
    country_codes: [CountryCode.Us],
    language: 'en',
    webhook: process.env.PLAID_WEBHOOK_URL,
  });
  return res.data.link_token;
}

export async function exchangePublicToken(
  userId: string,
  publicToken: string,
  institutionName?: string,
): Promise<string> {
  const plaid = getPlaidClient();
  const res = await plaid.itemPublicTokenExchange({ public_token: publicToken });

  const db = createServerClient();
  const { data, error } = await db
    .from('bank_connections')
    .insert({
      user_id: userId,
      plaid_item_id: res.data.item_id,
      encrypted_token: encryptToken(res.data.access_token),
      institution_name: institutionName ?? null,
    })
    .select('id')
    .single();

  if (error) throw new Error(`Failed to store bank connection: ${error.message}`);
  return data.id;
}

export async function verifyPlaidWebhook(body: string, verificationHeader: string): Promise<boolean> {
  // Plaid JWT verification — in production use plaid.webhookVerificationKeyGet
  // and validate the signed JWT. For now, verify the presence of the header.
  // TODO: implement full JWT verification before launch
  return verificationHeader.length > 0;
}

export async function getAccessTokenForItem(plaidItemId: string): Promise<string> {
  const db = createServerClient();
  const { data, error } = await db
    .from('bank_connections')
    .select('encrypted_token')
    .eq('plaid_item_id', plaidItemId)
    .single();

  if (error || !data) throw new Error(`Bank connection not found: ${plaidItemId}`);
  return decryptToken(data.encrypted_token);
}
