import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createServerClient } from '@repo/db';

export async function GET() {
  const supabase = createRouteHandlerClient({ cookies });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const db = createServerClient();
  const [profile, subscriptions, transactions, savingsLog] = await Promise.all([
    db.from('profiles').select('*').eq('id', user.id).single(),
    db.from('subscriptions').select('*, merchants(name, slug)').eq('user_id', user.id),
    db.from('transactions').select('*').eq('user_id', user.id),
    db.from('savings_log').select('*').eq('user_id', user.id),
  ]);

  return NextResponse.json(
    {
      exported_at: new Date().toISOString(),
      profile: profile.data,
      subscriptions: subscriptions.data,
      transactions: transactions.data,
      savings_log: savingsLog.data,
    },
    {
      headers: {
        'Content-Disposition': 'attachment; filename="my-data-export.json"',
      },
    },
  );
}
