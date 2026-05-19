import { z } from 'zod';

export const TransactionSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  plaidTransactionId: z.string(),
  merchantName: z.string().nullable(),
  amountCents: z.number().int(),
  date: z.string().date(),
  isRecurring: z.boolean().nullable(),
  merchantSlug: z.string().nullable(),
  classificationConfidence: z.number().min(0).max(1).nullable(),
  rawData: z.record(z.unknown()),
});

export type Transaction = z.infer<typeof TransactionSchema>;

export const ClassifyTransactionOutputSchema = z.object({
  isRecurring: z.boolean(),
  merchantSlug: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  billingCycle: z.enum(['monthly', 'annual', 'weekly', 'quarterly']).nullable(),
});

export type ClassifyTransactionOutput = z.infer<typeof ClassifyTransactionOutputSchema>;
