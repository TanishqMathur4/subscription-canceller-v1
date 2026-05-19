import { z } from 'zod';

export const SubscriptionSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  merchantId: z.string().uuid(),
  merchantName: z.string(),
  amountCents: z.number().int().positive(),
  billingCycle: z.enum(['monthly', 'annual', 'weekly', 'quarterly']),
  status: z.enum(['active', 'pending_confirmation', 'cancelling', 'cancelled', 'failed']),
  detectedAt: z.string().datetime(),
  confirmedAt: z.string().datetime().nullable(),
  confidence: z.number().min(0).max(1),
});

export type Subscription = z.infer<typeof SubscriptionSchema>;

export const ConfirmSubscriptionSchema = z.object({
  action: z.enum(['confirm', 'reject']),
});

export const InitiateCancellationSchema = z.object({
  subscriptionId: z.string().uuid(),
});
