# NexaDay Multi-LLM AI Gateway — Setup, Secrets & Cloudflare Deployment Guide

This guide documents how to configure, deploy, monitor, and maintain NexaDay's centralized multi-provider AI gateway (`Groq -> Google Gemini -> Cloudflare Workers AI -> OpenRouter (:free allowlist) -> NexaDay Local Intelligence`) across local Node/Express development and Cloudflare Workers + D1 production.

---

## 1. Create a Groq API Key (Primary Provider)

1. Sign in to the [Groq Console](https://console.groq.com/keys).
2. Click **Create API Key**, name it `nexaday-production`, and copy the `gsk_...` key once.
3. Verify permitted free/rate-limited models and commercial terms in Groq's console before enabling additional models.
4. Store the key **only** as an environment secret (`GROQ_API_KEY`) — never commit it to source files or expose it to frontend code.

---

## 2. Create a Google Gemini API Key (Secondary Provider)

1. Open [Google AI Studio](https://aistudio.google.com/apikey) using your workspace Google account.
2. Click **Create API key**, select or create a Google Cloud project, and copy the key.
3. Configure **Data Logging & Privacy** settings inside Google AI Studio / Cloud Console according to your compliance requirements. NexaDay automatically blocks `sensitive_personal` content and requires explicit user consent + age verification (`18+`) before routing `personal_productivity` context to Gemini free tier.
4. Store the key as `GEMINI_API_KEY`.

---

## 3. Enable Cloudflare Workers AI Binding (Backup Provider)

NexaDay's `wrangler.toml` already defines the native Workers AI binding:

```toml
[ai]
binding = "AI"
```

1. Ensure Workers AI is active in **Cloudflare Dashboard → AI → Workers AI**.
2. Deploy with `npm run cf:deploy` (or `wrangler deploy`). The Worker automatically receives `env.AI.run(...)` with zero extra API keys needed at runtime.
3. For local Node.js development (outside Wrangler), optionally set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in `.env` to call the Cloudflare Workers AI REST API.
4. Daily free-tier neuron ceiling defaults to `10,000` neurons/day (`dailyNeuronLimit` in `ai_providers`).

---

## 4. Create an OpenRouter API Key & Free Model Allowlist (4th Provider)

1. Sign in to [OpenRouter](https://openrouter.ai/keys) and generate an API key (`OPENROUTER_API_KEY`).
2. In **OpenRouter Account → Privacy Settings**, set data collection/training preferences to strict zero-retention / no-training where available.
3. NexaDay strictly enforces an explicit `:free` model allowlist and blocks `openrouter/auto` and paid OpenRouter models when `AI_FREE_ONLY=true`:
   - `meta-llama/llama-3.3-70b-instruct:free`
   - `google/gemma-3-27b-it:free`
   - `mistralai/mistral-small-3.1-24b-instruct:free`

---

## 5. Store Secrets Securely in Cloudflare Workers

Never place provider API keys in `wrangler.toml` `[vars]` or frontend `VITE_*` variables. Always upload them as encrypted Worker Secrets:

```bash
wrangler secret put GROQ_API_KEY
wrangler secret put GEMINI_API_KEY
wrangler secret put OPENROUTER_API_KEY
```

Optional secrets if running REST fallback or auth/billing:

```bash
wrangler secret put SESSION_SECRET
wrangler secret put ADMIN_PASSCODE
wrangler secret put GOOGLE_CLIENT_ID
wrangler secret put GOOGLE_CLIENT_SECRET
wrangler secret put PAYSTACK_SECRET_KEY
wrangler secret put PAYSTACK_PUBLIC_KEY
```

### Adding via Cloudflare Dashboard
Go to **Workers & Pages → nexaday → Settings → Variables and Secrets** (under **Runtime**, not Build variables), add each key with **Type = Secret**, and redeploy.

---

## 6. Apply Database Migrations & Deploy

```bash
# 1. Apply D1 migrations (includes 0003_multi_llm.sql)
npx wrangler d1 migrations apply nexaday-db --remote

# 2. Build frontend & deploy Worker
npm run cf:deploy
```

Verify provider readiness (booleans only, zero secrets leaked) at `/diagnostics` or `GET /api/diagnostics/oauth`.

---

## 7. Enforce Free-Only Mode (Default Safety Guardrail)

Free-only lock is enabled by default in `wrangler.toml`, `.env.example`, and `system_settings`:

- `AI_FREE_ONLY="true"`
- `AI_PAID_FALLBACK_ENABLED="false"`
- `AI_MONTHLY_PAID_BUDGET_USD="0"`

Both runtime enforcement and the Super Admin AI Control Center (`/management` → **AI Governance**) enforce this guardrail: paid models and paid budgets are rejected unless an administrator explicitly disables Free-Only lock and enables Paid Fallback with a non-zero monthly USD budget.

---

## 8. Update the Model Registry Without Code Changes

1. Sign in to `/management` → **AI Governance → Models & Routing**.
2. Use **Register Approved Model** (`POST /api/admin/ai/models`) to add any new free-tier model ID (`providerId`, `modelId`, `displayName`, `isFreeTier`, `isCommercialUseAllowed`, `rpmLimit`, `tpmLimit`, `routingPriority`).
3. Toggle `Enabled` / `Disabled` (`PATCH /api/admin/ai/models/:id`) to promote or retire models immediately.

---

## 9. Adjust Rate Limits, Quotas & Cloudflare Neuron Ceilings

1. Open `/management` → **AI Governance → Providers & Breakers**.
2. Update `Priority` (`routingPriority`), `RPM Limit`, `RPD Limit`, `TPM Limit`, `Daily Neurons` (Cloudflare), or `Timeout (ms)`.
3. Changes take effect immediately (`PATCH /api/admin/ai/providers/:id`) and write an entry to `ai_config_audit_logs`.

---

## 10. Configure Provider Privacy & Data Eligibility Rules

1. Open `/management` → **AI Governance → Privacy Policies**.
2. Review terms, data retention notes, commercial-use flags, and `trainsOnData` status per provider.
3. Toggle **Review Approved** and select permitted data classifications (`generic_public`, `non_confidential`, `personal_productivity`, `confidential_business`, `private_academic`).
4. Note: `sensitive_personal` inputs (journals, private notes, passwords, API keys, financial identifiers) are **always** blocked from external providers and processed only by NexaDay Local Intelligence.

---

## 11. Test Provider Health & Automatic Fallback

- **Single-provider check**: Click **Test Health** (`POST /api/admin/ai/providers/:id/test`) under **Providers & Breakers**.
- **Circuit breaker recovery**: If a provider trips due to repeated `429`/`5xx` responses, inspect `lastErrorCategory` and click **Reset Breaker** (`POST /api/admin/ai/providers/:id/reset-breaker`).
- **End-to-end failover verification**: Temporarily disable Groq (or omit `GROQ_API_KEY`) and send a prompt in `/app/ai`; confirm response disclosure reports `Powered by gemini (...) via automatic fallback.` or Cloudflare / OpenRouter / Local fallback (`0 credits`).

---

## 12. Monitor Usage, Latency, Failures & Cost Estimates

Open `/management` → **AI Governance → Analytics & Quotas** and switch between `daily`, `weekly`, and `monthly`:

- Total requests, successes, failures, fallback rate `%`, and average gateway latency (`ms`).
- Per-provider requests, input/output tokens, Cloudflare neurons used, and daily quota headroom.
- Requests split by model, feature, and subscription tier (`trial`, `plus`, `pro`).
- Estimated monthly AI cost and estimated cost per paying subscriber (marked **Estimated**; `$0.0000` on free-tier providers).
- Sanitized failure inspector & fallback transition stream under **Emergency & Logs**.

---

## 13. Emergency Kill Switch, Disabling Providers & Adding Future Providers

- **Instant Shutdown**: Click **Trigger Emergency Kill Switch** (`POST /api/admin/ai/emergency`) to halt external AI calls across the entire platform immediately, or switch **Active AI Mode** to `Local Intelligence Only`.
- **Disable One Provider**: Click **Disable** on any provider card (`PATCH /api/admin/ai/providers/:id`); traffic seamlessly routes to the next priority provider.
- **Adding a New Provider Later**: Implement the `AiProviderAdapter` interface (`isConfigured`, `generate`, `generateStream`, `checkHealth`) under `server/ai/providers/`, register it in `DEFAULT_ADAPTERS` (`server/ai/gateway.ts`), and seed its row in `ai_providers` + `ai_provider_privacy_policies`. All productivity modules and frontend views remain 100% unchanged.
