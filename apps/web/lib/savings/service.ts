import { createServerClient } from '@repo/db';

interface SavingsSummary {
  totalSavedCentsThisMonth: number;
  totalSavedCentsThisYear: number;
  totalSavedCentsAllTime: number;
  cancelledCount: number;
}

export async function computeSavings(userId: string): Promise<SavingsSummary> {
  const db = createServerClient();
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const startOfYear = new Date(now.getFullYear(), 0, 1).toISOString();

  const { data: log } = await db
    .from('savings_log')
    .select('amount_cents, logged_at')
    .eq('user_id', userId);

  const entries = log ?? [];

  const totalAllTime = entries.reduce((sum, e) => sum + e.amount_cents, 0);
  const totalThisYear = entries
    .filter(e => e.logged_at >= startOfYear)
    .reduce((sum, e) => sum + e.amount_cents, 0);
  const totalThisMonth = entries
    .filter(e => e.logged_at >= startOfMonth)
    .reduce((sum, e) => sum + e.amount_cents, 0);

  const { count } = await db
    .from('subscriptions')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('status', 'cancelled');

  return {
    totalSavedCentsAllTime: totalAllTime,
    totalSavedCentsThisYear: totalThisYear,
    totalSavedCentsThisMonth: totalThisMonth,
    cancelledCount: count ?? 0,
  };
}
