import { z } from 'zod';

export const CancellationAttemptSchema = z.object({
  id: z.string().uuid(),
  subscriptionId: z.string().uuid(),
  method: z.enum(['auto', 'assisted_email', 'assisted_phone', 'assisted_chat', 'manual_only']),
  result: z.enum(['success', 'failed', 'in_progress']),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  screenshotUrl: z.string().url().nullable(),
  errorLog: z.string().nullable(),
});

export type CancellationAttempt = z.infer<typeof CancellationAttemptSchema>;

export const AssistedArtifactSchema = z.object({
  type: z.enum(['email', 'phone_script', 'deep_link']),
  subject: z.string().optional(),
  body: z.string().optional(),
  script: z.string().optional(),
  url: z.string().url().optional(),
  merchantName: z.string(),
});

export type AssistedArtifact = z.infer<typeof AssistedArtifactSchema>;
