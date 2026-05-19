export type CancellationMethod =
  | 'auto'
  | 'assisted_email'
  | 'assisted_phone'
  | 'assisted_chat'
  | 'manual_only';

export type SubscriptionStatus =
  | 'active'
  | 'pending_confirmation'
  | 'cancelling'
  | 'cancelled'
  | 'failed';

export type CancellationResult = 'success' | 'failed' | 'in_progress';

export type EmailType = 'receipt' | 'trial_ending' | 'price_change' | 'other';

export type BillingCycle = 'monthly' | 'annual' | 'weekly' | 'quarterly';
