import { generateObject, generateText } from 'ai';
import { createGroq } from '@ai-sdk/groq';
import { createAnthropic } from '@ai-sdk/anthropic';
import { z } from 'zod';
import type { ClassifyTransactionOutput, ParseEmailOutput } from '@repo/shared';
import {
  ClassifyTransactionOutputSchema,
  ParseEmailOutputSchema,
} from '@repo/shared';

// This file is the ONLY place provider SDKs are imported.
// Feature code must import from this package, never directly from ai-sdk providers.

function getModel() {
  const provider = process.env.LLM_PROVIDER ?? 'groq';
  const modelName = process.env.LLM_MODEL ?? 'llama-3.3-70b-versatile';

  if (provider === 'anthropic') {
    const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    return anthropic(modelName);
  }

  const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });
  return groq(modelName);
}

export async function classifyTransaction(
  merchantName: string,
  amountCents: number,
  date: string,
): Promise<ClassifyTransactionOutput> {
  const { object } = await generateObject({
    model: getModel(),
    schema: ClassifyTransactionOutputSchema,
    prompt: `Classify this bank transaction. Determine if it is a recurring subscription charge.

Merchant: ${merchantName}
Amount: $${(amountCents / 100).toFixed(2)}
Date: ${date}

Return whether this is a recurring subscription, the normalized merchant slug (e.g. "netflix", "spotify"),
your confidence (0–1), and the billing cycle if recurring.`,
  });

  return object;
}

export async function parseEmail(
  subject: string,
  bodyText: string,
): Promise<ParseEmailOutput> {
  const { object } = await generateObject({
    model: getModel(),
    schema: ParseEmailOutputSchema,
    prompt: `Parse this email and extract subscription billing information.

Subject: ${subject}

Body:
${bodyText.slice(0, 4000)}

Identify the merchant, amount charged, billing cycle, whether this is a receipt/trial-ending/price-change,
and next billing date if present.`,
  });

  return object;
}

export async function generateCancellationEmail(
  merchantName: string,
  userFullName: string,
  accountEmail: string,
): Promise<{ subject: string; body: string }> {
  const { text } = await generateText({
    model: getModel(),
    prompt: `Write a concise, professional cancellation email for a ${merchantName} subscription.

User name: ${userFullName}
Account email: ${accountEmail}

Format your response as JSON with "subject" and "body" keys. The email should be polite,
clearly state the cancellation request, and ask for written confirmation.`,
  });

  const parsed = JSON.parse(text) as { subject: string; body: string };
  return parsed;
}
