# CLAUDE.md — Subscription Canceller

## Project overview

**Product**: A mobile-first app that detects all of a user's recurring subscriptions from their bank transactions and email receipts, surfaces wasted spend, and helps them cancel — automatically where possible, assisted (pre-filled emails, scripts, deep links) where automation is unreliable.

**Why it exists**: Rocket Money / Truebill reminds users to cancel but doesn't actually cancel. Users are losing $40–$340/month to forgotten subscriptions. The "we cancel for you" promise is the wedge.

**Target user**: US-based adults, 22–45, with 5+ active subscriptions, comfortable connecting a bank account.

**V1 scope (hybrid automation)**:
- Detect subscriptions (bank + email parsing)
- Auto-cancel the "easy 20" (Netflix, Spotify, Hulu, Disney+, NYT, etc. — services with clean self-serve cancellation flows)
- Assisted cancellation for everything else: pre-filled email templates, phone scripts, deep links to cancellation pages
- Savings dashboard ("you've saved $X this year")

**Out of scope for V1**: Voice agents calling gyms/cable companies (V2), full negotiation for lower rates (V2), credit card analysis (V2).

---

## Tech stack

### Frontend
- **Mobile**: React Native + Expo (TypeScript). Expo for OTA updates and easy iOS/Android builds.
- **Web companion**: Next.js 14 (App Router, TypeScript) for marketing site + read-only dashboard.
- **UI**: Tamagui (cross-platform RN + web component library) OR NativeWind (Tailwind for RN). Default to NativeWind unless we need design-system-level theming.
- **State**: Zustand for client state. TanStack Query for server state. No Redux.

### Backend
- **API**: Next.js API routes (App Router, route handlers) for synchronous requests.
- **Worker service**: Separate Node.js service on Railway for long-running cancellation jobs (Playwright automation, email sending). Triggered via Inngest.
- **Background jobs**: Inngest (generous free tier, way easier than BullMQ for our level).

### Data
- **Database**: Supabase (Postgres). Use Row Level Security (RLS) for multi-tenant isolation from day one.
- **Auth**: Supabase Auth (email + magic link to start, add Apple/Google later for mobile).
- **File storage**: Supabase Storage (for cancellation confirmation screenshots).
- **Secrets**: Supabase Vault or Doppler. Never commit `.env`.

### External services
- **Bank data**: Plaid (sandbox free, production ~$0.30–$1/connected account/month). This is the biggest variable cost — track it.
- **Email parsing**: Nylas or direct Gmail API + IMAP. Start with Gmail-only OAuth in V1.
- **LLM (cheap tier)**: Groq API (Llama 3.3 70B or whatever's current) for transaction classification and email parsing.
- **LLM (production tier)**: Anthropic Claude (claude-haiku-4-5 for classification, claude-sonnet-4-6 for harder reasoning). Migration path: swap via abstraction layer, no code changes outside that layer.
- **LLM abstraction**: Vercel AI SDK (`ai` package). Lets us swap providers with a one-line model change.
- **Browser automation**: Playwright in a containerized worker on Railway. For the "auto-cancel the easy 20" feature.
- **Payments (our subscription)**: Stripe. Standard subscriptions, not Connect.
- **Email sending**: Resend (free tier 100/day, $20/mo for 50K).
- **Monitoring**: Sentry (free tier).
- **Analytics**: PostHog (generous free tier, includes feature flags + session replay).

### Hosting
- **Web + API**: Vercel (free tier fine until we have traffic).
- **Worker service**: Railway (free $5/mo credit, then ~$5–20/mo).
- **Database**: Supabase free tier (500MB) → Pro at $25/mo when we outgrow it.

---

## Architecture principles

### LLM abstraction is non-negotiable
Every LLM call goes through `lib/ai/client.ts`. The file exports a single `generateText` / `generateObject` function. Switching from Groq to Claude is a config change. Never import Groq or Anthropic SDKs directly in feature code.

```ts
// lib/ai/client.ts — the ONLY place provider SDKs are imported
import { generateText as aiGenerateText } from 'ai';
import { groq } from '@ai-sdk/groq';
import { anthropic } from '@ai-sdk/anthropic';

const provider = process.env.LLM_PROVIDER === 'anthropic' ? anthropic : groq;
const model = process.env.LLM_MODEL;

export async function classify(prompt: string) {
  return aiGenerateText({ model: provider(model), prompt });
}
```

### Cancellation flows are versioned site-specific scripts
Each merchant we auto-cancel for has a `cancellation_script` record in the DB:
- `merchant_id`, `version`, `script_steps` (JSON), `success_selector`, `last_verified_at`
- Scripts break when sites change. Track success rate; auto-disable scripts below 70% success.
- Always screenshot the final state and store it as proof.

### Plaid is expensive — design for it
- Cache transactions aggressively (refresh max once/day per user).
- For free-tier users: only sync the last 90 days. Paid: 24 months.
- Track Plaid cost per user; show it in an internal dashboard.

### Idempotency is critical for cancellations
Never cancel the same subscription twice. Every cancellation attempt has a UUID; re-running a job with the same UUID is a no-op. The user's wrath if you accidentally double-cancel something they re-subscribed to is severe.

### Human-in-the-loop fallback always available
If automation fails 3 times for a merchant, flip that merchant to "assisted only" mode globally and notify ops. Users should see "We'll prep the email/script — you send it" instead of a broken flow.

---

## Data model (Supabase / Postgres)

Core tables — design these to support the cancellation lifecycle:

- `users` — Supabase Auth handles this. Extend with `profile` table.
- `bank_connections` — Plaid item per user. Encrypted access tokens.
- `email_connections` — Gmail OAuth tokens per user.
- `merchants` — global table of known subscription merchants (Netflix, Spotify, etc). Includes `cancellation_method` enum: `auto | assisted_email | assisted_phone | assisted_chat | manual_only`.
- `subscriptions` — user's detected subscriptions. References merchant. Status: `active | cancelling | cancelled | failed`.
- `transactions` — raw bank transactions, with classification confidence score.
- `cancellation_attempts` — every attempt logged: started_at, finished_at, method, result, screenshot_url, error_log.
- `cancellation_scripts` — versioned Playwright scripts per merchant.
- `savings_log` — append-only log of saved $/month per user, for the dashboard.

Use RLS on every user-scoped table. Test RLS in CI.

---

## Data pipeline

1. **Ingestion**:
   - Plaid webhook → new transactions → queue classification job
   - Gmail push notification → new email → queue email parsing job
2. **Classification** (LLM):
   - Transaction-level: is this recurring? Match to known merchant or flag as new.
   - Email-level: is this a receipt, trial-ending notification, or price change?
3. **Subscription detection**:
   - Heuristic + LLM: cluster transactions by merchant + amount + cadence
   - Confidence score → auto-confirm above 0.9, ask user below
4. **User review**: user sees detected subscriptions, confirms or rejects.
5. **Cancellation flow** (user-initiated):
   - If merchant.method = `auto`: dispatch Playwright job → screenshot proof → mark cancelled
   - If `assisted_*`: generate pre-filled artifact (email/script) → user sends → user marks done
6. **Verification**:
   - Watch bank transactions for 60 days — if charge appears again, alert user and re-attempt.

---

## Security & compliance

- **PII**: bank tokens, emails, transactions. Encrypt at rest (Supabase handles disk-level; we also encrypt access tokens at app-level with a KMS key).
- **No raw bank credentials**: only Plaid tokens. Never store bank passwords.
- **GDPR/CCPA**: user can export and delete all data. Build the endpoint from day one.
- **SOC 2**: not needed until enterprise, but document everything as if we'll need it.
- **Plaid compliance**: their legal agreement requires specific privacy policy language. Copy their template.
- **Cancellation legal**: we are acting as the user's agent. Get explicit consent per cancellation (not blanket consent). Log the consent click.

---

## Folder structure (monorepo via Turborepo)

```
/apps
  /mobile          # React Native + Expo
  /web             # Next.js (marketing + dashboard)
  /worker          # Node.js worker service (Playwright jobs)
/packages
  /db              # Supabase types, migrations, query helpers
  /ai              # LLM abstraction layer
  /shared          # Shared types, validation schemas (zod)
  /ui              # Shared UI primitives (if using Tamagui)
/infra             # IaC, deployment configs
```

---

## Development guidelines

### Writing code
- TypeScript strict mode everywhere. No `any` without a comment explaining why.
- Zod schemas for all external data (Plaid responses, LLM outputs, API inputs).
- Server-side validation always; never trust the client.
- Async functions: always handle errors explicitly; no silent catches.
- No business logic in API route handlers — put it in `/lib` services that are testable.

### Testing
- Unit tests for classification logic, cancellation script runners, money math.
- Integration tests for Plaid → DB → classification pipeline using Plaid sandbox.
- E2E tests for the top 5 auto-cancel flows (Playwright recording its own automation).
- CI must pass before merge.

### Commits & PRs
- Conventional commits (`feat:`, `fix:`, `chore:`, `refactor:`).
- Small PRs (< 400 lines diff). Big PRs get rejected.

### When working with Claude Code
- **Always read this file first** before making changes to any feature area.
- For new merchant cancellation scripts: create them under `/worker/scripts/merchants/<merchant_slug>/v1.ts` using the existing template.
- For LLM-touching code: route through `packages/ai`, never import provider SDKs in feature code.
- For DB changes: write a Supabase migration in `packages/db/migrations`. Never modify schema directly in the dashboard.
- When uncertain about Plaid behavior, check `/docs/plaid-notes.md` (internal gotchas we've hit) before guessing.
- Cost-sensitive operations (Plaid syncs, LLM calls): always estimate the cost-per-user impact and put it in the PR description.

---

## What success looks like

- **V1 launch (3 months)**: 500 users, $5K MRR, 80% Plaid connection success rate.
- **Top 20 merchant auto-cancel success rate**: >85%.
- **NPS**: >50 (savings amount is highly correlated with NPS — track this).
- **CAC payback**: under 6 months from $9.99/mo subscription.

## Open questions / TODOs

- [ ] Plaid vs MX vs Finicity — Plaid is default but evaluate pricing at 10K users.
- [ ] Email parsing: Gmail only V1, when to add Outlook?
- [ ] Should we offer a "we'll negotiate your bills" upsell (Rocket Money does this) — V2 decision.
- [ ] Voice agent integration (Bland.ai, Vapi) — research for gym/cable cancellations.
- [ ] Terms of service: get a real lawyer before launch. Acting as a user's agent has liability.
