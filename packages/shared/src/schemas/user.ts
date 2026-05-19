import { z } from 'zod';

export const UserProfileSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().nullable(),
  tier: z.enum(['free', 'paid']),
  createdAt: z.string().datetime(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;

export const UpdateProfileSchema = z.object({
  fullName: z.string().min(1).max(100).optional(),
});

export const ParseEmailOutputSchema = z.object({
  merchantName: z.string(),
  amountCents: z.number().int().positive().nullable(),
  billingCycle: z.enum(['monthly', 'annual', 'weekly', 'quarterly']).nullable(),
  emailType: z.enum(['receipt', 'trial_ending', 'price_change', 'other']),
  nextBillingDate: z.string().date().nullable(),
});

export type ParseEmailOutput = z.infer<typeof ParseEmailOutputSchema>;
