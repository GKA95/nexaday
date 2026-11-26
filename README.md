# NexaDay — Daily Planning & Idea Vault SaaS PWA

**Brand:** NexaDay by NexaFlow Technologies  
**Tagline:** *Plan your day. Capture your ideas. Make things happen.*

## Architecture Summary

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand, Dexie (per-account IndexedDB offline storage), Recharts, `vite-plugin-pwa`.
- **Backend (Local / Container):** Node.js 22 (`tsx server.ts`), Express, built-in `node:sqlite` (`DatabaseSync`), RFC 6238 TOTP MFA, `scrypt` password hashing, and `@google/genai`.
- **Cloudflare Deployment Target:** `wrangler.toml`, `cloudflare/worker.ts`, and `cloudflare/migrations/0001_init.sql` for Cloudflare Workers, Cloudflare D1 SQLite, static assets, and 12-hour Cron Trigger FX refresh.

## Pricing & Trial Model

- **7-Day Free Trial (168 hours UTC):** Activated automatically on first account sign-up with zero card or Mobile Money details required upfront.
- **Strict Application Lock:** When the 7-day trial or paid subscription expires, workspace modules, sync, search, and AI lock immediately while preserving all user records, data export, account deletion, support, and `/upgrade` checkout.
- **USD Base Pricing Only:** Plus (`$5/mo` or `$50/yr`), Pro (`$10/mo` or `$100/yr`).
- **Live GHS Conversion:** Checkout converts USD to GHS dynamically using the latest verified rate from `https://open.er-api.com/v6/latest/USD`, locks a 15-minute quotation, and settles in GHS via Paystack (`mobile_money`, `card`, `bank`).

## Environment Variables

Copy `.env.example` to `.env` (or configure secrets in Cloudflare Workers / AI Studio Secrets):

| Variable | Required For | Notes |
|---|---|---|
| `GEMINI_API_KEY` | Mode B Gemini AI Assistant | Server-side only; never exposed to client |
| `APP_URL` | Google OAuth & Paystack callbacks | Public app base URL |
| `SESSION_SECRET` | Offline entitlement & session signing | 32+ random hex characters |
| `PAYSTACK_SECRET_KEY` | Paystack checkout & webhooks | Live or test secret key (`sk_...`) |
| `PAYSTACK_PUBLIC_KEY` | Paystack public checkout capability flag | `pk_...` |
| `GOOGLE_CLIENT_ID` | Google Sign-In OAuth | Optional; direct email trial registration also works |
| `GOOGLE_CLIENT_SECRET` | Google Sign-In OAuth | Server-side only |
| `ADMIN_PASSCODE` | Optional `/management` override | First-run `/management` bootstrap claims Super Admin + TOTP if unset |

## Commands

```bash
npm install
npm run dev        # Start Express + Vite dev server on port 3000
npm run test       # Run Vitest unit & integration suite
npm run lint       # TypeScript type-check
npm run build      # Production Vite + PWA service worker build
```

## Cloudflare Workers + D1 Free Hosting Deployment

```bash
npx wrangler login
npx wrangler d1 create nexaday-production
# Copy the returned database_id into wrangler.toml
npx wrangler d1 migrations apply nexaday-production --remote
npx wrangler secret put SESSION_SECRET    # 32+ random characters
npx wrangler secret put GEMINI_API_KEY    # Optional: enables Mode B AI
npx wrangler secret put PAYSTACK_SECRET_KEY # Optional: enables GHS checkout
npm run build
npx wrangler deploy
```
