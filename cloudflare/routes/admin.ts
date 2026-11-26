import {z} from 'zod';
import type {RequestContext, UserRow} from '../types.ts';
import {refundPaidOrderAdmin} from '../lib/billing.ts';
import {getSystemSetting, setSystemSetting, writeAuditLog} from '../lib/db.ts';
import {getActivePlans, normalizeEmail} from '../lib/entitlements.ts';
import {
  getLatestApprovedExchangeRate,
  refreshUsdToGhsRate,
  setEmergencyExchangeRateOverride,
} from '../lib/exchange.ts';
import {
  buildCookieHeader,
  generateId,
  generateToken,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  jsonResponse,
  sanitizeRichHtml,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
} from '../lib/security.ts';

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function handlePublicAdminRoute(ctx: RequestContext): Promise<Response | null> {
  const {request, env, url} = ctx;
  const db = env.DB;
  const method = request.method;
  const subPath = url.pathname.replace(/^\/api\/admin/, '');

  if (subPath === '/bootstrap-status' && method === 'GET') {
    const countRow = await db
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'")
      .bind()
      .first<{cnt: number}>();
    const hasEnvPasscode = Boolean(env.ADMIN_PASSCODE && env.ADMIN_PASSCODE.trim().length > 0);
    return jsonResponse({
      hasSuperAdmin: (countRow?.cnt ?? 0) > 0,
      hasEnvPasscode,
    });
  }

  if (subPath === '/bootstrap' && method === 'POST') {
    const schema = z.object({
      email: z.string().email(),
      displayName: z.string().min(2).max(80),
      password: z.string().min(10).max(128),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: 'INVALID_INPUT',
          message: 'Valid email, display name, and password (10+ characters) required.',
        },
        400
      );
    }

    const existingCount = await db
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'")
      .bind()
      .first<{cnt: number}>();
    if ((existingCount?.cnt ?? 0) > 0) {
      return jsonResponse(
        {
          error: 'ALREADY_CLAIMED',
          message: 'Super administrator has already been provisioned.',
        },
        409
      );
    }

    const now = new Date().toISOString();
    const normEmail = normalizeEmail(parsed.data.email);
    const passwordHash = await hashPassword(parsed.data.password);
    const totpSecret = generateTotpSecret();
    const userId = generateId('adm');

    await db.batch([
      db
        .prepare(
          `INSERT INTO users (
             id, email, normalized_email, display_name, role, onboarding_completed, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'super_admin', 1, ?, ?)`
        )
        .bind(userId, parsed.data.email.trim(), normEmail, parsed.data.displayName.trim(), now, now),
      db
        .prepare(
          `INSERT INTO admin_credentials (id, user_id, password_hash, totp_secret, totp_enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`
        )
        .bind(generateId('acrd'), userId, passwordHash, totpSecret, now, now),
    ]);

    await writeAuditLog(db, userId, 'SUPER_ADMIN_BOOTSTRAPPED', 'users', userId, 'Initial setup');

    return jsonResponse(
      {
        ok: true,
        totpSecret,
        otpauthUri: `otpauth://totp/NexaDay:${encodeURIComponent(parsed.data.email)}?secret=${totpSecret}&issuer=NexaDay`,
        currentVerificationCodeHint: generateTotpCode(totpSecret),
      },
      201
    );
  }

  if (subPath === '/login' && method === 'POST') {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
      totpCode: z.string().optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const norm = normalizeEmail(parsed.data.email);
    const user = await db
      .prepare("SELECT * FROM users WHERE normalized_email = ? AND role != 'customer'")
      .bind(norm)
      .first<UserRow>();

    const envPasscode = env.ADMIN_PASSCODE?.trim();
    if (!user && envPasscode && parsed.data.password === envPasscode) {
      const firstAdmin = await db
        .prepare("SELECT * FROM users WHERE role = 'super_admin' LIMIT 1")
        .bind()
        .first<UserRow>();
      if (firstAdmin) {
        const token = generateToken(32);
        const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
        await db
          .prepare(
            'INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .bind(
            generateId('ses'),
            firstAdmin.id,
            sha256Hex(token),
            'Admin Console',
            expiresAt,
            new Date().toISOString()
          )
          .run();
        return jsonResponse(
          {
            ok: true,
            token,
            user: {
              id: firstAdmin.id,
              email: firstAdmin.email,
              role: firstAdmin.role,
              displayName: firstAdmin.display_name,
            },
          },
          200,
          {'Set-Cookie': buildCookieHeader('nexaday_session', token, 8 * 3600, request)}
        );
      }
    }

    if (!user) {
      return jsonResponse(
        {error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials.'},
        401
      );
    }

    const cred = await db
      .prepare('SELECT * FROM admin_credentials WHERE user_id = ?')
      .bind(user.id)
      .first<{password_hash: string; totp_secret: string; totp_enabled: number}>();
    if (!cred) {
      return jsonResponse({error: 'INVALID_CREDENTIALS'}, 401);
    }

    const envMatch = Boolean(envPasscode && parsed.data.password === envPasscode);
    const passMatch = envMatch || (await verifyPassword(parsed.data.password, cred.password_hash));
    if (!passMatch) {
      return jsonResponse(
        {error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials.'},
        401
      );
    }

    if (cred.totp_enabled === 1 && !envMatch) {
      if (!parsed.data.totpCode || !verifyTotpCode(cred.totp_secret, parsed.data.totpCode)) {
        return jsonResponse(
          {
            error: 'MFA_REQUIRED',
            message: 'Valid 6-digit authenticator TOTP code required.',
          },
          401
        );
      }
    }

    const token = generateToken(32);
    const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
    await db
      .prepare(
        'INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(
        generateId('ses'),
        user.id,
        sha256Hex(token),
        'Admin Console MFA',
        expiresAt,
        new Date().toISOString()
      )
      .run();

    await writeAuditLog(db, user.id, 'ADMIN_LOGIN', 'sessions', user.id, 'MFA verified login');
    return jsonResponse(
      {
        ok: true,
        token,
        user: {id: user.id, email: user.email, role: user.role, displayName: user.display_name},
      },
      200,
      {'Set-Cookie': buildCookieHeader('nexaday_session', token, 8 * 3600, request)}
    );
  }

  return null;
}

export async function handleProtectedAdminRoute(ctx: RequestContext): Promise<Response | null> {
  const {request, env, url} = ctx;
  const db = env.DB;
  const method = request.method;
  const subPath = url.pathname.replace(/^\/api\/admin/, '');
  const adminUser = ctx.user!;

  const allowedRoles = new Set([
    'super_admin',
    'billing_admin',
    'content_admin',
    'support_admin',
  ]);
  if (!allowedRoles.has(adminUser.role)) {
    return jsonResponse({error: 'FORBIDDEN', message: 'Administrator role required.'}, 403);
  }

  if (subPath === '/overview' && method === 'GET') {
    const nowIso = new Date().toISOString();
    const [
      totalUsersRow,
      activeTrialsRow,
      expiredTrialsRow,
      convertedTrialsRow,
      activeSubsRes,
      ghsSummary,
      refundSummary,
      aiUsage,
      rate,
    ] = await Promise.all([
      db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'customer'").bind().first<{c: number}>(),
      db
        .prepare('SELECT COUNT(*) as c FROM trial_identities WHERE trial_end_at > ? AND converted_at IS NULL')
        .bind(nowIso)
        .first<{c: number}>(),
      db
        .prepare('SELECT COUNT(*) as c FROM trial_identities WHERE trial_end_at <= ? AND converted_at IS NULL')
        .bind(nowIso)
        .first<{c: number}>(),
      db
        .prepare('SELECT COUNT(*) as c FROM trial_identities WHERE converted_at IS NOT NULL')
        .bind()
        .first<{c: number}>(),
      db
        .prepare(
          "SELECT plan_code, billing_interval, contracted_usd_cents, status FROM subscriptions WHERE end_at > ? AND status IN ('active_subscription', 'cancellation_scheduled')"
        )
        .bind(nowIso)
        .all<{plan_code: string; billing_interval: string; contracted_usd_cents: number; status: string}>(),
      db
        .prepare(
          "SELECT COALESCE(SUM(payable_ghs), 0) as gross_ghs, COALESCE(SUM(provider_fee_pesewas), 0) as fees_pesewas, COUNT(*) as cnt FROM payment_orders WHERE status = 'verified'"
        )
        .bind()
        .first<{gross_ghs: number; fees_pesewas: number; cnt: number}>(),
      db
        .prepare(
          "SELECT COALESCE(SUM(payable_ghs), 0) as refunded_ghs, COUNT(*) as cnt FROM payment_orders WHERE status = 'refunded'"
        )
        .bind()
        .first<{refunded_ghs: number; cnt: number}>(),
      db
        .prepare(
          "SELECT COUNT(*) as reqs, COALESCE(SUM(tokens_used), 0) as tokens FROM ai_credit_ledger WHERE delta < 0 AND status = 'committed'"
        )
        .bind()
        .first<{reqs: number; tokens: number}>(),
      getLatestApprovedExchangeRate(db),
    ]);

    const activeTrials = activeTrialsRow?.c ?? 0;
    const expiredTrials = expiredTrialsRow?.c ?? 0;
    const convertedTrials = convertedTrialsRow?.c ?? 0;
    const activeSubs = activeSubsRes.results;
    const plusCount = activeSubs.filter((s) => s.plan_code === 'plus').length;
    const proCount = activeSubs.filter((s) => s.plan_code === 'pro').length;
    const mrrUsdCents = activeSubs.reduce((sum, s) => {
      return (
        sum +
        (s.billing_interval === 'annual'
          ? Math.round(s.contracted_usd_cents / 12)
          : s.contracted_usd_cents)
      );
    }, 0);

    const grossGhs = ghsSummary?.gross_ghs ?? 0;
    const feesPesewas = ghsSummary?.fees_pesewas ?? 0;
    const refundedGhs = refundSummary?.refunded_ghs ?? 0;

    return jsonResponse({
      metrics: {
        totalUsers: totalUsersRow?.c ?? 0,
        activeTrials,
        expiredTrials,
        convertedTrials,
        trialConversionRatePct:
          activeTrials + expiredTrials + convertedTrials > 0
            ? Number(
                ((convertedTrials / (activeTrials + expiredTrials + convertedTrials)) * 100).toFixed(1)
              )
            : 0,
        plusSubscribers: plusCount,
        proSubscribers: proCount,
        activeSubscriptions: activeSubs.length,
        mrrUsdDollars: Number((mrrUsdCents / 100).toFixed(2)),
        arrUsdDollars: Number(((mrrUsdCents * 12) / 100).toFixed(2)),
        grossCollectedGhs: Number(grossGhs.toFixed(2)),
        paystackFeesGhs: Number((feesPesewas / 100).toFixed(2)),
        refundedGhs: Number(refundedGhs.toFixed(2)),
        netCollectedGhs: Number((grossGhs - feesPesewas / 100 - refundedGhs).toFixed(2)),
        verifiedTransactionsCount: ghsSummary?.cnt ?? 0,
        refundedTransactionsCount: refundSummary?.cnt ?? 0,
        aiRequestsCount: aiUsage?.reqs ?? 0,
        aiTokensConsumed: aiUsage?.tokens ?? 0,
      },
      exchangeRate: rate,
      infrastructure: {
        runtime: 'Cloudflare Workers + D1 Edge Runtime',
        freeTierNote:
          'Running natively on Cloudflare Workers + D1 SQLite with 12-hour Cron FX refresh.',
      },
    });
  }

  if (subPath === '/users' && method === 'GET') {
    const rows = await db
      .prepare(
        `SELECT u.id, u.email, u.display_name, u.role, u.is_suspended, u.created_at,
          t.trial_start_at, t.trial_end_at, t.converted_at,
          (SELECT plan_code FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.end_at DESC LIMIT 1) as sub_plan,
          (SELECT status FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.end_at DESC LIMIT 1) as sub_status,
          (SELECT end_at FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.end_at DESC LIMIT 1) as sub_end_at
        FROM users u
        LEFT JOIN trial_identities t ON t.user_id = u.id
        GROUP BY u.id
        ORDER BY u.created_at DESC
        LIMIT 200`
      )
      .bind()
      .all();
    return jsonResponse({users: rows.results});
  }

  const suspendMatch = subPath.match(/^\/users\/([^/]+)\/suspend$/);
  if (suspendMatch && method === 'POST') {
    const targetId = decodeURIComponent(suspendMatch[1]);
    const body = await readJsonBody(request);
    const suspend = Boolean(body?.suspend);
    const reason = String(body?.reason || 'Administrative review');
    await db
      .prepare('UPDATE users SET is_suspended = ?, updated_at = ? WHERE id = ?')
      .bind(suspend ? 1 : 0, new Date().toISOString(), targetId)
      .run();
    await writeAuditLog(
      db,
      adminUser.id,
      suspend ? 'USER_SUSPENDED' : 'USER_RESTORED',
      'users',
      targetId,
      reason
    );
    return jsonResponse({ok: true});
  }

  const extendTrialMatch = subPath.match(/^\/users\/([^/]+)\/extend-trial$/);
  if (extendTrialMatch && method === 'POST') {
    const targetId = decodeURIComponent(extendTrialMatch[1]);
    const body = await readJsonBody(request);
    const hours = Math.min(336, Math.max(1, Number(body?.hours || 48)));
    const reason = String(body?.reason || 'Promotional support extension');
    const row = await db
      .prepare('SELECT trial_end_at FROM trial_identities WHERE user_id = ? LIMIT 1')
      .bind(targetId)
      .first<{trial_end_at: string}>();
    if (!row) return jsonResponse({error: 'TRIAL_NOT_FOUND'}, 404);
    const base = Math.max(Date.now(), new Date(row.trial_end_at).getTime());
    const nextEnd = new Date(base + hours * 3600 * 1000).toISOString();
    await db
      .prepare('UPDATE trial_identities SET trial_end_at = ? WHERE user_id = ?')
      .bind(nextEnd, targetId)
      .run();
    await writeAuditLog(db, adminUser.id, 'TRIAL_EXTENDED', 'trial_identities', targetId, reason, {
      hours,
      nextEnd,
    });
    return jsonResponse({ok: true, nextEnd});
  }

  if (subPath === '/plans' && method === 'GET') {
    return jsonResponse({plans: await getActivePlans(db)});
  }

  const planMatch = subPath.match(/^\/plans\/([^/]+)$/);
  if (planMatch && method === 'PATCH') {
    const planId = decodeURIComponent(planMatch[1]);
    const schema = z.object({
      name: z.string().min(2).max(80).optional(),
      usdMonthlyCents: z.number().int().min(0).optional(),
      usdAnnualCents: z.number().int().min(0).optional(),
      projectLimit: z.number().int().min(1).nullable().optional(),
      goalLimit: z.number().int().min(1).nullable().optional(),
      habitLimit: z.number().int().min(1).nullable().optional(),
      storageLimitMb: z.number().int().min(1).optional(),
      aiCreditsAllocation: z.number().int().min(0).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const current = await db.prepare('SELECT * FROM plans WHERE id = ?').bind(planId).first();
    if (!current) return jsonResponse({error: 'NOT_FOUND'}, 404);

    await db
      .prepare(
        `UPDATE plans SET
           name = ?, usd_monthly_cents = ?, usd_annual_cents = ?,
           project_limit = ?, goal_limit = ?, habit_limit = ?,
           storage_limit_mb = ?, ai_credits_allocation = ?, version = version + 1
         WHERE id = ?`
      )
      .bind(
        String(d.name ?? current.name),
        Number(d.usdMonthlyCents ?? current.usd_monthly_cents),
        Number(d.usdAnnualCents ?? current.usd_annual_cents),
        d.projectLimit !== undefined ? d.projectLimit : (current.project_limit as number | null),
        d.goalLimit !== undefined ? d.goalLimit : (current.goal_limit as number | null),
        d.habitLimit !== undefined ? d.habitLimit : (current.habit_limit as number | null),
        Number(d.storageLimitMb ?? current.storage_limit_mb),
        Number(d.aiCreditsAllocation ?? current.ai_credits_allocation),
        planId
      )
      .run();

    await writeAuditLog(db, adminUser.id, 'PLAN_UPDATED', 'plans', planId, 'USD pricing/limits update', d);
    return jsonResponse({ok: true});
  }

  if (subPath === '/exchange-rate' && method === 'GET') {
    const [current, history, failures, maxAgeHours, quotationValidityMinutes] = await Promise.all([
      getLatestApprovedExchangeRate(db),
      db.prepare('SELECT * FROM exchange_rates ORDER BY fetched_at DESC LIMIT 30').bind().all(),
      db.prepare('SELECT * FROM exchange_rate_failures ORDER BY occurred_at DESC LIMIT 20').bind().all(),
      getSystemSetting(db, 'max_exchange_rate_age_hours', 48),
      getSystemSetting(db, 'quotation_validity_minutes', 15),
    ]);
    return jsonResponse({
      current,
      history: history.results,
      failures: failures.results,
      maxAgeHours,
      quotationValidityMinutes,
    });
  }

  if (subPath === '/exchange-rate/refresh' && method === 'POST') {
    const rate = await refreshUsdToGhsRate(db, true);
    await writeAuditLog(db, adminUser.id, 'EXCHANGE_RATE_REFRESHED', 'exchange_rates', rate?.id || 'none');
    return jsonResponse({rate});
  }

  if (subPath === '/exchange-rate/override' && method === 'POST') {
    const schema = z.object({
      rate: z.number().positive(),
      source: z.string().min(2).max(160),
      reason: z.string().min(4).max(300),
      validHours: z.number().int().min(1).max(72).default(24),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const override = await setEmergencyExchangeRateOverride(db, {
      adminUserId: adminUser.id,
      ...parsed.data,
    });
    return jsonResponse({rate: override});
  }

  if (subPath === '/orders' && method === 'GET') {
    const orders = await db
      .prepare(
        `SELECT o.*, u.email as user_email
         FROM payment_orders o
         JOIN users u ON u.id = o.user_id
         ORDER BY o.created_at DESC LIMIT 100`
      )
      .bind()
      .all();
    return jsonResponse({orders: orders.results});
  }

  const refundMatch = subPath.match(/^\/orders\/([^/]+)\/refund$/);
  if (refundMatch && method === 'POST') {
    const orderId = decodeURIComponent(refundMatch[1]);
    const body = await readJsonBody(request);
    const reason = String(body?.reason || '').trim();
    if (!reason) return jsonResponse({error: 'REASON_REQUIRED'}, 400);
    try {
      await refundPaidOrderAdmin(db, {adminUserId: adminUser.id, orderId, reason});
      return jsonResponse({ok: true});
    } catch (err) {
      return jsonResponse(
        {error: 'REFUND_FAILED', message: err instanceof Error ? err.message : 'Error'},
        400
      );
    }
  }

  if (subPath === '/ai-settings' && method === 'GET') {
    const [
      ai_enabled,
      ai_emergency_shutdown,
      ai_mode,
      ai_model,
      ai_daily_user_limit,
      ai_credit_costs,
      ai_contextual_mode_enabled,
    ] = await Promise.all([
      getSystemSetting(db, 'ai_enabled', true),
      getSystemSetting(db, 'ai_emergency_shutdown', false),
      getSystemSetting(db, 'ai_mode', 'free_gemini_generic'),
      getSystemSetting(db, 'ai_model', 'gemini-4-hydrogen'),
      getSystemSetting(db, 'ai_daily_user_limit', 25),
      getSystemSetting(db, 'ai_credit_costs', {}),
      getSystemSetting(db, 'ai_contextual_mode_enabled', false),
    ]);
    return jsonResponse({
      ai_enabled,
      ai_emergency_shutdown,
      ai_mode,
      ai_model,
      ai_daily_user_limit,
      ai_credit_costs,
      ai_contextual_mode_enabled,
    });
  }

  if (subPath === '/ai-settings' && method === 'PATCH') {
    const body = (await readJsonBody(request)) || {};
    const allowedKeys = [
      'ai_enabled',
      'ai_emergency_shutdown',
      'ai_mode',
      'ai_model',
      'ai_daily_user_limit',
      'ai_credit_costs',
    ];
    for (const k of allowedKeys) {
      if (body[k] !== undefined) {
        await setSystemSetting(db, k, body[k]);
      }
    }
    await writeAuditLog(db, adminUser.id, 'AI_SETTINGS_UPDATED', 'system_settings', 'ai', 'Admin configuration', body);
    return jsonResponse({ok: true});
  }

  if (subPath === '/coupons' && method === 'GET') {
    const coupons = await db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').bind().all();
    return jsonResponse({coupons: coupons.results});
  }

  if (subPath === '/coupons' && method === 'POST') {
    const schema = z.object({
      code: z.string().min(3).max(32),
      discountType: z.enum(['percent', 'fixed_usd_cents']),
      discountValue: z.number().int().positive(),
      planRestriction: z.enum(['plus', 'pro']).nullable().optional(),
      firstPaymentOnly: z.boolean().optional().default(false),
      maxRedemptions: z.number().int().positive().nullable().optional(),
      expiresAt: z.string().nullable().optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('cpn');
    await db
      .prepare(
        `INSERT INTO coupons (
           id, code, discount_type, discount_value, plan_restriction,
           first_payment_only, max_redemptions, expires_at, is_active, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .bind(
        id,
        d.code.trim().toUpperCase(),
        d.discountType,
        d.discountValue,
        d.planRestriction ?? null,
        d.firstPaymentOnly ? 1 : 0,
        d.maxRedemptions ?? null,
        d.expiresAt ?? null,
        new Date().toISOString()
      )
      .run();
    await writeAuditLog(db, adminUser.id, 'COUPON_CREATED', 'coupons', id, d.code.toUpperCase());
    return jsonResponse({ok: true, id}, 201);
  }

  if (subPath === '/cms' && method === 'GET') {
    const [sections, posts] = await Promise.all([
      db.prepare('SELECT * FROM cms_content').bind().all(),
      db.prepare('SELECT * FROM blog_posts ORDER BY updated_at DESC').bind().all(),
    ]);
    return jsonResponse({sections: sections.results, posts: posts.results});
  }

  const cmsMatch = subPath.match(/^\/cms\/([^/]+)$/);
  if (cmsMatch && method === 'PUT') {
    const key = decodeURIComponent(cmsMatch[1]);
    const schema = z.object({
      title: z.string().min(1).max(200),
      bodyHtml: z.string().min(1).max(20000),
      status: z.enum(['draft', 'published']).default('published'),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    await db
      .prepare(
        `INSERT INTO cms_content (key, title, body_html, status, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           title = excluded.title, body_html = excluded.body_html,
           status = excluded.status, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      )
      .bind(
        key,
        parsed.data.title,
        sanitizeRichHtml(parsed.data.bodyHtml),
        parsed.data.status,
        adminUser.id,
        new Date().toISOString()
      )
      .run();
    await writeAuditLog(db, adminUser.id, 'CMS_UPDATED', 'cms_content', key);
    return jsonResponse({ok: true});
  }

  if (subPath === '/support' && method === 'GET') {
    const tickets = await db
      .prepare(
        `SELECT t.*, u.email as user_email
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         ORDER BY t.updated_at DESC`
      )
      .bind()
      .all();
    return jsonResponse({tickets: tickets.results});
  }

  const supportReplyMatch = subPath.match(/^\/support\/([^/]+)\/reply$/);
  if (supportReplyMatch && method === 'POST') {
    const ticketId = decodeURIComponent(supportReplyMatch[1]);
    const body = await readJsonBody(request);
    const msgBody = String(body?.body || '').trim();
    const status = String(body?.status || 'in_progress');
    if (!msgBody) return jsonResponse({error: 'BODY_REQUIRED'}, 400);
    const now = new Date().toISOString();
    await db.batch([
      db
        .prepare(
          `INSERT INTO support_messages (id, ticket_id, sender_user_id, sender_role, body, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .bind(generateId('msg'), ticketId, adminUser.id, adminUser.role, msgBody, now),
      db
        .prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?')
        .bind(status, now, ticketId),
    ]);
    return jsonResponse({ok: true});
  }

  if (subPath === '/audit-logs' && method === 'GET') {
    const logs = await db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200')
      .bind()
      .all();
    return jsonResponse({logs: logs.results});
  }

  return null;
}
