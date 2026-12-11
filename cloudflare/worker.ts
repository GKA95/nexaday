/**
 * NexaDay Cloudflare Workers + D1 Production Entry Point
 * Free, always-on edge deployment with zero cold-sleep.
 *
 * Deploy:
 *   npx wrangler d1 create nexaday-production
 *   # paste database_id into wrangler.toml
 *   npx wrangler d1 migrations apply nexaday-production --remote
 *   npm run build && npx wrangler deploy
 */

import {z} from 'zod';
import {
  buildAgentSkillsIndex,
  buildApiCatalogDocument,
  buildArdCatalogManifest,
  buildMcpServerCard,
  buildNotFoundHtml,
  buildNotFoundMarkdown,
  buildOpenApiDocument,
  getAgentSkillMarkdown,
  getPageMarkdown,
  handleMcpJsonRpc,
  injectHtmlForRoute,
  isValidSpaRoute,
  prefersMarkdown,
  PUBLIC_MARKDOWN_TWINS,
  PUBLIC_PAGE_HTML,
} from '../shared/discovery.ts';
import {calculateGhsFromUsdCents} from '../shared/types.ts';
import {
  buildWorkerAiRuntimeEnv,
  createD1AiStore,
  executeMultiLlmOperation,
  runLocalRuleBasedAnalysis,
  streamAiGateway,
} from './lib/ai.ts';
import {DEFAULT_ADAPTERS} from '../server/ai/gateway.ts';
import {getProviderStatusSnapshot} from '../server/ai/provider-registry.ts';
import {NormalizedAiError, type AiOperationType, type AiUserContext} from '../server/ai/types.ts';
import {
  createPaymentQuotation,
  initializePaystackOrder,
  processPaystackWebhook,
  validateCouponForUser,
  verifyPaystackReference,
} from './lib/billing.ts';
import {ensureD1Seeded, trackAnalyticsEvent} from './lib/db.ts';
import {
  ensureInitialTrialForUser,
  getActivePlans,
  normalizeEmail,
  resolveUserEntitlement,
} from './lib/entitlements.ts';
import {getLatestApprovedExchangeRate, refreshUsdToGhsRate} from './lib/exchange.ts';
import {
  buildCookieHeader,
  checkRateLimit,
  cleanSecretValue,
  createSignedOAuthState,
  extractSessionToken,
  generateId,
  generateToken,
  getCookieValue,
  hashPassword,
  jsonResponse,
  renderOAuthCallbackHtml,
  sha256Hex,
  verifyPassword,
  verifySameOriginMutation,
  verifySignedOAuthState,
  withSecurityHeaders,
} from './lib/security.ts';
import {handleProtectedAdminRoute, handlePublicAdminRoute} from './routes/admin.ts';
import {handleProductivityRoute} from './routes/productivity.ts';
import type {D1Database, Env, RequestContext, UserRow} from './types.ts';

function sanitizeUserForClient(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    avatarUrl: u.avatar_url,
    role: u.role,
    occupation: u.occupation,
    objectives: u.objectives,
    workingHoursStart: u.working_hours_start,
    workingHoursEnd: u.working_hours_end,
    timezone: u.timezone,
    theme: u.theme,
    onboardingCompleted: u.onboarding_completed === 1,
    referralCode: u.referral_code,
    preferences: JSON.parse(u.preferences_json || '{}'),
    createdAt: u.created_at,
  };
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function resolveGoogleOAuthCreds(env: Env): {
  rawClientId: string;
  clientId: string;
  clientSecret: string;
} {
  const envMap = env as unknown as Record<string, unknown>;
  const rawIdCandidate =
    (typeof envMap.GOOGLE_CLIENT_ID === 'string' && envMap.GOOGLE_CLIENT_ID) ||
    (typeof envMap.GOOGLE_OAUTH_CLIENT_ID === 'string' && envMap.GOOGLE_OAUTH_CLIENT_ID) ||
    '';
  const rawSecretCandidate =
    (typeof envMap.GOOGLE_CLIENT_SECRET === 'string' && envMap.GOOGLE_CLIENT_SECRET) ||
    (typeof envMap.GOOGLE_CLIENT_SECRET_ID === 'string' && envMap.GOOGLE_CLIENT_SECRET_ID) ||
    '';

  return {
    rawClientId: rawIdCandidate,
    clientId: cleanSecretValue(rawIdCandidate),
    clientSecret: cleanSecretValue(rawSecretCandidate),
  };
}

async function createOrLoginUserAndTrial(
  db: D1Database,
  env: Env,
  params: {
    email: string;
    googleSub?: string;
    displayName: string;
    avatarUrl?: string | null;
    passwordHash?: string;
    deviceLabel: string;
  }
) {
  const norm = normalizeEmail(params.email);
  const now = new Date().toISOString();

  let user = await db
    .prepare('SELECT * FROM users WHERE normalized_email = ?')
    .bind(norm)
    .first<UserRow>();
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    const userId = generateId('usr');
    const ownRefCode = `NX-${userId.slice(-6).toUpperCase()}`;

    await db
      .prepare(
        `INSERT INTO users (
           id, email, normalized_email, google_sub, password_hash, display_name, avatar_url,
           role, referral_code, referred_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'customer', ?, NULL, ?, ?)`
      )
      .bind(
        userId,
        params.email.trim(),
        norm,
        params.googleSub ?? null,
        params.passwordHash ?? null,
        params.displayName.trim(),
        params.avatarUrl ?? null,
        ownRefCode,
        now,
        now
      )
      .run();

    user = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<UserRow>())!;
    await trackAnalyticsEvent(db, 'user_registered', user.id);
  } else if (params.googleSub && !user.google_sub) {
    await db
      .prepare('UPDATE users SET google_sub = ?, updated_at = ? WHERE id = ?')
      .bind(params.googleSub, now, user.id)
      .run();
    user = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first<UserRow>())!;
  }

  await ensureInitialTrialForUser(db, user);

  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString();
  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(generateId('ses'), user.id, sha256Hex(token), params.deviceLabel, expiresAt, now)
    .run();

  const entitlement = await resolveUserEntitlement(db, user, env);
  return {user, token, entitlement, isNewUser};
}

async function authenticateContext(ctx: RequestContext): Promise<Response | null> {
  if (!verifySameOriginMutation(ctx.request, ctx.url.pathname)) {
    return jsonResponse({error: 'CSRF_REJECTED', message: 'Invalid request origin.'}, 403);
  }

  const token = extractSessionToken(ctx.request);
  if (!token) {
    return jsonResponse({error: 'UNAUTHORIZED', message: 'Authentication required.'}, 401);
  }

  const session = await ctx.env.DB.prepare(
    `SELECT id, user_id FROM sessions
     WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ? LIMIT 1`
  )
    .bind(sha256Hex(token), new Date().toISOString())
    .first<{id: string; user_id: string}>();

  if (!session) {
    return jsonResponse({error: 'SESSION_EXPIRED', message: 'Session expired or revoked.'}, 401);
  }

  const user = await ctx.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(session.user_id)
    .first<UserRow>();

  if (!user) {
    return jsonResponse({error: 'USER_NOT_FOUND', message: 'Account not found.'}, 401);
  }

  ctx.user = user;
  ctx.sessionId = session.id;
  ctx.entitlement = await resolveUserEntitlement(ctx.env.DB, user, ctx.env);
  return null;
}

function requireProductivityResponse(ctx: RequestContext): Response | null {
  if (!ctx.user || !ctx.entitlement) {
    return jsonResponse({error: 'UNAUTHORIZED', message: 'Authentication required.'}, 401);
  }
  if (!ctx.entitlement.hasProductivityAccess) {
    return jsonResponse(
      {
        error: 'SUBSCRIPTION_REQUIRED',
        accessState: ctx.entitlement.accessState,
        message:
          ctx.entitlement.accessState === 'suspended'
            ? 'Your account has been suspended. Please contact support.'
            : 'Your 7-day free trial or subscription has ended. Upgrade to Plus or Pro to restore access.',
      },
      403
    );
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method;

    if (pathname === '/mcp' && method === 'POST') {
      const body = await readJsonBody(request);
      const result = handleMcpJsonRpc(body, url.origin);
      return withSecurityHeaders(
        new Response(JSON.stringify(result.payload), {
          status: result.status,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          },
        }),
        pathname,
        url.origin
      );
    }

    if (method === 'GET' || method === 'HEAD') {
      if (pathname === '/.well-known/ard.json' || pathname === '/.well-known/ai-catalog.json') {
        return withSecurityHeaders(
          new Response(JSON.stringify(buildArdCatalogManifest(url.origin), null, 2), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      if (
        pathname === '/mcp/server-card' ||
        pathname === '/.well-known/mcp/server-card.json' ||
        pathname === '/mcp'
      ) {
        return withSecurityHeaders(
          new Response(JSON.stringify(buildMcpServerCard(url.origin), null, 2), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      if (pathname === '/.well-known/agent-skills/index.json') {
        return withSecurityHeaders(
          new Response(JSON.stringify(buildAgentSkillsIndex(url.origin), null, 2), {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      const skillMatch = pathname.match(/^\/\.well-known\/agent-skills\/([^/]+)\/SKILL\.md$/);
      if (skillMatch) {
        const md = getAgentSkillMarkdown(skillMatch[1], url.origin);
        if (!md) {
          return jsonResponse({error: 'SKILL_NOT_FOUND'}, 404);
        }
        return withSecurityHeaders(
          new Response(md, {
            status: 200,
            headers: {
              'Content-Type': 'text/markdown; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      if (pathname === '/.well-known/api-catalog') {
        return withSecurityHeaders(
          new Response(JSON.stringify(buildApiCatalogDocument(url.origin), null, 2), {
            status: 200,
            headers: {
              'Content-Type':
                'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      if (pathname === '/openapi.json') {
        return withSecurityHeaders(
          new Response(JSON.stringify(buildOpenApiDocument(url.origin), null, 2), {
            status: 200,
            headers: {
              'Content-Type': 'application/openapi+json; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      const directMd = getPageMarkdown(pathname, url.origin);
      if (directMd) {
        return withSecurityHeaders(
          new Response(directMd, {
            status: 200,
            headers: {
              'Content-Type': 'text/markdown; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      const normalizedPage = pathname.toLowerCase().replace(/\/+$/, '') || '/';
      const twinMdPath = PUBLIC_MARKDOWN_TWINS[normalizedPage];
      if (twinMdPath || PUBLIC_PAGE_HTML[normalizedPage]) {
        if (prefersMarkdown(request.headers.get('accept'))) {
          const twinContent = getPageMarkdown(twinMdPath || '/index.md', url.origin);
          if (twinContent) {
            return withSecurityHeaders(
              new Response(twinContent, {
                status: 200,
                headers: {
                  'Content-Type': 'text/markdown; charset=utf-8',
                  Vary: 'Accept',
                  'Access-Control-Allow-Origin': '*',
                },
              }),
              pathname,
              url.origin
            );
          }
        }

        if (PUBLIC_PAGE_HTML[normalizedPage]) {
          const indexUrl = new URL('/index.html', url.origin);
          const assetRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), {method: 'GET'}));
          const baseHtml = await assetRes.text();
          const envRecord = env as unknown as Record<string, string | undefined>;
          const renderedHtml = injectHtmlForRoute(baseHtml, normalizedPage, url.origin, {
            ilpPaymentPointer: envRecord.ILP_PAYMENT_POINTER || envRecord.VITE_ILP_PAYMENT_POINTER,
          });
          return withSecurityHeaders(
            new Response(renderedHtml, {
              status: 200,
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                Vary: 'Accept',
              },
            }),
            pathname,
            url.origin
          );
        }
      }
    }

    if (!pathname.startsWith('/api/')) {
      const wantsMarkdown = prefersMarkdown(request.headers.get('accept'));

      // Known client-side SPA routes (e.g. /app/*, /management, /diagnostics, /onboarding, /upgrade, /billing)
      if (isValidSpaRoute(pathname)) {
        const indexUrl = new URL('/index.html', url.origin);
        const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), {method: 'GET'}));
        return withSecurityHeaders(
          new Response(indexRes.body, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              Vary: 'Accept',
            },
          }),
          pathname,
          url.origin
        );
      }

      // Check real static asset existence for paths with file extensions (assets, icons, sw, manifest, etc.)
      const lastSeg = pathname.split('/').pop() || '';
      if (/\.[a-z0-9]+$/i.test(lastSeg) && !pathname.toLowerCase().endsWith('.md')) {
        const assetRes = await env.ASSETS.fetch(request);
        if (assetRes.status !== 404) {
          return withSecurityHeaders(assetRes, pathname, url.origin);
        }
      }

      if (wantsMarkdown) {
        return withSecurityHeaders(
          new Response(buildNotFoundMarkdown(pathname, url.origin), {
            status: 404,
            headers: {
              'Content-Type': 'text/markdown; charset=utf-8',
              Vary: 'Accept',
              'Access-Control-Allow-Origin': '*',
            },
          }),
          pathname,
          url.origin
        );
      }

      const indexUrl = new URL('/index.html', url.origin);
      const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), {method: 'GET'}));
      const baseHtml = await indexRes.text();
      return withSecurityHeaders(
        new Response(buildNotFoundHtml(baseHtml, pathname, url.origin), {
          status: 404,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            Vary: 'Accept',
          },
        }),
        pathname,
        url.origin
      );
    }

    await ensureD1Seeded(env.DB, env);
    const db = env.DB;
    const ctx: RequestContext = {request, env, url, params: {}};
    const rawEnvAppUrl = cleanSecretValue(env.APP_URL).replace(/\/+$/, '');
    const envPointsToPreviewOrLocal =
      /ais-dev-|ais-pre-|\.run\.app|localhost|127\.0\.0\.1/i.test(rawEnvAppUrl);
    const appBaseUrl = (
      rawEnvAppUrl &&
      /^https?:\/\//i.test(rawEnvAppUrl) &&
      !envPointsToPreviewOrLocal &&
      (!url.hostname.endsWith('.workers.dev') || rawEnvAppUrl === url.origin)
        ? rawEnvAppUrl
        : url.origin
    ).replace(/\/+$/, '');

    try {
      // ---------- PAYSTACK RAW WEBHOOK ----------
      if (pathname === '/api/webhooks/paystack' && method === 'POST') {
        try {
          const rawBuf = new Uint8Array(await request.arrayBuffer());
          const signature = request.headers.get('x-paystack-signature');
          const result = await processPaystackWebhook(db, env, rawBuf, signature);
          return jsonResponse({ok: true, ...result});
        } catch (err) {
          return jsonResponse(
            {
              error: 'WEBHOOK_REJECTED',
              message: err instanceof Error ? err.message : 'Invalid webhook',
            },
            400
          );
        }
      }

      // ---------- PUBLIC ENDPOINTS ----------
      if (pathname === '/api/health' && method === 'GET') {
        return jsonResponse({
          ok: true,
          service: 'nexaday-api',
          runtime: 'cloudflare-workers-d1',
          timestamp: new Date().toISOString(),
        });
      }

      if (pathname === '/api/public/pricing' && method === 'GET') {
        const plans = await getActivePlans(db);
        const rate = await getLatestApprovedExchangeRate(db);

        const formattedPlans = plans.map((plan) => {
          const monthlyGhs =
            rate && rate.isAvailable && plan.usdMonthlyCents > 0
              ? calculateGhsFromUsdCents(plan.usdMonthlyCents, rate.rate)
              : null;
          const annualGhs =
            rate && rate.isAvailable && plan.usdAnnualCents > 0
              ? calculateGhsFromUsdCents(plan.usdAnnualCents, rate.rate)
              : null;

          return {
            ...plan,
            monthlyGhs: monthlyGhs?.payableGhs ?? null,
            annualGhs: annualGhs?.payableGhs ?? null,
          };
        });

        const googleCreds = resolveGoogleOAuthCreds(env);
        return jsonResponse({
          baseCurrency: 'USD',
          settlementCurrency: 'GHS',
          exchangeRate: rate,
          plans: formattedPlans,
          paystackPublicKeyConfigured: Boolean(cleanSecretValue(env.PAYSTACK_PUBLIC_KEY)),
          googleOAuthConfigured: Boolean(googleCreds.clientId && googleCreds.clientSecret),
        });
      }

      if (pathname === '/api/public/cms' && method === 'GET') {
        const [sections, posts, templates] = await Promise.all([
          db
            .prepare("SELECT key, title, body_html, updated_at FROM cms_content WHERE status = 'published'")
            .bind()
            .all(),
          db
            .prepare(
              "SELECT id, slug, title, excerpt, body_html, published_at FROM blog_posts WHERE status = 'published' ORDER BY published_at DESC"
            )
            .bind()
            .all(),
          db
            .prepare('SELECT id, title, category, description, usd_cents, included_in_plan FROM templates WHERE is_published = 1')
            .bind()
            .all(),
        ]);
        return jsonResponse({
          sections: sections.results,
          posts: posts.results,
          templates: templates.results,
        });
      }

      if (pathname === '/api/diagnostics/oauth' && method === 'GET') {
        const {rawClientId, clientId, clientSecret} = resolveGoogleOAuthCreds(env);
        const appUrlTrimmed = rawEnvAppUrl;
        const requestOrigin = url.origin.replace(/\/+$/, '');
        const computedRedirectUri = `${appBaseUrl}/api/auth/google/callback`;
        const formatValid = /^[0-9]+-[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(clientId);
        const maskClientId = (id: string) =>
          id.length <= 24
            ? `${id.slice(0, 4)}...${id.slice(-4)}`
            : `${id.slice(0, 12)}...${id.slice(-28)}`;
        const presentEnvKeys = Object.entries(env as unknown as Record<string, unknown>)
          .filter(([, val]) => typeof val === 'string' && val.trim().length > 0)
          .map(([key]) => key)
          .sort();

        const checks = [
          {
            id: 'client_id',
            level: !clientId ? 'fail' : !formatValid || rawClientId !== clientId ? 'warn' : 'pass',
            title: 'GOOGLE_CLIENT_ID configuration',
            detail: !clientId
              ? 'GOOGLE_CLIENT_ID is missing from Worker runtime env. Add it as a Secret under Worker Settings → Variables and Secrets (not Build variables) and redeploy.'
              : !formatValid
                ? `GOOGLE_CLIENT_ID is set (${maskClientId(clientId)}), but does not match *.apps.googleusercontent.com.`
                : rawClientId !== clientId
                  ? `GOOGLE_CLIENT_ID is set (${maskClientId(clientId)}) with whitespace or quotes (auto-cleaned).`
                  : `GOOGLE_CLIENT_ID is configured and matches Google Web Client format (${maskClientId(clientId)}).`,
          },
          {
            id: 'client_secret',
            level: clientSecret ? 'pass' : 'fail',
            title: 'GOOGLE_CLIENT_SECRET configuration',
            detail: clientSecret
              ? 'GOOGLE_CLIENT_SECRET is present in Worker runtime secrets.'
              : 'GOOGLE_CLIENT_SECRET is missing from Worker runtime env. Add it as a Secret under Worker Settings → Variables and Secrets (not Build variables) and redeploy.',
          },
          {
            id: 'admin_passcode',
            level: cleanSecretValue(env.ADMIN_PASSCODE) ? 'pass' : 'warn',
            title: 'ADMIN_PASSCODE synced admin secret',
            detail: cleanSecretValue(env.ADMIN_PASSCODE)
              ? 'ADMIN_PASSCODE is set and synced to /management login.'
              : 'ADMIN_PASSCODE is not visible in Worker runtime env.',
          },
          {
            id: 'app_url_origin',
            level:
              appUrlTrimmed && appUrlTrimmed !== requestOrigin
                ? 'warn'
                : appBaseUrl.startsWith('https://')
                  ? 'pass'
                  : 'warn',
            title: 'Redirect URI origin alignment',
            detail:
              appUrlTrimmed && appUrlTrimmed !== requestOrigin
                ? `APP_URL (${appUrlTrimmed}) differs from current request origin (${requestOrigin}); OAuth safely uses active origin redirect_uri=${computedRedirectUri}.`
                : `Base URL matches current request origin (${appBaseUrl}).`,
          },
          {
            id: 'redirect_uri',
            level: computedRedirectUri.startsWith('https://') ? 'pass' : 'warn',
            title: 'Computed OAuth callback URL',
            detail: `Exact redirect_uri sent to Google: ${computedRedirectUri}`,
          },
          {
            id: 'session_secret',
            level: (env.SESSION_SECRET?.trim().length ?? 0) >= 16 ? 'pass' : 'warn',
            title: 'SESSION_SECRET HMAC signing key',
            detail:
              (env.SESSION_SECRET?.trim().length ?? 0) >= 16
                ? 'SESSION_SECRET is configured (16+ characters).'
                : 'SESSION_SECRET is unset or shorter than 16 characters; using deterministic isolate fallback.',
          },
        ];

        return jsonResponse({
          runtime: 'cloudflare-workers-d1',
          timestamp: new Date().toISOString(),
          requestOrigin,
          appUrlConfigured: Boolean(appUrlTrimmed),
          appUrlValue: appUrlTrimmed || null,
          computedBaseUrl: appBaseUrl,
          computedRedirectUri,
          googleClientIdConfigured: Boolean(clientId),
          googleClientIdMasked: clientId ? maskClientId(clientId) : null,
          googleClientIdFormatValid: formatValid,
          googleClientIdHasWhitespace: rawClientId !== clientId,
          googleClientSecretConfigured: Boolean(clientSecret),
          adminPasscodeConfigured: Boolean(cleanSecretValue(env.ADMIN_PASSCODE)),
          sessionSecretConfigured: (env.SESSION_SECRET?.trim().length ?? 0) >= 16,
          geminiApiKeyConfigured: Boolean(cleanSecretValue(env.GEMINI_API_KEY)),
          groqApiKeyConfigured: Boolean(cleanSecretValue(env.GROQ_API_KEY)),
          openrouterApiKeyConfigured: Boolean(cleanSecretValue(env.OPENROUTER_API_KEY)),
          cloudflareAiAvailable: Boolean(env.AI && typeof env.AI.run === 'function'),
          aiFreeOnly: (env.AI_FREE_ONLY ?? 'true') !== 'false',
          paystackConfigured: Boolean(
            cleanSecretValue(env.PAYSTACK_SECRET_KEY) && cleanSecretValue(env.PAYSTACK_PUBLIC_KEY)
          ),
          presentEnvKeys,
          checks,
        });
      }

      // ---------- AUTHENTICATION ----------
      if (pathname === '/api/auth/google/url' && method === 'GET') {
        const {clientId, clientSecret} = resolveGoogleOAuthCreds(env);
        const redirectUri = `${appBaseUrl}/api/auth/google/callback`;
        if (!clientId || !clientSecret) {
          return jsonResponse({
            configured: false,
            redirectUri,
            message: 'Google OAuth client credentials are not yet set in Cloudflare runtime Variables and Secrets.',
          });
        }
        const state = createSignedOAuthState(env);
        const nonce = generateToken(16);
        const params = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: 'openid email profile',
          state,
          nonce,
          prompt: 'select_account',
        });
        return jsonResponse(
          {
            configured: true,
            redirectUri,
            url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
          },
          200,
          {'Set-Cookie': buildCookieHeader('nexaday_oauth_state', state, 1800, request)}
        );
      }

      if (
        (pathname === '/api/auth/google/callback' || pathname === '/api/auth/google/callback/') &&
        method === 'GET'
      ) {
        const htmlReply = (html: string, extraHeaders: Record<string, string> = {}) =>
          withSecurityHeaders(
            new Response(html, {
              status: 200,
              headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                ...extraHeaders,
              },
            })
          );

        const oauthError = url.searchParams.get('error') || '';
        if (oauthError) {
          return htmlReply(
            renderOAuthCallbackHtml({
              ok: false,
              error: oauthError,
              message:
                oauthError === 'access_denied'
                  ? 'Google sign-in was cancelled.'
                  : 'Google returned an authentication error.',
            })
          );
        }

        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';
        const {clientId, clientSecret} = resolveGoogleOAuthCreds(env);
        if (!code || !clientId || !clientSecret) {
          return htmlReply(
            renderOAuthCallbackHtml({
              ok: false,
              error: 'oauth_unconfigured',
              message: !code
                ? 'Google authorization code was missing in the callback.'
                : 'Google OAuth credentials are not configured on Cloudflare.',
            })
          );
        }

        const storedState = getCookieValue(request, 'nexaday_oauth_state');
        const stateValid =
          verifySignedOAuthState(state, env) || (Boolean(storedState) && storedState === state);
        if (!stateValid) {
          return htmlReply(
            renderOAuthCallbackHtml({
              ok: false,
              error: 'invalid_state',
              message: 'Your Google sign-in session expired. Please try again.',
            })
          );
        }

        const callbackUri = `${appBaseUrl}/api/auth/google/callback`;
        try {
          const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: {'Content-Type': 'application/x-www-form-urlencoded'},
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: callbackUri,
              grant_type: 'authorization_code',
            }),
          });
          const tokenJson = (await tokenRes.json()) as {
            access_token?: string;
            error?: string;
            error_description?: string;
          };
          if (!tokenJson.access_token) {
            const msg =
              tokenJson.error === 'redirect_uri_mismatch'
                ? `Google redirect URI mismatch for ${callbackUri}. Update Authorized redirect URIs in Google Cloud Console.`
                : tokenJson.error === 'invalid_client'
                  ? 'Google OAuth client ID or secret is invalid in Cloudflare secrets.'
                  : tokenJson.error === 'invalid_grant'
                    ? 'Google authorization code already used or expired. Please click Continue with Google again.'
                    : `Google token exchange failed (${tokenJson.error || 'unknown'}).`;
            return htmlReply(
              renderOAuthCallbackHtml({
                ok: false,
                error: 'oauth_token_failed',
                message: msg,
              })
            );
          }

          const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: {Authorization: `Bearer ${tokenJson.access_token}`},
          });
          const profile = (await userRes.json()) as {
            sub?: string;
            email?: string;
            email_verified?: boolean;
            name?: string;
            picture?: string;
          };
          if (!profile.email || !profile.sub || profile.email_verified === false) {
            return htmlReply(
              renderOAuthCallbackHtml({
                ok: false,
                error: 'email_not_verified',
                message: 'Your Google account email must be verified to sign in.',
              })
            );
          }

          const {user, token, entitlement} = await createOrLoginUserAndTrial(db, env, {
            email: profile.email,
            googleSub: profile.sub,
            displayName: profile.name || profile.email.split('@')[0],
            avatarUrl: profile.picture || null,
            deviceLabel: request.headers.get('user-agent')?.slice(0, 60) || 'Google OAuth Web',
          });

          const redirectPath = !entitlement.hasProductivityAccess
            ? '/upgrade'
            : user.onboarding_completed !== 1
              ? '/onboarding'
              : '/app';

          return htmlReply(
            renderOAuthCallbackHtml({
              ok: true,
              token,
              user: sanitizeUserForClient(user),
              entitlement,
              redirectPath,
            }),
            {'Set-Cookie': buildCookieHeader('nexaday_session', token, 14 * 24 * 3600, request)}
          );
        } catch {
          return htmlReply(
            renderOAuthCallbackHtml({
              ok: false,
              error: 'oauth_failed',
              message: 'Google sign-in could not complete on Cloudflare. Please try again.',
            })
          );
        }
      }

      if (pathname === '/api/auth/register-trial' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 15, 60_000)) {
          return jsonResponse(
            {error: 'RATE_LIMITED', message: 'Too many requests. Please pause briefly and try again.'},
            429
          );
        }
        const schema = z
          .object({
            email: z.string().email('Please provide a valid email address.').max(160),
            displayName: z
              .string()
              .trim()
              .min(2, 'Full name must be at least 2 characters.')
              .max(80),
            password: z
              .string()
              .min(8, 'Password must be at least 8 characters.')
              .max(128, 'Password cannot exceed 128 characters.'),
            confirmPassword: z.string().min(8, 'Please confirm your password.').max(128),
          })
          .refine((data) => data.password === data.confirmPassword, {
            message: 'Passwords do not match.',
            path: ['confirmPassword'],
          });

        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: 'INVALID_INPUT',
              message: parsed.error.issues[0]?.message || 'Please check your registration details.',
            },
            400
          );
        }

        const norm = normalizeEmail(parsed.data.email);
        const existing = await db
          .prepare('SELECT id FROM users WHERE normalized_email = ?')
          .bind(norm)
          .first<{id: string}>();
        if (existing) {
          return jsonResponse(
            {
              error: 'ACCOUNT_EXISTS',
              message: 'An account with this email already exists. Please sign in instead.',
            },
            409
          );
        }

        const passwordHash = await hashPassword(parsed.data.password);
        const {user, token, entitlement, isNewUser} = await createOrLoginUserAndTrial(db, env, {
          email: parsed.data.email,
          displayName: parsed.data.displayName,
          passwordHash,
          deviceLabel: request.headers.get('user-agent')?.slice(0, 60) || 'Web Browser',
        });

        return jsonResponse(
          {
            token,
            isNewUser,
            user: sanitizeUserForClient(user),
            entitlement,
          },
          201,
          {'Set-Cookie': buildCookieHeader('nexaday_session', token, 14 * 24 * 3600, request)}
        );
      }

      if (pathname === '/api/auth/login' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 15, 60_000)) {
          return jsonResponse(
            {error: 'RATE_LIMITED', message: 'Too many requests. Please pause briefly and try again.'},
            429
          );
        }
        const schema = z.object({
          email: z.string().email('Please enter a valid email address.').max(160),
          password: z
            .string()
            .min(8, 'Password must be at least 8 characters.')
            .max(128, 'Password cannot exceed 128 characters.'),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          return jsonResponse(
            {
              error: 'INVALID_INPUT',
              message: parsed.error.issues[0]?.message || 'Please enter your email and password.',
            },
            400
          );
        }

        const norm = normalizeEmail(parsed.data.email);
        const user = await db
          .prepare('SELECT * FROM users WHERE normalized_email = ?')
          .bind(norm)
          .first<UserRow>();

        if (!user) {
          return jsonResponse(
            {error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.'},
            401
          );
        }

        if (!user.password_hash) {
          return jsonResponse(
            {
              error: 'OAUTH_ACCOUNT',
              message: 'This account uses Google Sign-In. Please click Continue with Google above.',
            },
            400
          );
        }

        const valid = await verifyPassword(parsed.data.password, user.password_hash);
        if (!valid) {
          return jsonResponse(
            {error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.'},
            401
          );
        }

        const now = new Date().toISOString();
        const token = generateToken(32);
        const expiresAt = new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString();
        const deviceLabel = request.headers.get('user-agent')?.slice(0, 60) || 'Web Browser';
        await db
          .prepare(
            `INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(generateId('ses'), user.id, sha256Hex(token), deviceLabel, expiresAt, now)
          .run();

        const entitlement = await resolveUserEntitlement(db, user, env);
        return jsonResponse(
          {
            token,
            user: sanitizeUserForClient(user),
            entitlement,
          },
          200,
          {'Set-Cookie': buildCookieHeader('nexaday_session', token, 14 * 24 * 3600, request)}
        );
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        const token = extractSessionToken(request);
        if (!token) {
          return jsonResponse({authenticated: false, user: null, entitlement: null});
        }
        const session = await db
          .prepare(
            'SELECT id, user_id FROM sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ? LIMIT 1'
          )
          .bind(sha256Hex(token), new Date().toISOString())
          .first<{id: string; user_id: string}>();
        if (!session) {
          return jsonResponse({authenticated: false, user: null, entitlement: null});
        }
        const user = await db
          .prepare('SELECT * FROM users WHERE id = ?')
          .bind(session.user_id)
          .first<UserRow>();
        if (!user) {
          return jsonResponse({authenticated: false, user: null, entitlement: null});
        }
        const entitlement = await resolveUserEntitlement(db, user, env);
        return jsonResponse({
          authenticated: true,
          sessionId: session.id,
          user: sanitizeUserForClient(user),
          entitlement,
        });
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        const token = extractSessionToken(request);
        if (token) {
          await db
            .prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?')
            .bind(new Date().toISOString(), sha256Hex(token))
            .run();
        }
        return jsonResponse(
          {ok: true},
          200,
          {'Set-Cookie': buildCookieHeader('nexaday_session', '', 0, request)}
        );
      }

      // ---------- PUBLIC ADMIN ROUTES (bootstrap & login) ----------
      if (pathname.startsWith('/api/admin/')) {
        if (!verifySameOriginMutation(request, pathname)) {
          return jsonResponse({error: 'CSRF_REJECTED', message: 'Invalid request origin.'}, 403);
        }
        const publicAdminRes = await handlePublicAdminRoute(ctx);
        if (publicAdminRes) return publicAdminRes;
      }

      // ---------- AUTHENTICATED ROUTES BELOW ----------
      const authError = await authenticateContext(ctx);
      if (authError) return authError;

      // Protected Admin Routes
      if (pathname.startsWith('/api/admin/')) {
        const adminRes = await handleProtectedAdminRoute(ctx);
        if (adminRes) return adminRes;
        return jsonResponse({error: 'NOT_FOUND'}, 404);
      }

      // Sessions management
      if (pathname === '/api/auth/sessions' && method === 'GET') {
        const sessions = await db
          .prepare(
            'SELECT id, device_label, expires_at, revoked_at, created_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
          )
          .bind(ctx.user!.id)
          .all();
        return jsonResponse({sessions: sessions.results, currentSessionId: ctx.sessionId});
      }

      const revokeMatch = pathname.match(/^\/api\/auth\/sessions\/([^/]+)\/revoke$/);
      if (revokeMatch && method === 'POST') {
        const sid = decodeURIComponent(revokeMatch[1]);
        await db
          .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?')
          .bind(new Date().toISOString(), sid, ctx.user!.id)
          .run();
        return jsonResponse({ok: true});
      }

      // Account profile, export, deletion (accessible even when expired)
      if (pathname === '/api/account/profile' && method === 'PATCH') {
        const schema = z.object({
          displayName: z.string().min(1).max(80).optional(),
          occupation: z.string().max(120).optional(),
          objectives: z.string().max(500).optional(),
          workingHoursStart: z.string().max(10).optional(),
          workingHoursEnd: z.string().max(10).optional(),
          timezone: z.string().max(80).optional(),
          theme: z.enum(['light', 'dark', 'system']).optional(),
          onboardingCompleted: z.boolean().optional(),
          preferences: z.record(z.string(), z.unknown()).optional(),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

        const d = parsed.data;
        const u = ctx.user!;
        const currentPrefs = JSON.parse(u.preferences_json || '{}');
        const mergedPrefs = d.preferences ? {...currentPrefs, ...d.preferences} : currentPrefs;
        const now = new Date().toISOString();

        await db
          .prepare(
            `UPDATE users SET
               display_name = ?, occupation = ?, objectives = ?,
               working_hours_start = ?, working_hours_end = ?, timezone = ?,
               theme = ?, onboarding_completed = ?, preferences_json = ?, updated_at = ?
             WHERE id = ?`
          )
          .bind(
            d.displayName ?? u.display_name,
            d.occupation ?? u.occupation,
            d.objectives ?? u.objectives,
            d.workingHoursStart ?? u.working_hours_start,
            d.workingHoursEnd ?? u.working_hours_end,
            d.timezone ?? u.timezone,
            d.theme ?? u.theme,
            d.onboardingCompleted !== undefined
              ? d.onboardingCompleted
                ? 1
                : 0
              : u.onboarding_completed,
            JSON.stringify(mergedPrefs),
            now,
            u.id
          )
          .run();

        if (d.onboardingCompleted) {
          await trackAnalyticsEvent(db, 'onboarding_completed', u.id);
        }
        const updated = (await db
          .prepare('SELECT * FROM users WHERE id = ?')
          .bind(u.id)
          .first<UserRow>())!;
        return jsonResponse({user: sanitizeUserForClient(updated)});
      }

      if (pathname === '/api/account/export' && method === 'GET') {
        const uid = ctx.user!.id;
        const [tasks, ideas, projects, goals, habits, notes, journal, calendar, focusSessions] =
          await Promise.all([
            db.prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM ideas WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM projects WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM goals WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM habits WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM notes WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM journal_entries WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM calendar_events WHERE user_id = ? AND deleted_at IS NULL').bind(uid).all(),
            db.prepare('SELECT * FROM focus_sessions WHERE user_id = ?').bind(uid).all(),
          ]);

        const exportBundle = {
          formatVersion: 'nexaday-export-v1',
          exportedAt: new Date().toISOString(),
          account: sanitizeUserForClient(ctx.user!),
          entitlement: ctx.entitlement,
          tasks: tasks.results,
          ideas: ideas.results,
          projects: projects.results,
          goals: goals.results,
          habits: habits.results,
          notes: notes.results,
          journal: journal.results,
          calendar: calendar.results,
          focusSessions: focusSessions.results,
        };

        return new Response(JSON.stringify(exportBundle, null, 2), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="nexaday-data-export-${new Date().toISOString().slice(0, 10)}.json"`,
          },
        });
      }

      if (pathname === '/api/account' && method === 'DELETE') {
        const uid = ctx.user!.id;
        await db.batch([
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM tasks WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM ideas WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM projects WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM goals WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM habits WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM notes WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM journal_entries WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM calendar_events WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM focus_sessions WHERE user_id = ?').bind(uid),
          db.prepare('DELETE FROM notifications WHERE user_id = ?').bind(uid),
          db
            .prepare(
              "UPDATE users SET display_name = 'Deleted User', occupation = '', objectives = '', is_suspended = 1, updated_at = ? WHERE id = ?"
            )
            .bind(new Date().toISOString(), uid),
        ]);
        return jsonResponse(
          {ok: true},
          200,
          {'Set-Cookie': buildCookieHeader('nexaday_session', '', 0, request)}
        );
      }

      // ---------- BILLING & CHECKOUT (accessible even when expired) ----------
      if (pathname === '/api/billing/status' && method === 'GET') {
        const [rate, ordersRes, allPlans] = await Promise.all([
          getLatestApprovedExchangeRate(db),
          db
            .prepare('SELECT * FROM payment_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
            .bind(ctx.user!.id)
            .all(),
          getActivePlans(db),
        ]);
        const plans = allPlans.filter((p) => p.code !== 'trial');
        return jsonResponse({
          entitlement: ctx.entitlement,
          exchangeRate: rate,
          plans,
          orders: ordersRes.results,
          paystackConfigured: Boolean(env.PAYSTACK_SECRET_KEY),
        });
      }

      if (pathname === '/api/billing/validate-coupon' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 30, 60_000)) {
          return jsonResponse({error: 'RATE_LIMITED', message: 'Too many requests.'}, 429);
        }
        const schema = z.object({
          couponCode: z.string().trim().min(1).max(32),
          planCode: z.enum(['plus', 'pro']).optional(),
          billingInterval: z.enum(['monthly', 'annual']).optional(),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) {
          return jsonResponse(
            {error: 'INVALID_INPUT', message: 'Please enter a valid coupon code.'},
            400
          );
        }
        try {
          const coupon = await validateCouponForUser(db, {
            userId: ctx.user!.id,
            couponCode: parsed.data.couponCode,
            planCode: parsed.data.planCode,
            billingInterval: parsed.data.billingInterval,
          });
          return jsonResponse({valid: true, coupon});
        } catch (err) {
          return jsonResponse(
            {
              error: 'INVALID_COUPON',
              message: err instanceof Error ? err.message : 'Coupon code is invalid or inactive.',
            },
            400
          );
        }
      }

      if (pathname === '/api/billing/quote' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 30, 60_000)) {
          return jsonResponse({error: 'RATE_LIMITED', message: 'Too many requests.'}, 429);
        }
        const schema = z.object({
          planCode: z.enum(['plus', 'pro']),
          billingInterval: z.enum(['monthly', 'annual']),
          couponCode: z.string().max(32).optional(),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

        try {
          const quote = await createPaymentQuotation(db, {
            userId: ctx.user!.id,
            ...parsed.data,
          });
          return jsonResponse({quotation: quote});
        } catch (err) {
          return jsonResponse(
            {
              error: 'QUOTE_FAILED',
              message: err instanceof Error ? err.message : 'Unable to calculate quotation.',
            },
            400
          );
        }
      }

      if (pathname === '/api/billing/checkout' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 15, 60_000)) {
          return jsonResponse({error: 'RATE_LIMITED', message: 'Too many requests.'}, 429);
        }
        const schema = z.object({
          quotationId: z.string().min(5),
          idempotencyKey: z.string().min(8).max(120),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

        try {
          const result = await initializePaystackOrder(db, env, {
            user: ctx.user!,
            quotationId: parsed.data.quotationId,
            idempotencyKey: parsed.data.idempotencyKey,
            callbackUrl: `${appBaseUrl}/billing?verify=1`,
          });
          return jsonResponse(result);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Checkout initialization failed.';
          const status = msg.startsWith('PAYSTACK_NOT_CONFIGURED') ? 503 : 400;
          return jsonResponse({error: 'CHECKOUT_UNAVAILABLE', message: msg}, status);
        }
      }

      const verifyMatch = pathname.match(/^\/api\/billing\/verify\/([^/]+)$/);
      if (verifyMatch && method === 'GET') {
        const reference = decodeURIComponent(verifyMatch[1]);
        try {
          const result = await verifyPaystackReference(db, env, reference, ctx.user!.id);
          const freshUser = (await db
            .prepare('SELECT * FROM users WHERE id = ?')
            .bind(ctx.user!.id)
            .first<UserRow>())!;
          return jsonResponse({
            ok: true,
            ...result,
            entitlement: await resolveUserEntitlement(db, freshUser, env),
          });
        } catch (err) {
          return jsonResponse(
            {
              error: 'VERIFICATION_FAILED',
              message: err instanceof Error ? err.message : 'Unable to verify transaction.',
            },
            400
          );
        }
      }

      if (pathname === '/api/billing/cancel' && method === 'POST') {
        const now = new Date().toISOString();
        await db
          .prepare(
            `UPDATE subscriptions
             SET cancel_at_period_end = 1, status = 'cancellation_scheduled', updated_at = ?
             WHERE user_id = ? AND status = 'active_subscription' AND end_at > ?`
          )
          .bind(now, ctx.user!.id, now)
          .run();
        const freshUser = (await db
          .prepare('SELECT * FROM users WHERE id = ?')
          .bind(ctx.user!.id)
          .first<UserRow>())!;
        return jsonResponse({ok: true, entitlement: await resolveUserEntitlement(db, freshUser, env)});
      }

      // ---------- SUPPORT TICKETS (accessible even when expired) ----------
      if (pathname === '/api/support/tickets' && method === 'GET') {
        const ticketsRes = await db
          .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC')
          .bind(ctx.user!.id)
          .all();
        const enriched = await Promise.all(
          ticketsRes.results.map(async (t) => {
            const msgs = await db
              .prepare(
                'SELECT id, sender_role, body, created_at FROM support_messages WHERE ticket_id = ? AND is_internal_note = 0 ORDER BY created_at ASC'
              )
              .bind(String(t.id))
              .all();
            return {...t, messages: msgs.results};
          })
        );
        return jsonResponse({tickets: enriched});
      }

      if (pathname === '/api/support/tickets' && method === 'POST') {
        const schema = z.object({
          category: z.string().min(2).max(60),
          priority: z.enum(['low', 'normal', 'high']).default('normal'),
          subject: z.string().min(3).max(160),
          body: z.string().min(5).max(4000),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
        const ticketId = generateId('tkt');
        const now = new Date().toISOString();
        await db.batch([
          db
            .prepare(
              `INSERT INTO support_tickets (id, user_id, category, priority, status, subject, created_at, updated_at)
               VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`
            )
            .bind(
              ticketId,
              ctx.user!.id,
              parsed.data.category,
              parsed.data.priority,
              parsed.data.subject.trim(),
              now,
              now
            ),
          db
            .prepare(
              `INSERT INTO support_messages (id, ticket_id, sender_user_id, sender_role, body, created_at)
               VALUES (?, ?, ?, 'customer', ?, ?)`
            )
            .bind(generateId('msg'), ticketId, ctx.user!.id, parsed.data.body.trim(), now),
        ]);
        return jsonResponse({id: ticketId}, 201);
      }

      // ---------- PRODUCTIVITY-GATED ROUTES BELOW ----------
      const lockError = requireProductivityResponse(ctx);
      if (lockError) return lockError;

      if (pathname === '/api/ai/local-insights' && method === 'GET') {
        const insights = await runLocalRuleBasedAnalysis(db, ctx.user!.id);
        return jsonResponse(insights);
      }

      if (pathname === '/api/ai/status' && method === 'GET') {
        const store = createD1AiStore(db);
        const runtimeEnv = buildWorkerAiRuntimeEnv(env);
        const [
          providers,
          featureRoutes,
          creditBalance,
          aiEnabled,
          emergencyShutdown,
          aiMode,
          aiFreeOnly,
          trialAllowed,
        ] = await Promise.all([
          getProviderStatusSnapshot({store, adapters: DEFAULT_ADAPTERS, env: runtimeEnv}),
          store.listFeatureRoutes(),
          store.getCreditBalance(ctx.user!.id),
          store.getSystemSetting('ai_enabled', true),
          store.getSystemSetting('ai_emergency_shutdown', false),
          store.getSystemSetting('ai_mode', 'multi_llm_free'),
          store.getSystemSetting('ai_free_only', true),
          store.getSystemSetting('ai_trial_allowed', true),
        ]);

        const asBool = (val: unknown, fallback: boolean): boolean => {
          if (typeof val === 'boolean') return val;
          if (typeof val === 'number') return val !== 0;
          if (typeof val === 'string') {
            const lower = val.trim().toLowerCase();
            if (['false', '0', 'off', 'no', 'disabled'].includes(lower)) return false;
            if (['true', '1', 'on', 'yes', 'enabled'].includes(lower)) return true;
          }
          return fallback;
        };
        const aiEnabledBool = asBool(aiEnabled, true);
        const emergencyBool = asBool(emergencyShutdown, false);

        return jsonResponse({
          aiEnabled: aiEnabledBool && !emergencyBool,
          emergencyShutdown: emergencyBool,
          aiMode,
          aiFreeOnly: asBool(aiFreeOnly, true),
          trialAllowed: asBool(trialAllowed, true),
          creditBalance,
          ageVerifiedForAi: ctx.user!.age_verified_for_ai === 1,
          aiConsentGranted: ctx.user!.ai_consent_granted === 1,
          featureRoutes,
          providers: providers.map((p) => ({
            id: p.id,
            displayName: p.displayName,
            isEnabled: p.isEnabled,
            isConfigured: p.isConfigured,
            effectiveStatus: p.effectiveStatus,
            routingPriority: p.routingPriority,
            privacyApprovedForPersonal: Boolean(
              p.privacyPolicy?.isReviewedApproved &&
                p.privacyPolicy.approvedClassifications.includes('personal_productivity')
            ),
          })),
        });
      }

      if (pathname === '/api/ai/privacy-consent' && method === 'POST') {
        const schema = z.object({
          aiConsentGranted: z.boolean().optional(),
          ageVerifiedForAi: z.boolean().optional(),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
        const nextConsent =
          parsed.data.aiConsentGranted !== undefined
            ? parsed.data.aiConsentGranted
              ? 1
              : 0
            : ctx.user!.ai_consent_granted;
        const nextAge =
          parsed.data.ageVerifiedForAi !== undefined
            ? parsed.data.ageVerifiedForAi
              ? 1
              : 0
            : ctx.user!.age_verified_for_ai;

        await db
          .prepare(
            'UPDATE users SET ai_consent_granted = ?, age_verified_for_ai = ?, updated_at = ? WHERE id = ?'
          )
          .bind(nextConsent, nextAge, new Date().toISOString(), ctx.user!.id)
          .run();

        return jsonResponse({
          ok: true,
          aiConsentGranted: nextConsent === 1,
          ageVerifiedForAi: nextAge === 1,
        });
      }

      const aiOpEnum = z.enum([
        'chat',
        'task_breakdown',
        'daily_schedule',
        'idea_development',
        'weekly_review',
        'project_roadmap',
        'research_assistance',
        'business_analysis',
        'goal_development',
        'habit_recommendations',
        'productivity_summary',
      ]);

      const aiPrivacyEnum = z.enum([
        'generic_public',
        'non_confidential',
        'personal_productivity',
        'confidential_business',
        'private_academic',
        'sensitive_personal',
      ]);

      if (pathname === '/api/ai/generate' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 25, 60_000)) {
          return jsonResponse({error: 'RATE_LIMITED', message: 'Too many AI requests.'}, 429);
        }
        const schema = z.object({
          operationType: aiOpEnum,
          genericTopic: z.string().min(2).max(4000),
          operationId: z.string().min(6).max(80).optional(),
          messages: z
            .array(
              z.object({
                role: z.enum(['user', 'assistant', 'system']),
                content: z.string().min(1).max(4000),
              })
            )
            .max(30)
            .optional(),
          conversationId: z.string().max(80).optional(),
          privacyClassification: aiPrivacyEnum.optional(),
          allowWorkspaceContext: z.boolean().optional(),
          preferredProvider: z.enum(['groq', 'gemini', 'cloudflare', 'openrouter', 'local']).optional(),
          maxOutputTokens: z.number().int().min(64).max(4096).optional(),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

        try {
          const result = await executeMultiLlmOperation(db, env, {
            user: ctx.user!,
            ...parsed.data,
            operationId: parsed.data.operationId || generateId('aiop'),
          });
          return jsonResponse(result);
        } catch (err) {
          const status =
            err instanceof NormalizedAiError && err.category === 'rate_limit'
              ? 429
              : err instanceof NormalizedAiError && err.category === 'unconfigured'
                ? 503
                : 400;
          return jsonResponse(
            {
              error: 'AI_UNAVAILABLE',
              message: err instanceof Error ? err.message : 'Unable to process AI request.',
            },
            status
          );
        }
      }

      if (pathname === '/api/ai/stream' && method === 'POST') {
        if (!checkRateLimit(request, pathname, 25, 60_000)) {
          return jsonResponse({error: 'RATE_LIMITED', message: 'Too many AI requests.'}, 429);
        }
        const schema = z.object({
          operationType: aiOpEnum.default('chat'),
          genericTopic: z.string().min(1).max(4000),
          operationId: z.string().min(6).max(80).optional(),
          messages: z
            .array(
              z.object({
                role: z.enum(['user', 'assistant', 'system']),
                content: z.string().min(1).max(4000),
              })
            )
            .max(30)
            .optional(),
          conversationId: z.string().max(80).optional(),
          privacyClassification: aiPrivacyEnum.optional(),
          allowWorkspaceContext: z.boolean().optional(),
          preferredProvider: z.enum(['groq', 'gemini', 'cloudflare', 'openrouter', 'local']).optional(),
          maxOutputTokens: z.number().int().min(64).max(4096).optional(),
        });
        const body = await readJsonBody(request);
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

        const store = createD1AiStore(db);
        const runtimeEnv = buildWorkerAiRuntimeEnv(env);
        const isAdmin =
          ctx.user!.role === 'super_admin' ||
          ctx.user!.role === 'billing_admin' ||
          ctx.user!.role === 'content_admin' ||
          ctx.user!.role === 'support_admin';

        const userCtx: AiUserContext = {
          userId: ctx.user!.id,
          subscriptionTier: ctx.entitlement?.planCode || 'trial',
          ageVerifiedForAi: ctx.user!.age_verified_for_ai === 1,
          aiConsentGranted: ctx.user!.ai_consent_granted === 1,
          timezone: ctx.user!.timezone,
        };

        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            try {
              for await (const event of streamAiGateway(
                {store, env: runtimeEnv},
                {
                  user: userCtx,
                  isAdmin,
                  request: {
                    ...parsed.data,
                    operationId: parsed.data.operationId || generateId('aistr'),
                  },
                  signal: request.signal,
                }
              )) {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
              }
            } catch (err) {
              controller.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({
                    type: 'error',
                    code: 'stream_failed',
                    message: err instanceof Error ? err.message : 'Streaming failed.',
                    restartable: true,
                    refunded: true,
                  })}\n\n`
                )
              );
            } finally {
              controller.close();
            }
          },
        });

        return withSecurityHeaders(
          new Response(stream, {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
            },
          })
        );
      }

      if (pathname === '/api/ai/conversations' && method === 'GET') {
        const store = createD1AiStore(db);
        const conversations = await store.listConversations(ctx.user!.id);
        return jsonResponse({conversations});
      }

      if (pathname === '/api/ai/conversations' && method === 'POST') {
        const schema = z.object({
          title: z.string().min(1).max(120).default('New AI Session'),
          operationType: aiOpEnum.default('chat'),
          allowWorkspaceContext: z.boolean().default(false),
        });
        const body = (await readJsonBody(request)) || {};
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
        const store = createD1AiStore(db);
        const conversation = await store.createConversation({
          id: generateId('aiconv'),
          userId: ctx.user!.id,
          title: parsed.data.title.trim(),
          operationType: parsed.data.operationType as AiOperationType,
          allowWorkspaceContext: parsed.data.allowWorkspaceContext,
        });
        return jsonResponse({conversation}, 201);
      }

      const convMatch = pathname.match(/^\/api\/ai\/conversations\/([^/]+)$/);
      if (convMatch && method === 'PATCH') {
        const convId = decodeURIComponent(convMatch[1]);
        const schema = z.object({
          title: z.string().min(1).max(120).optional(),
          allowWorkspaceContext: z.boolean().optional(),
        });
        const body = (await readJsonBody(request)) || {};
        const parsed = schema.safeParse(body);
        if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
        const store = createD1AiStore(db);
        await store.updateConversation(ctx.user!.id, convId, {
          title: parsed.data.title?.trim(),
          allowWorkspaceContext: parsed.data.allowWorkspaceContext,
        });
        return jsonResponse({ok: true});
      }

      if (convMatch && method === 'DELETE') {
        const convId = decodeURIComponent(convMatch[1]);
        const store = createD1AiStore(db);
        await store.deleteConversation(ctx.user!.id, convId);
        return jsonResponse({ok: true});
      }

      const convMsgMatch = pathname.match(/^\/api\/ai\/conversations\/([^/]+)\/messages$/);
      if (convMsgMatch && method === 'GET') {
        const convId = decodeURIComponent(convMsgMatch[1]);
        const store = createD1AiStore(db);
        const conv = await store.getConversation(ctx.user!.id, convId);
        if (!conv) return jsonResponse({error: 'NOT_FOUND'}, 404);
        const messages = await store.listConversationMessages(ctx.user!.id, conv.id);
        return jsonResponse({conversation: conv, messages});
      }

      if (pathname.startsWith('/api/productivity/')) {
        const prodRes = await handleProductivityRoute(ctx);
        if (prodRes) return prodRes;
      }

      return jsonResponse({error: 'NOT_FOUND'}, 404);
    } catch (err) {
      return jsonResponse(
        {
          error: 'INTERNAL_ERROR',
          message: err instanceof Error ? err.message : 'Unexpected server error.',
        },
        500
      );
    }
  },

  async scheduled(_controller: unknown, env: Env): Promise<void> {
    await ensureD1Seeded(env.DB, env);
    await refreshUsdToGhsRate(env.DB, true);
  },
};
