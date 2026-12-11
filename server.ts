import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {z} from 'zod';
import {calculateGhsFromUsdCents} from './shared/types.ts';
import {
  buildNodeAiRuntimeEnv,
  createSqliteAiStore,
  executeMultiLlmOperation,
  runLocalRuleBasedAnalysis,
  streamAiGateway,
} from './server/ai.ts';
import {DEFAULT_ADAPTERS} from './server/ai/gateway.ts';
import {getProviderStatusSnapshot} from './server/ai/provider-registry.ts';
import {NormalizedAiError, type AiOperationType, type AiUserContext} from './server/ai/types.ts';
import {
  createPaymentQuotation,
  initializePaystackOrder,
  processPaystackWebhook,
  validateCouponForUser,
  verifyPaystackReference,
} from './server/billing.ts';
import {getDb, trackAnalyticsEvent} from './server/db.ts';
import {
  ensureInitialTrialForUser,
  getActivePlans,
  normalizeEmail,
  resolveUserEntitlement,
  type UserRow,
} from './server/entitlements.ts';
import {getLatestApprovedExchangeRate, refreshUsdToGhsRate} from './server/exchange.ts';
import {
  type AuthedRequest,
  extractSessionToken,
  requireAuth,
  requireProductivityAccess,
} from './server/middleware.ts';
import {adminRouter} from './server/routes/admin.ts';
import {
  createPublicHtmlSsrMiddleware,
  discoveryRouter,
  isValidSpaRoute,
  sendNotFoundResponse,
} from './server/routes/discovery.ts';
import {productivityRouter} from './server/routes/productivity.ts';
import {
  cleanSecretValue,
  clearSessionCookie,
  createSignedOAuthState,
  generateId,
  generateToken,
  hashPassword,
  rateLimit,
  renderOAuthCallbackHtml,
  securityHeadersMiddleware,
  setSessionCookie,
  sha256Hex,
  verifyPassword,
  verifySignedOAuthState,
} from './server/security.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(securityHeadersMiddleware);

  // Raw body webhook handler MUST precede express.json() so HMAC-SHA512 verifies exact bytes
  app.post(
    '/api/webhooks/paystack',
    express.raw({type: 'application/json', limit: '512kb'}),
    (req, res) => {
      try {
        const signature = req.headers['x-paystack-signature'] as string | undefined;
        const result = processPaystackWebhook(req.body as Buffer, signature);
        res.json({ok: true, ...result});
      } catch (err) {
        res.status(400).json({
          error: 'WEBHOOK_REJECTED',
          message: err instanceof Error ? err.message : 'Invalid webhook',
        });
      }
    }
  );

  app.use(express.json({limit: '2mb'}));

  // Initialize database on boot & warm exchange rate cache if empty
  getDb();
  refreshUsdToGhsRate(false).catch(() => {});

  // ---------- PUBLIC DISCOVERY & HEALTH ENDPOINTS ----------
  app.use(discoveryRouter);

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, service: 'nexaday-api', timestamp: new Date().toISOString()});
  });

  app.get('/api/public/pricing', async (_req, res) => {
    const plans = getActivePlans();
    const rate = await getLatestApprovedExchangeRate();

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

    res.json({
      baseCurrency: 'USD',
      settlementCurrency: 'GHS',
      exchangeRate: rate,
      plans: formattedPlans,
      paystackPublicKeyConfigured: Boolean(cleanSecretValue(process.env.PAYSTACK_PUBLIC_KEY)),
      googleOAuthConfigured: Boolean(
        cleanSecretValue(process.env.GOOGLE_CLIENT_ID) &&
          cleanSecretValue(process.env.GOOGLE_CLIENT_SECRET)
      ),
    });
  });

  app.get('/api/public/cms', (_req, res) => {
    const db = getDb();
    const sections = db
      .prepare("SELECT key, title, body_html, updated_at FROM cms_content WHERE status = 'published'")
      .all();
    const posts = db
      .prepare(
        "SELECT id, slug, title, excerpt, body_html, published_at FROM blog_posts WHERE status = 'published' ORDER BY published_at DESC"
      )
      .all();
    const templates = db
      .prepare(
        'SELECT id, title, category, description, usd_cents, included_in_plan FROM templates WHERE is_published = 1'
      )
      .all();
    res.json({sections, posts, templates});
  });

  function resolveAppBaseUrl(req: express.Request): string {
    const protoHeader = req.headers['x-forwarded-proto'];
    const rawProto = (
      (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) ||
      req.protocol ||
      'https'
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    const hostHeader = req.headers['x-forwarded-host'] || req.get('host') || '';
    const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)
      .split(',')[0]
      .trim();

    const isLocalHost =
      !host || /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(host);

    if (!isLocalHost) {
      const hostNameOnly = host.split(':')[0];
      const proto =
        /\.run\.app$|\.workers\.dev$/i.test(hostNameOnly) || rawProto === 'https'
          ? 'https'
          : rawProto || 'https';
      return `${proto}://${host}`.replace(/\/+$/, '');
    }

    const rawEnv = cleanSecretValue(process.env.APP_URL);
    if (rawEnv && /^https?:\/\//i.test(rawEnv)) {
      return rawEnv.replace(/\/+$/, '');
    }

    return `${rawProto === 'https' ? 'https' : 'http'}://${host || 'localhost:3000'}`.replace(
      /\/+$/,
      ''
    );
  }

  function maskClientId(id: string): string {
    const clean = id.trim();
    if (clean.length <= 24) return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
    return `${clean.slice(0, 12)}...${clean.slice(-28)}`;
  }

  // Diagnostic endpoint (never exposes secret values; reports boolean status & exact redirect URI)
  app.get('/api/diagnostics/oauth', (req, res) => {
    const rawClientId = process.env.GOOGLE_CLIENT_ID ?? '';
    const clientId = cleanSecretValue(rawClientId);
    const clientSecret = cleanSecretValue(process.env.GOOGLE_CLIENT_SECRET);
    const rawAppUrl = cleanSecretValue(process.env.APP_URL);
    const appUrlTrimmed = rawAppUrl.replace(/\/+$/, '');

    const protoHeader = req.headers['x-forwarded-proto'];
    const proto = (
      (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) ||
      req.protocol ||
      'https'
    )
      .split(',')[0]
      .trim();
    const hostHeader = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
    const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader).split(',')[0].trim();
    const requestOrigin = `${proto}://${host}`.replace(/\/+$/, '');

    const computedBaseUrl = resolveAppBaseUrl(req);
    const computedRedirectUri = `${computedBaseUrl}/api/auth/google/callback`;
    const formatValid = /^[0-9]+-[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(clientId);

    const checks = [
      {
        id: 'client_id',
        level: !clientId ? 'fail' : !formatValid || rawClientId !== clientId ? 'warn' : 'pass',
        title: 'GOOGLE_CLIENT_ID configuration',
        detail: !clientId
          ? 'GOOGLE_CLIENT_ID is missing in environment secrets.'
          : !formatValid
            ? `GOOGLE_CLIENT_ID is set (${maskClientId(clientId)}), but does not match the standard *.apps.googleusercontent.com Web Client ID format.`
            : rawClientId !== clientId
              ? `GOOGLE_CLIENT_ID is set (${maskClientId(clientId)}) with leading/trailing whitespace (auto-trimmed by server).`
              : `GOOGLE_CLIENT_ID is configured and matches Google Web Client format (${maskClientId(clientId)}).`,
      },
      {
        id: 'client_secret',
        level: clientSecret ? 'pass' : 'fail',
        title: 'GOOGLE_CLIENT_SECRET configuration',
        detail: clientSecret
          ? 'GOOGLE_CLIENT_SECRET is present on the server.'
          : 'GOOGLE_CLIENT_SECRET is missing in environment secrets.',
      },
      {
        id: 'app_url_origin',
        level:
          appUrlTrimmed && appUrlTrimmed !== requestOrigin
            ? 'warn'
            : computedBaseUrl.startsWith('https://')
              ? 'pass'
              : 'warn',
        title: 'Redirect URI origin alignment',
        detail:
          appUrlTrimmed && appUrlTrimmed !== requestOrigin
            ? `APP_URL (${appUrlTrimmed}) differs from current request origin (${requestOrigin}). Google will receive redirect_uri=${computedRedirectUri}.`
            : `Base URL matches current request origin (${computedBaseUrl}).`,
      },
      {
        id: 'redirect_uri',
        level: computedRedirectUri.startsWith('https://') ? 'pass' : 'warn',
        title: 'Computed OAuth callback URL',
        detail: `Exact redirect_uri sent to Google: ${computedRedirectUri}`,
      },
      {
        id: 'session_secret',
        level: (process.env.SESSION_SECRET?.trim().length ?? 0) >= 16 ? 'pass' : 'warn',
        title: 'SESSION_SECRET HMAC signing key',
        detail:
          (process.env.SESSION_SECRET?.trim().length ?? 0) >= 16
            ? 'SESSION_SECRET is configured (16+ characters).'
            : 'SESSION_SECRET is unset or shorter than 16 characters; using fallback key.',
      },
    ];

    res.json({
      runtime: 'node-express-sqlite',
      timestamp: new Date().toISOString(),
      requestOrigin,
      appUrlConfigured: Boolean(appUrlTrimmed),
      appUrlValue: appUrlTrimmed || null,
      computedBaseUrl,
      computedRedirectUri,
      googleClientIdConfigured: Boolean(clientId),
      googleClientIdMasked: clientId ? maskClientId(clientId) : null,
      googleClientIdFormatValid: formatValid,
      googleClientIdHasWhitespace: rawClientId !== clientId,
      googleClientSecretConfigured: Boolean(clientSecret),
      sessionSecretConfigured: (process.env.SESSION_SECRET?.trim().length ?? 0) >= 16,
      geminiApiKeyConfigured: Boolean(cleanSecretValue(process.env.GEMINI_API_KEY)),
      groqApiKeyConfigured: Boolean(cleanSecretValue(process.env.GROQ_API_KEY)),
      openrouterApiKeyConfigured: Boolean(cleanSecretValue(process.env.OPENROUTER_API_KEY)),
      cloudflareAiAvailable: Boolean(
        cleanSecretValue(process.env.CLOUDFLARE_ACCOUNT_ID) &&
          cleanSecretValue(process.env.CLOUDFLARE_API_TOKEN)
      ),
      aiFreeOnly: (process.env.AI_FREE_ONLY ?? 'true') !== 'false',
      paystackConfigured: Boolean(
        process.env.PAYSTACK_SECRET_KEY?.trim() && process.env.PAYSTACK_PUBLIC_KEY?.trim()
      ),
      checks,
    });
  });

  // ---------- AUTHENTICATION & FREE TRIAL ACTIVATION ----------
  // 1. Google OAuth URL (when GOOGLE_CLIENT_ID is configured)
  app.get('/api/auth/google/url', (req, res) => {
    const clientId = cleanSecretValue(process.env.GOOGLE_CLIENT_ID);
    const clientSecret = cleanSecretValue(process.env.GOOGLE_CLIENT_SECRET);
    const appUrl = resolveAppBaseUrl(req);
    const redirectUri = `${appUrl}/api/auth/google/callback`;

    if (!clientId || !clientSecret) {
      return res.json({
        configured: false,
        redirectUri,
        message: 'Google OAuth client credentials are not yet set in environment secrets.',
      });
    }

    const state = createSignedOAuthState();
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
    res.cookie('nexaday_oauth_state', state, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      maxAge: 1_800_000,
    });
    res.json({
      configured: true,
      redirectUri,
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    });
  });

  app.get(['/api/auth/google/callback', '/api/auth/google/callback/'], async (req, res) => {
    const oauthError = String(req.query.error || '');
    if (oauthError) {
      return res.type('html').send(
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

    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    const clientId = cleanSecretValue(process.env.GOOGLE_CLIENT_ID);
    const clientSecret = cleanSecretValue(process.env.GOOGLE_CLIENT_SECRET);
    if (!code || !clientId || !clientSecret) {
      return res.type('html').send(
        renderOAuthCallbackHtml({
          ok: false,
          error: 'oauth_unconfigured',
          message: 'Google OAuth credentials are not configured on the server.',
        })
      );
    }

    const cookieMatch = (req.headers.cookie || '')
      .split(';')
      .map((s) => s.trim().split('='))
      .find(([k]) => k === 'nexaday_oauth_state');
    const cookieState = cookieMatch ? decodeURIComponent(cookieMatch[1] || '') : '';
    const stateValid =
      verifySignedOAuthState(state) || (Boolean(cookieState) && cookieState === state);
    if (!stateValid) {
      return res.type('html').send(
        renderOAuthCallbackHtml({
          ok: false,
          error: 'invalid_state',
          message: 'Your Google sign-in session expired. Please try again.',
        })
      );
    }

    try {
      const appUrl = resolveAppBaseUrl(req);
      const callbackUri = `${appUrl}/api/auth/google/callback`;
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
      };
      if (!tokenJson.access_token) {
        const msg =
          tokenJson.error === 'redirect_uri_mismatch'
            ? `Google redirect URI mismatch for ${callbackUri}. Update Authorized redirect URIs in Google Cloud Console.`
            : tokenJson.error === 'invalid_client'
              ? 'Google OAuth client credentials are invalid.'
              : `Unable to verify Google authorization code (${tokenJson.error || 'unknown'}).`;
        return res.type('html').send(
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
        return res.type('html').send(
          renderOAuthCallbackHtml({
            ok: false,
            error: 'email_not_verified',
            message: 'Your Google account email must be verified to sign in.',
          })
        );
      }

      const {user, token, entitlement} = createOrLoginUserAndTrial({
        email: profile.email,
        googleSub: profile.sub,
        displayName: profile.name || profile.email.split('@')[0],
        avatarUrl: profile.picture || null,
        deviceLabel: req.headers['user-agent']?.slice(0, 60) || 'Google OAuth Web',
      });
      setSessionCookie(res, token, 14 * 24 * 3600);
      const redirectPath = !entitlement.hasProductivityAccess
        ? '/upgrade'
        : user.onboarding_completed !== 1
          ? '/onboarding'
          : '/app';

      return res.type('html').send(
        renderOAuthCallbackHtml({
          ok: true,
          token,
          user: sanitizeUserForClient(user),
          entitlement,
          redirectPath,
        })
      );
    } catch {
      return res.type('html').send(
        renderOAuthCallbackHtml({
          ok: false,
          error: 'oauth_failed',
          message: 'Google sign-in failed. Please try again.',
        })
      );
    }
  });

  // 2. Fresh Account Registration -> 7-day trial starts automatically (requires password, min 8 chars)
  app.post('/api/auth/register-trial', rateLimit(15, 60_000), async (req, res) => {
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

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Please check your registration details.',
      });
    }

    const db = getDb();
    const norm = normalizeEmail(parsed.data.email);
    const existing = db
      .prepare('SELECT id FROM users WHERE normalized_email = ?')
      .get(norm) as {id: string} | undefined;
    if (existing) {
      return res.status(409).json({
        error: 'ACCOUNT_EXISTS',
        message: 'An account with this email already exists. Please sign in instead.',
      });
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const {user, token, entitlement, isNewUser} = createOrLoginUserAndTrial({
      email: parsed.data.email,
      displayName: parsed.data.displayName,
      passwordHash,
      deviceLabel: req.headers['user-agent']?.slice(0, 60) || 'Web Browser',
    });

    setSessionCookie(res, token, 14 * 24 * 3600);
    res.status(201).json({
      token,
      isNewUser,
      user: sanitizeUserForClient(user),
      entitlement,
    });
  });

  // 3. Email + Password Sign-In for existing accounts
  app.post('/api/auth/login', rateLimit(15, 60_000), async (req, res) => {
    const schema = z.object({
      email: z.string().email('Please enter a valid email address.').max(160),
      password: z
        .string()
        .min(8, 'Password must be at least 8 characters.')
        .max(128, 'Password cannot exceed 128 characters.'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'INVALID_INPUT',
        message: parsed.error.issues[0]?.message || 'Please enter your email and password.',
      });
    }

    const db = getDb();
    const norm = normalizeEmail(parsed.data.email);
    const user = db
      .prepare('SELECT * FROM users WHERE normalized_email = ?')
      .get(norm) as UserRow | undefined;

    if (!user) {
      return res.status(401).json({
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (!user.password_hash) {
      return res.status(400).json({
        error: 'OAUTH_ACCOUNT',
        message: 'This account uses Google Sign-In. Please click Continue with Google above.',
      });
    }

    const valid = await verifyPassword(parsed.data.password, user.password_hash);
    if (!valid) {
      return res.status(401).json({
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    const now = new Date().toISOString();
    const token = generateToken(32);
    const expiresAt = new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString();
    const deviceLabel = req.headers['user-agent']?.slice(0, 60) || 'Web Browser';
    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(generateId('ses'), user.id, sha256Hex(token), deviceLabel, expiresAt, now);

    const entitlement = resolveUserEntitlement(user);
    setSessionCookie(res, token, 14 * 24 * 3600);
    res.json({
      token,
      user: sanitizeUserForClient(user),
      entitlement,
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = extractSessionToken(req);
    if (!token) {
      return res.json({authenticated: false, user: null, entitlement: null});
    }
    const db = getDb();
    const session = db
      .prepare(
        'SELECT * FROM sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ? LIMIT 1'
      )
      .get(sha256Hex(token), new Date().toISOString()) as
      | {id: string; user_id: string}
      | undefined;
    if (!session) {
      return res.json({authenticated: false, user: null, entitlement: null});
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id) as
      | UserRow
      | undefined;
    if (!user) {
      return res.json({authenticated: false, user: null, entitlement: null});
    }
    const entitlement = resolveUserEntitlement(user);
    return res.json({
      authenticated: true,
      sessionId: session.id,
      user: sanitizeUserForClient(user),
      entitlement,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractSessionToken(req);
    if (token) {
      const db = getDb();
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(
        new Date().toISOString(),
        sha256Hex(token)
      );
    }
    clearSessionCookie(res);
    res.json({ok: true});
  });

  app.get('/api/auth/sessions', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const sessions = db
      .prepare(
        'SELECT id, device_label, expires_at, revoked_at, created_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20'
      )
      .all(req.user!.id);
    res.json({sessions, currentSessionId: req.sessionId});
  });

  app.post('/api/auth/sessions/:id/revoke', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      req.params.id,
      req.user!.id
    );
    res.json({ok: true});
  });

  // ---------- ACCOUNT, PRIVACY EXPORT & DELETION (Accessible even if trial/sub expired) ----------
  app.patch('/api/account/profile', requireAuth, (req: AuthedRequest, res) => {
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
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

    const d = parsed.data;
    const db = getDb();
    const u = req.user!;
    const currentPrefs = JSON.parse(u.preferences_json || '{}');
    const mergedPrefs = d.preferences ? {...currentPrefs, ...d.preferences} : currentPrefs;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE users SET
        display_name = ?, occupation = ?, objectives = ?,
        working_hours_start = ?, working_hours_end = ?, timezone = ?,
        theme = ?, onboarding_completed = ?, preferences_json = ?, updated_at = ?
      WHERE id = ?
    `).run(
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
    );

    if (d.onboardingCompleted) {
      trackAnalyticsEvent('onboarding_completed', u.id);
    }
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as unknown as UserRow;
    res.json({user: sanitizeUserForClient(updated)});
  });

  app.get('/api/account/export', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const exportBundle = {
      formatVersion: 'nexaday-export-v1',
      exportedAt: new Date().toISOString(),
      account: sanitizeUserForClient(req.user!),
      entitlement: req.entitlement,
      tasks: db.prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      ideas: db.prepare('SELECT * FROM ideas WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      projects: db.prepare('SELECT * FROM projects WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      goals: db.prepare('SELECT * FROM goals WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      habits: db.prepare('SELECT * FROM habits WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      notes: db.prepare('SELECT * FROM notes WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      journal: db.prepare('SELECT * FROM journal_entries WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      calendar: db.prepare('SELECT * FROM calendar_events WHERE user_id = ? AND deleted_at IS NULL').all(uid),
      focusSessions: db.prepare('SELECT * FROM focus_sessions WHERE user_id = ?').all(uid),
    };
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nexaday-data-export-${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify(exportBundle, null, 2));
  });

  app.delete('/api/account', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    // Remove productivity content & sessions while retaining anti-abuse trial identity key hash
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM tasks WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM ideas WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM projects WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM goals WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM habits WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM notes WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM journal_entries WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM calendar_events WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM focus_sessions WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(uid);
    db.prepare(
      "UPDATE users SET display_name = 'Deleted User', occupation = '', objectives = '', is_suspended = 1, updated_at = ? WHERE id = ?"
    ).run(new Date().toISOString(), uid);
    clearSessionCookie(res);
    res.json({ok: true});
  });

  // ---------- BILLING & CHECKOUT (Accessible even when trial/sub expired) ----------
  app.get('/api/billing/status', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const rate = await getLatestApprovedExchangeRate();
    const orders = db
      .prepare('SELECT * FROM payment_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(req.user!.id);
    const plans = getActivePlans().filter((p) => p.code !== 'trial');
    res.json({
      entitlement: req.entitlement,
      exchangeRate: rate,
      plans,
      orders,
      paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY),
    });
  });

  app.post('/api/billing/validate-coupon', requireAuth, rateLimit(30, 60_000), (req: AuthedRequest, res) => {
    const schema = z.object({
      couponCode: z.string().trim().min(1).max(32),
      planCode: z.enum(['plus', 'pro']).optional(),
      billingInterval: z.enum(['monthly', 'annual']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({error: 'INVALID_INPUT', message: 'Please enter a valid coupon code.'});
    }

    try {
      const coupon = validateCouponForUser({
        userId: req.user!.id,
        couponCode: parsed.data.couponCode,
        planCode: parsed.data.planCode,
        billingInterval: parsed.data.billingInterval,
      });
      res.json({valid: true, coupon});
    } catch (err) {
      res.status(400).json({
        error: 'INVALID_COUPON',
        message: err instanceof Error ? err.message : 'Coupon code is invalid or inactive.',
      });
    }
  });

  app.post('/api/billing/quote', requireAuth, rateLimit(30, 60_000), async (req: AuthedRequest, res) => {
    const schema = z.object({
      planCode: z.enum(['plus', 'pro']),
      billingInterval: z.enum(['monthly', 'annual']),
      couponCode: z.string().max(32).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

    try {
      const quote = await createPaymentQuotation({
        userId: req.user!.id,
        ...parsed.data,
      });
      res.json({quotation: quote});
    } catch (err) {
      res.status(400).json({
        error: 'QUOTE_FAILED',
        message: err instanceof Error ? err.message : 'Unable to calculate quotation.',
      });
    }
  });

  app.post('/api/billing/checkout', requireAuth, rateLimit(15, 60_000), async (req: AuthedRequest, res) => {
    const schema = z.object({
      quotationId: z.string().min(5),
      idempotencyKey: z.string().min(8).max(120),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

    const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    try {
      const result = await initializePaystackOrder({
        user: req.user!,
        quotationId: parsed.data.quotationId,
        idempotencyKey: parsed.data.idempotencyKey,
        callbackUrl: `${appUrl}/billing?verify=1`,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Checkout initialization failed.';
      const status = msg.startsWith('PAYSTACK_NOT_CONFIGURED') ? 503 : 400;
      res.status(status).json({error: 'CHECKOUT_UNAVAILABLE', message: msg});
    }
  });

  app.get('/api/billing/verify/:reference', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const result = await verifyPaystackReference(String(req.params.reference), req.user!.id);
      const db = getDb();
      const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as unknown as UserRow;
      res.json({
        ok: true,
        ...result,
        entitlement: resolveUserEntitlement(freshUser),
      });
    } catch (err) {
      res.status(400).json({
        error: 'VERIFICATION_FAILED',
        message: err instanceof Error ? err.message : 'Unable to verify transaction.',
      });
    }
  });

  app.post('/api/billing/cancel', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE subscriptions
      SET cancel_at_period_end = 1, status = 'cancellation_scheduled', updated_at = ?
      WHERE user_id = ? AND status = 'active_subscription' AND end_at > ?
    `).run(now, req.user!.id, now);
    const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user!.id) as unknown as UserRow;
    res.json({ok: true, entitlement: resolveUserEntitlement(freshUser)});
  });

  // ---------- SUPPORT TICKETS (Accessible even when expired) ----------
  app.get('/api/support/tickets', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const tickets = db
      .prepare('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY updated_at DESC')
      .all(req.user!.id) as Array<Record<string, unknown>>;
    const enriched = tickets.map((t) => ({
      ...t,
      messages: db
        .prepare(
          'SELECT id, sender_role, body, created_at FROM support_messages WHERE ticket_id = ? AND is_internal_note = 0 ORDER BY created_at ASC'
        )
        .all(String(t.id)),
    }));
    res.json({tickets: enriched});
  });

  app.post('/api/support/tickets', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      category: z.string().min(2).max(60),
      priority: z.enum(['low', 'normal', 'high']).default('normal'),
      subject: z.string().min(3).max(160),
      body: z.string().min(5).max(4000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
    const db = getDb();
    const ticketId = generateId('tkt');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO support_tickets (id, user_id, category, priority, status, subject, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'open', ?, ?, ?)
    `).run(
      ticketId,
      req.user!.id,
      parsed.data.category,
      parsed.data.priority,
      parsed.data.subject.trim(),
      now,
      now
    );
    db.prepare(`
      INSERT INTO support_messages (id, ticket_id, sender_user_id, sender_role, body, created_at)
      VALUES (?, ?, ?, 'customer', ?, ?)
    `).run(generateId('msg'), ticketId, req.user!.id, parsed.data.body.trim(), now);
    res.status(201).json({id: ticketId});
  });

  // ---------- AI GATEWAY (Strictly gated by subscription/trial access) ----------
  app.get('/api/ai/local-insights', requireAuth, requireProductivityAccess, async (req: AuthedRequest, res) => {
    const insights = await runLocalRuleBasedAnalysis(req.user!.id);
    res.json(insights);
  });

  app.get('/api/ai/status', requireAuth, requireProductivityAccess, async (req: AuthedRequest, res) => {
    const store = createSqliteAiStore();
    const env = buildNodeAiRuntimeEnv();
    const [providers, featureRoutes, creditBalance, aiEnabled, emergencyShutdown, aiMode, aiFreeOnly, trialAllowed] =
      await Promise.all([
        getProviderStatusSnapshot({store, adapters: DEFAULT_ADAPTERS, env}),
        store.listFeatureRoutes(),
        store.getCreditBalance(req.user!.id),
        store.getSystemSetting('ai_enabled', true),
        store.getSystemSetting('ai_emergency_shutdown', false),
        store.getSystemSetting('ai_mode', 'multi_llm_free'),
        store.getSystemSetting('ai_free_only', true),
        store.getSystemSetting('ai_trial_allowed', true),
      ]);

    res.json({
      aiEnabled: Boolean(aiEnabled) && !Boolean(emergencyShutdown),
      emergencyShutdown: Boolean(emergencyShutdown),
      aiMode,
      aiFreeOnly: Boolean(aiFreeOnly),
      trialAllowed: Boolean(trialAllowed),
      creditBalance,
      ageVerifiedForAi: req.user!.age_verified_for_ai === 1,
      aiConsentGranted: req.user!.ai_consent_granted === 1,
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
  });

  app.post('/api/ai/privacy-consent', requireAuth, (req: AuthedRequest, res) => {
    const schema = z.object({
      aiConsentGranted: z.boolean().optional(),
      ageVerifiedForAi: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
    const db = getDb();
    const nextConsent =
      parsed.data.aiConsentGranted !== undefined
        ? parsed.data.aiConsentGranted
          ? 1
          : 0
        : req.user!.ai_consent_granted;
    const nextAge =
      parsed.data.ageVerifiedForAi !== undefined
        ? parsed.data.ageVerifiedForAi
          ? 1
          : 0
        : req.user!.age_verified_for_ai;

    db.prepare(
      'UPDATE users SET ai_consent_granted = ?, age_verified_for_ai = ?, updated_at = ? WHERE id = ?'
    ).run(nextConsent, nextAge, new Date().toISOString(), req.user!.id);

    res.json({
      ok: true,
      aiConsentGranted: nextConsent === 1,
      ageVerifiedForAi: nextAge === 1,
    });
  });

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

  app.post(
    '/api/ai/generate',
    requireAuth,
    requireProductivityAccess,
    rateLimit(25, 60_000),
    async (req: AuthedRequest, res) => {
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
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

      try {
        const result = await executeMultiLlmOperation({
          user: req.user!,
          ...parsed.data,
          operationId: parsed.data.operationId || generateId('aiop'),
        });
        res.json(result);
      } catch (err) {
        const status =
          err instanceof NormalizedAiError && err.category === 'rate_limit'
            ? 429
            : err instanceof NormalizedAiError && err.category === 'unconfigured'
              ? 503
              : 400;
        res.status(status).json({
          error: 'AI_UNAVAILABLE',
          message: err instanceof Error ? err.message : 'Unable to process AI request.',
        });
      }
    }
  );

  app.post(
    '/api/ai/stream',
    requireAuth,
    requireProductivityAccess,
    rateLimit(25, 60_000),
    async (req: AuthedRequest, res) => {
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
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          controller.abort();
        }
      });

      const store = createSqliteAiStore();
      const env = buildNodeAiRuntimeEnv();
      const isAdmin =
        req.user!.role === 'super_admin' ||
        req.user!.role === 'billing_admin' ||
        req.user!.role === 'content_admin' ||
        req.user!.role === 'support_admin';

      const userCtx: AiUserContext = {
        userId: req.user!.id,
        subscriptionTier: req.entitlement?.planCode || 'trial',
        ageVerifiedForAi: req.user!.age_verified_for_ai === 1,
        aiConsentGranted: req.user!.ai_consent_granted === 1,
        timezone: req.user!.timezone,
      };

      try {
        for await (const event of streamAiGateway(
          {store, env},
          {
            user: userCtx,
            isAdmin,
            request: {
              ...parsed.data,
              operationId: parsed.data.operationId || generateId('aistr'),
            },
            signal: controller.signal,
          }
        )) {
          if (controller.signal.aborted) break;
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              code: 'stream_failed',
              message: err instanceof Error ? err.message : 'Streaming failed.',
              restartable: true,
              refunded: true,
            })}\n\n`
          );
        }
      } finally {
        res.end();
      }
    }
  );

  // ---------- AI CONVERSATIONS ----------
  app.get('/api/ai/conversations', requireAuth, requireProductivityAccess, async (req: AuthedRequest, res) => {
    const store = createSqliteAiStore();
    const conversations = await store.listConversations(req.user!.id);
    res.json({conversations});
  });

  app.post('/api/ai/conversations', requireAuth, requireProductivityAccess, async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(1).max(120).default('New AI Session'),
      operationType: aiOpEnum.default('chat'),
      allowWorkspaceContext: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
    const store = createSqliteAiStore();
    const conversation = await store.createConversation({
      id: generateId('aiconv'),
      userId: req.user!.id,
      title: parsed.data.title.trim(),
      operationType: parsed.data.operationType as AiOperationType,
      allowWorkspaceContext: parsed.data.allowWorkspaceContext,
    });
    res.status(201).json({conversation});
  });

  app.patch('/api/ai/conversations/:id', requireAuth, requireProductivityAccess, async (req: AuthedRequest, res) => {
    const schema = z.object({
      title: z.string().min(1).max(120).optional(),
      allowWorkspaceContext: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
    const store = createSqliteAiStore();
    await store.updateConversation(req.user!.id, req.params.id, {
      title: parsed.data.title?.trim(),
      allowWorkspaceContext: parsed.data.allowWorkspaceContext,
    });
    res.json({ok: true});
  });

  app.delete('/api/ai/conversations/:id', requireAuth, requireProductivityAccess, async (req: AuthedRequest, res) => {
    const store = createSqliteAiStore();
    await store.deleteConversation(req.user!.id, req.params.id);
    res.json({ok: true});
  });

  app.get(
    '/api/ai/conversations/:id/messages',
    requireAuth,
    requireProductivityAccess,
    async (req: AuthedRequest, res) => {
      const store = createSqliteAiStore();
      const conv = await store.getConversation(req.user!.id, req.params.id);
      if (!conv) return res.status(404).json({error: 'NOT_FOUND'});
      const messages = await store.listConversationMessages(req.user!.id, conv.id);
      res.json({conversation: conv, messages});
    }
  );

  // ---------- MOUNT PRODUCTIVITY & ADMIN ROUTERS ----------
  app.use('/api/productivity', productivityRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', (req, res) => {
    if (String(req.headers.accept || '').toLowerCase().includes('text/markdown')) {
      return sendNotFoundResponse(req, res);
    }
    res.setHeader('Vary', 'Accept');
    return res.status(404).json({error: 'NOT_FOUND', message: 'API endpoint not found.'});
  });

  // ---------- VITE MIDDLEWARE (DEV) OR STATIC ASSETS (PROD) ----------
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const disableHmr =
      process.env.DISABLE_HMR === 'true' || Boolean(process.env.K_SERVICE);
    let appHost: string | null = null;
    try {
      if (process.env.APP_URL) appHost = new URL(process.env.APP_URL).hostname;
    } catch {
      appHost = null;
    }
    const allowedHosts = [
      'localhost',
      '.localhost',
      '127.0.0.1',
      '.run.app',
      ...(appHost ? [appHost] : []),
    ];
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {server: httpServer},
        hmr: !disableHmr,
        watch: disableHmr ? null : undefined,
        allowedHosts,
      },
      appType: 'spa',
    });
    const loadDevHtml = async (req: express.Request) => {
      const raw = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
      return vite.transformIndexHtml(req.originalUrl || '/', raw);
    };
    app.use(createPublicHtmlSsrMiddleware(loadDevHtml));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const p = req.path;
      if (
        p.startsWith('/api/') ||
        p.startsWith('/@') ||
        p.startsWith('/__') ||
        p.startsWith('/src/') ||
        p.startsWith('/node_modules/') ||
        p.startsWith('/shared/')
      ) {
        return next();
      }
      if (isValidSpaRoute(p)) return next();

      const lastSegment = p.split('/').pop() || '';
      const hasExt = /\.[a-z0-9]+$/i.test(lastSegment);
      if (hasExt) {
        const pubFile = path.resolve(process.cwd(), 'public', p.replace(/^\/+/, ''));
        if (
          fs.existsSync(pubFile) ||
          /^\/(sw\.js|dev-sw\.js|registerSW\.js|manifest\.webmanifest|workbox-[^/]+\.js)$/.test(p)
        ) {
          return next();
        }
      }

      return void sendNotFoundResponse(req, res, loadDevHtml);
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const prodIndexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    app.use(createPublicHtmlSsrMiddleware(async () => prodIndexHtml));
    app.use(express.static(distDir, {index: false}));
    app.get('*', (req, res) => {
      if (isValidSpaRoute(req.path)) {
        res.setHeader('Vary', 'Accept');
        return res.send(prodIndexHtml);
      }
      return void sendNotFoundResponse(req, res, async () => prodIndexHtml);
    });
  }

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`NexaDay server listening on http://0.0.0.0:${port}`);
  });
}

function createOrLoginUserAndTrial(params: {
  email: string;
  googleSub?: string;
  passwordHash?: string;
  displayName: string;
  avatarUrl?: string | null;
  referralCode?: string;
  deviceLabel: string;
}) {
  const db = getDb();
  const norm = normalizeEmail(params.email);
  const now = new Date().toISOString();

  let user = db
    .prepare('SELECT * FROM users WHERE normalized_email = ?')
    .get(norm) as UserRow | undefined;
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    const userId = generateId('usr');
    const ownRefCode = `NX-${userId.slice(-6).toUpperCase()}`;
    let referrerId: string | null = null;
    if (params.referralCode) {
      const refRow = db
        .prepare('SELECT id FROM users WHERE referral_code = ?')
        .get(params.referralCode.trim().toUpperCase()) as {id: string} | undefined;
      if (refRow) referrerId = refRow.id;
    }

    db.prepare(`
      INSERT INTO users (
        id, email, normalized_email, google_sub, password_hash, display_name, avatar_url,
        role, referral_code, referred_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'customer', ?, ?, ?, ?)
    `).run(
      userId,
      params.email.trim(),
      norm,
      params.googleSub ?? null,
      params.passwordHash ?? null,
      params.displayName.trim(),
      params.avatarUrl ?? null,
      ownRefCode,
      referrerId,
      now,
      now
    );

    user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as UserRow;
    trackAnalyticsEvent('user_registered', user.id);
  } else if (params.googleSub && !user.google_sub) {
    db.prepare('UPDATE users SET google_sub = ?, updated_at = ? WHERE id = ?').run(
      params.googleSub,
      now,
      user.id
    );
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
  }

  // Activate 168-hour free trial if identity has never had one
  ensureInitialTrialForUser(user);

  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString();
  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(generateId('ses'), user.id, sha256Hex(token), params.deviceLabel, expiresAt, now);

  const entitlement = resolveUserEntitlement(user);
  return {user, token, entitlement, isNewUser};
}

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

startServer().catch((err) => {
  console.error('Failed to start NexaDay server:', err);
  process.exit(1);
});
