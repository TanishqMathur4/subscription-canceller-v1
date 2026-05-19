-- Enable pgcrypto for UUID generation
create extension if not exists "pgcrypto";

-- ============================================================
-- PROFILES (extends Supabase Auth users)
-- ============================================================
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  tier        text not null default 'free' check (tier in ('free', 'paid')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can view their own profile"
  on public.profiles for select using (auth.uid() = id);

create policy "Users can update their own profile"
  on public.profiles for update using (auth.uid() = id);

-- Auto-create profile on signup
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============================================================
-- MERCHANTS (global, not user-scoped)
-- ============================================================
create table public.merchants (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null,
  slug                 text not null unique,
  cancellation_method  text not null default 'manual_only'
                       check (cancellation_method in ('auto','assisted_email','assisted_phone','assisted_chat','manual_only')),
  cancellation_url     text,
  support_email        text,
  support_phone        text,
  auto_success_rate    numeric(5,4),         -- tracked 0.0000–1.0000
  auto_enabled         boolean not null default false,
  created_at           timestamptz not null default now()
);

-- Seed the "easy 20" auto-cancellable merchants
insert into public.merchants (name, slug, cancellation_method, auto_enabled) values
  ('Netflix',      'netflix',      'auto', true),
  ('Spotify',      'spotify',      'auto', true),
  ('Hulu',         'hulu',         'auto', true),
  ('Disney+',      'disney_plus',  'auto', true),
  ('Apple TV+',    'apple_tv',     'auto', true),
  ('HBO Max',      'hbo_max',      'auto', true),
  ('Paramount+',   'paramount',    'auto', true),
  ('Peacock',      'peacock',      'auto', true),
  ('Amazon Prime', 'amazon_prime', 'auto', true),
  ('YouTube Premium','youtube_premium','auto', true),
  ('New York Times','nytimes',     'auto', true),
  ('Washington Post','wapo',       'auto', true),
  ('Duolingo',     'duolingo',     'auto', true),
  ('Adobe CC',     'adobe_cc',     'assisted_email', false),
  ('Microsoft 365','microsoft_365','auto', true),
  ('Dropbox',      'dropbox',      'auto', true),
  ('Headspace',    'headspace',    'auto', true),
  ('Calm',         'calm',         'auto', true),
  ('NordVPN',      'nordvpn',      'auto', true),
  ('ExpressVPN',   'expressvpn',   'auto', true);

-- ============================================================
-- BANK CONNECTIONS (Plaid items)
-- ============================================================
create table public.bank_connections (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id      text not null unique,
  encrypted_token    text not null,          -- app-level encrypted Plaid access token
  institution_name   text,
  last_synced_at     timestamptz,
  created_at         timestamptz not null default now()
);

alter table public.bank_connections enable row level security;

create policy "Users can manage their own bank connections"
  on public.bank_connections for all using (auth.uid() = user_id);

-- ============================================================
-- EMAIL CONNECTIONS (Gmail OAuth)
-- ============================================================
create table public.email_connections (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles(id) on delete cascade,
  email_address      text not null,
  encrypted_tokens   text not null,          -- app-level encrypted OAuth token bundle
  history_id         text,                   -- Gmail push notification cursor
  created_at         timestamptz not null default now()
);

alter table public.email_connections enable row level security;

create policy "Users can manage their own email connections"
  on public.email_connections for all using (auth.uid() = user_id);

-- ============================================================
-- TRANSACTIONS (raw Plaid transactions)
-- ============================================================
create table public.transactions (
  id                         uuid primary key default gen_random_uuid(),
  user_id                    uuid not null references public.profiles(id) on delete cascade,
  plaid_transaction_id       text not null unique,
  merchant_name              text,
  amount_cents               integer not null,
  date                       date not null,
  is_recurring               boolean,
  merchant_slug              text references public.merchants(slug),
  classification_confidence  numeric(5,4),
  billing_cycle              text check (billing_cycle in ('monthly','annual','weekly','quarterly')),
  raw_data                   jsonb not null default '{}',
  created_at                 timestamptz not null default now()
);

alter table public.transactions enable row level security;

create policy "Users can view their own transactions"
  on public.transactions for select using (auth.uid() = user_id);

create index transactions_user_merchant_idx on public.transactions(user_id, merchant_slug);
create index transactions_date_idx on public.transactions(user_id, date desc);

-- ============================================================
-- SUBSCRIPTIONS (detected recurring charges)
-- ============================================================
create table public.subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  merchant_id     uuid not null references public.merchants(id),
  amount_cents    integer not null,
  billing_cycle   text not null check (billing_cycle in ('monthly','annual','weekly','quarterly')),
  status          text not null default 'pending_confirmation'
                  check (status in ('active','pending_confirmation','cancelling','cancelled','failed')),
  confidence      numeric(5,4) not null,
  detected_at     timestamptz not null default now(),
  confirmed_at    timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now()
);

alter table public.subscriptions enable row level security;

create policy "Users can view their own subscriptions"
  on public.subscriptions for select using (auth.uid() = user_id);

create policy "Users can update their own subscriptions"
  on public.subscriptions for update using (auth.uid() = user_id);

-- ============================================================
-- CANCELLATION SCRIPTS (versioned Playwright scripts per merchant)
-- ============================================================
create table public.cancellation_scripts (
  id                uuid primary key default gen_random_uuid(),
  merchant_id       uuid not null references public.merchants(id),
  version           integer not null default 1,
  script_steps      jsonb not null,           -- array of Playwright step descriptors
  success_selector  text,                     -- CSS selector confirming cancellation
  success_rate      numeric(5,4),
  last_verified_at  timestamptz,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  unique (merchant_id, version)
);

-- ============================================================
-- CANCELLATION ATTEMPTS
-- ============================================================
create table public.cancellation_attempts (
  id                uuid primary key default gen_random_uuid(),
  subscription_id   uuid not null references public.subscriptions(id) on delete cascade,
  user_id           uuid not null references public.profiles(id) on delete cascade,
  method            text not null check (method in ('auto','assisted_email','assisted_phone','assisted_chat','manual_only')),
  result            text not null default 'in_progress'
                    check (result in ('success','failed','in_progress')),
  started_at        timestamptz not null default now(),
  finished_at       timestamptz,
  screenshot_url    text,
  error_log         text,
  -- Idempotency: re-running a job with the same UUID is a no-op
  idempotency_key   uuid not null unique default gen_random_uuid()
);

alter table public.cancellation_attempts enable row level security;

create policy "Users can view their own cancellation attempts"
  on public.cancellation_attempts for select using (auth.uid() = user_id);

-- ============================================================
-- SAVINGS LOG (append-only; drives the dashboard)
-- ============================================================
create table public.savings_log (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  subscription_id  uuid not null references public.subscriptions(id) on delete cascade,
  amount_cents     integer not null,          -- monthly equivalent saved
  logged_at        timestamptz not null default now()
);

alter table public.savings_log enable row level security;

create policy "Users can view their own savings"
  on public.savings_log for select using (auth.uid() = user_id);
