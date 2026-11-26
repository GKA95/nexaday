# NexaDay Production Readiness & Security Report

## 1. Implemented & Verified in Current Codebase

- **Pricing, Trial & Lock Logic (`server/entitlements.ts`, `server/billing.ts`, `shared/types.ts`):**
  - Automatic 168-hour UTC 7-day free trial upon registration without requiring upfront payment or card details.
  - Strict lock upon trial/subscription expiration (`hasProductivityAccess === false`) redirecting `/app/*` routes to `/upgrade` and returning `403 SUBSCRIPTION_REQUIRED` from `/api/productivity/*` and `/api/ai/*`, while preserving `/billing`, `/upgrade`, `/support`, `/api/account/export`, and `DELETE /api/account`.
  - USD-only base plans (`500` cents Plus Monthly, `5000` cents Plus Annual, `1000` cents Pro Monthly, `10000` cents Pro Annual) with integer-cent to pesewa conversion (`calculateGhsFromUsdCents`), 15-minute quotation locks, and Paystack raw-body HMAC-SHA512 webhook idempotency.
- **Live Exchange Rate Service (`server/exchange.ts`):**
  - Fetches `https://open.er-api.com/v6/latest/USD`, caches approved rates in `exchange_rates`, logs provider failures to `exchange_rate_failures`, blocks checkout if rate is missing or older than `max_exchange_rate_age_hours` (default 48h), and supports audited emergency admin overrides.
- **Privacy-Safe Dual-Mode AI (`server/ai.ts`):**
  - Mode A deterministic local rule-based analysis consumes `0` AI credits and transmits no data externally.
  - Mode B generic planning assistant runs server-side via `@google/genai`, filters PII (`emails`, `phones`, `credentials`, private journals), and atomically reserves/commits/refunds AI credits in `ai_credit_ledger`.
- **Security Controls (`server/security.ts`, `server/routes/admin.ts`):**
  - First-run atomic Super Admin bootstrap at `/management` with `scrypt` password hashing and RFC 6238 6-digit TOTP MFA (zero hardcoded admin passwords).
  - Server-side `sanitizeRichHtml` allowlist on rich-text Notes and CMS blocks.
  - Same-origin / Bearer token verification, rate limiting on auth/billing/AI endpoints, and `HttpOnly; Secure; SameSite=None; Partitioned` session cookies.
- **Offline PWA & Encrypted Backups (`vite.config.ts`, `src/db/dexie.ts`, `src/pages/app/WorkspaceUtilityPages.tsx`):**
  - Per-account `NexaDayDB_${userId}` IndexedDB store cleared on logout, `VitePWA` Workbox service worker excluding `/api/*`, and browser Web Crypto API (`PBKDF2-SHA256` + `AES-256-GCM`) encrypted workspace backup export/restore.

## 2. Requires External Credentials Before Live Production Traffic

- **Paystack Checkout (`PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`):** Quotation generation works from live FX rates immediately, while `/api/billing/checkout` and webhook verification require your Paystack secret key and webhook URL registration (`https://<domain>/api/webhooks/paystack`).
- **Gemini AI Generation (`GEMINI_API_KEY`):** Mode A offline insights work without any key; Mode B Gemini framework generation requires `GEMINI_API_KEY` configured in server secrets.
- **Google Sign-In (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_URL`):** Direct email 7-day trial registration works out of the box; Google OAuth sign-in activates automatically once Google client credentials and authorized redirect URI (`<APP_URL>/api/auth/google/callback`) are configured.
- **Email Magic Links / Transactional Email (Resend / Postmark / SES):** Not configured in this local build; email registration starts the trial session immediately upon verified form submission, and production deployments intending email-verified magic links should plug in a transactional email provider.

## 3. Architecture & Operational Limitations to Note

- **SQLite Runtime Split:** Local/preview runtime uses Express + Node 22 `node:sqlite` (`data/nexaday.sqlite`), while Cloudflare Workers production uses D1 via `cloudflare/worker.ts`. Ensure any future API route additions are mirrored between `server.ts` and `cloudflare/worker.ts` before deploying to Cloudflare edge.
- **Rate Limiter Scope:** The Express in-memory sliding-window rate limiter resets per container instance; when running behind Cloudflare Workers in production, pair it with Cloudflare WAF / Rate Limiting rules at the edge.
- **Free-Tier Limits:** Unpaid Gemini API usage (`gemini-4-hydrogen` / `gemini-3.1-flash-lite`) enforces provider rate limits and should remain restricted to non-PII generic planning topics (Mode C contextual AI remains disabled by default).
