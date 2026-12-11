import {z} from 'zod';
import type {RequestContext, UserRow} from '../types.ts';
import {refundPaidOrderAdmin} from '../lib/billing.ts';
import {getSystemSetting, setSystemSetting, writeAuditLog} from '../lib/db.ts';
import {
  getActivePlans,
  getAdminSelectedPlanCode,
  normalizeEmail,
  resolveUserEntitlement,
  sanitizeUserForClient,
} from '../lib/entitlements.ts';
import {
  getLatestApprovedExchangeRate,
  refreshUsdToGhsRate,
  setEmergencyExchangeRateOverride,
} from '../lib/exchange.ts';
import {buildWorkerAiRuntimeEnv, createD1AiStore} from '../lib/ai.ts';
import {getAiControlCenterOverview} from '../../server/ai/admin-analytics.ts';
import {resetCircuitBreaker} from '../../server/ai/circuit-breaker.ts';
import {runProviderHealthCheckWithSelfHeal} from '../../server/ai/health-tester.ts';
import type {
  AiOperationType,
  AiProviderId,
  PrivacyClassification,
} from '../../server/ai/types.ts';
import {
  buildCookieHeader,
  checkRateLimit,
  cleanSecretValue,
  generateId,
  generateToken,
  hashPassword,
  jsonResponse,
  sanitizeRichHtml,
  sha256Hex,
  timingSafeStringEqual,
  verifyPassword,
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
    const hasEnvPasscode = cleanSecretValue(env.ADMIN_PASSCODE).length > 0;
    return jsonResponse({
      hasSuperAdmin: (countRow?.cnt ?? 0) > 0,
      hasEnvPasscode,
      mfaEnabled: false,
    });
  }

  if (subPath === '/bootstrap' && method === 'POST') {
    if (!checkRateLimit(request, url.pathname, 10, 60_000)) {
      return jsonResponse({error: 'RATE_LIMITED', message: 'Too many requests.'}, 429);
    }
    const schema = z.object({
      email: z.string().email(),
      displayName: z.string().min(2).max(80),
      password: z.string().min(8).max(128),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: 'INVALID_INPUT',
          message: 'Valid email, display name, and secret/password (8+ characters) required.',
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
           VALUES (?, ?, ?, '', 0, ?, ?)`
        )
        .bind(generateId('acrd'), userId, passwordHash, now, now),
    ]);

    await writeAuditLog(db, userId, 'SUPER_ADMIN_BOOTSTRAPPED', 'users', userId, 'Initial setup (no MFA)');

    return jsonResponse({ok: true}, 201);
  }

  if (subPath === '/login' && method === 'POST') {
    if (!checkRateLimit(request, url.pathname, 15, 60_000)) {
      return jsonResponse({error: 'RATE_LIMITED', message: 'Too many login attempts.'}, 429);
    }
    const schema = z.object({
      email: z.string().trim().optional(),
      password: z.string().min(1, 'Admin secret or password is required.').max(256),
      selectedPlan: z.enum(['trial', 'plus', 'pro']).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({error: 'INVALID_INPUT', message: 'Enter your admin secret.'}, 400);
    }

    const rawEmail = parsed.data.email?.trim() || '';
    const hasValidEmail = z.string().email().safeParse(rawEmail).success;
    const norm = hasValidEmail ? normalizeEmail(rawEmail) : '';

    let user = norm
      ? await db
          .prepare("SELECT * FROM users WHERE normalized_email = ? AND role != 'customer'")
          .bind(norm)
          .first<UserRow>()
      : null;

    const envPasscode = cleanSecretValue(env.ADMIN_PASSCODE);
    const envMatch = Boolean(envPasscode && timingSafeStringEqual(parsed.data.password, envPasscode));

    const persistAdminPlanAndCompleteOnboarding = async (targetUser: UserRow): Promise<UserRow> => {
      const chosenPlan = parsed.data.selectedPlan ?? getAdminSelectedPlanCode(targetUser);
      let currentPrefs: Record<string, unknown> = {};
      try {
        currentPrefs = JSON.parse(targetUser.preferences_json || '{}') as Record<string, unknown>;
      } catch {
        currentPrefs = {};
      }
      const mergedPrefs = {...currentPrefs, adminPlanCode: chosenPlan};
      const nowIso = new Date().toISOString();
      await db
        .prepare(
          'UPDATE users SET onboarding_completed = 1, preferences_json = ?, updated_at = ? WHERE id = ?'
        )
        .bind(JSON.stringify(mergedPrefs), nowIso, targetUser.id)
        .run();
      return (await db.prepare('SELECT * FROM users WHERE id = ?').bind(targetUser.id).first<UserRow>())!;
    };

    if (envMatch) {
      if (!user) {
        user = await db
          .prepare("SELECT * FROM users WHERE role = 'super_admin' LIMIT 1")
          .bind()
          .first<UserRow>();
      }

      if (!user) {
        const now = new Date().toISOString();
        const adminEmail = hasValidEmail ? rawEmail : 'admin@nexaday.app';
        const normAdminEmail = normalizeEmail(adminEmail);
        const userId = generateId('adm');
        const passwordHash = await hashPassword(generateToken(32));

        await db.batch([
          db
            .prepare(
              `INSERT INTO users (
                 id, email, normalized_email, display_name, role, onboarding_completed, created_at, updated_at
               ) VALUES (?, ?, ?, 'Super Admin', 'super_admin', 1, ?, ?)`
            )
            .bind(userId, adminEmail, normAdminEmail, now, now),
          db
            .prepare(
              `INSERT INTO admin_credentials (id, user_id, password_hash, totp_secret, totp_enabled, created_at, updated_at)
               VALUES (?, ?, ?, '', 0, ?, ?)`
            )
            .bind(generateId('acrd'), userId, passwordHash, now, now),
        ]);

        user = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first<UserRow>())!;
        await writeAuditLog(db, userId, 'SUPER_ADMIN_AUTO_PROVISIONED', 'users', userId, 'Synced ADMIN_PASSCODE login');
      }

      const updatedUser = await persistAdminPlanAndCompleteOnboarding(user);
      const entitlement = await resolveUserEntitlement(db, updatedUser, env);
      const token = generateToken(32);
      const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
      await db
        .prepare(
          'INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .bind(
          generateId('ses'),
          updatedUser.id,
          sha256Hex(token),
          'Admin Console (Secret Sync)',
          expiresAt,
          new Date().toISOString()
        )
        .run();

      await writeAuditLog(
        db,
        updatedUser.id,
        'ADMIN_LOGIN',
        'sessions',
        updatedUser.id,
        `Synced ADMIN_PASSCODE login (plan=${entitlement.planCode})`
      );
      return jsonResponse(
        {
          ok: true,
          token,
          user: sanitizeUserForClient(updatedUser),
          entitlement,
        },
        200,
        {'Set-Cookie': buildCookieHeader('nexaday_session', token, 8 * 3600, request)}
      );
    }

    if (!user && !rawEmail) {
      user = await db
        .prepare("SELECT * FROM users WHERE role = 'super_admin' LIMIT 1")
        .bind()
        .first<UserRow>();
    }

    if (!user) {
      return jsonResponse(
        {error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials or secret.'},
        401
      );
    }

    const cred = await db
      .prepare('SELECT * FROM admin_credentials WHERE user_id = ?')
      .bind(user.id)
      .first<{password_hash: string; totp_secret: string; totp_enabled: number}>();
    if (!cred) {
      return jsonResponse(
        {error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials.'},
        401
      );
    }

    const passMatch = await verifyPassword(parsed.data.password, cred.password_hash);
    if (!passMatch) {
      return jsonResponse(
        {error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials or secret.'},
        401
      );
    }

    const updatedUser = await persistAdminPlanAndCompleteOnboarding(user);
    const entitlement = await resolveUserEntitlement(db, updatedUser, env);
    const token = generateToken(32);
    const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
    await db
      .prepare(
        'INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .bind(
        generateId('ses'),
        updatedUser.id,
        sha256Hex(token),
        'Admin Console',
        expiresAt,
        new Date().toISOString()
      )
      .run();

    await writeAuditLog(
      db,
      updatedUser.id,
      'ADMIN_LOGIN',
      'sessions',
      updatedUser.id,
      `Password login (MFA disabled, plan=${entitlement.planCode})`
    );
    return jsonResponse(
      {
        ok: true,
        token,
        user: sanitizeUserForClient(updatedUser),
        entitlement,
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

  if (subPath === '/active-plan' && method === 'POST') {
    const schema = z.object({
      planCode: z.enum(['trial', 'plus', 'pro']),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({error: 'INVALID_INPUT', message: 'Select trial, plus, or pro.'}, 400);
    }
    let currentPrefs: Record<string, unknown> = {};
    try {
      currentPrefs = JSON.parse(adminUser.preferences_json || '{}') as Record<string, unknown>;
    } catch {
      currentPrefs = {};
    }
    const mergedPrefs = {...currentPrefs, adminPlanCode: parsed.data.planCode};
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        'UPDATE users SET onboarding_completed = 1, preferences_json = ?, updated_at = ? WHERE id = ?'
      )
      .bind(JSON.stringify(mergedPrefs), nowIso, adminUser.id)
      .run();

    const updatedUser = (await db.prepare('SELECT * FROM users WHERE id = ?').bind(adminUser.id).first<UserRow>())!;
    const entitlement = await resolveUserEntitlement(db, updatedUser, env);
    await writeAuditLog(
      db,
      updatedUser.id,
      'ADMIN_PLAN_SWITCHED',
      'users',
      updatedUser.id,
      `Switched admin free access plan to ${parsed.data.planCode}`
    );
    return jsonResponse({
      ok: true,
      user: sanitizeUserForClient(updatedUser),
      entitlement,
    });
  }

  if (subPath === '/security-status' && method === 'GET') {
    const hasEnvPasscode = cleanSecretValue(env.ADMIN_PASSCODE).length > 0;
    const cred = await db
      .prepare('SELECT id FROM admin_credentials WHERE user_id = ?')
      .bind(adminUser.id)
      .first<{id: string}>();
    return jsonResponse({
      adminEmail: adminUser.email,
      role: adminUser.role,
      hasEnvPasscode,
      hasDbSecret: Boolean(cred),
      mfaEnabled: false,
    });
  }

  if (subPath === '/credentials' && method === 'POST') {
    if (adminUser.role !== 'super_admin') {
      return jsonResponse(
        {error: 'FORBIDDEN', message: 'Only Super Admin may update access credentials.'},
        403
      );
    }
    const schema = z.object({
      currentSecret: z.string().min(1, 'Current admin secret or password is required.'),
      newEmail: z.string().email().optional(),
      newSecret: z.string().min(8, 'New admin secret must be at least 8 characters.').max(128).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {error: 'INVALID_INPUT', message: parsed.error.issues[0]?.message || 'Check your inputs.'},
        400
      );
    }

    const cred = await db
      .prepare('SELECT * FROM admin_credentials WHERE user_id = ?')
      .bind(adminUser.id)
      .first<{id: string; password_hash: string}>();

    const envPasscode = cleanSecretValue(env.ADMIN_PASSCODE);
    const matchesEnv = Boolean(
      envPasscode && timingSafeStringEqual(parsed.data.currentSecret, envPasscode)
    );
    const matchesDb = cred
      ? await verifyPassword(parsed.data.currentSecret, cred.password_hash)
      : false;

    if (!matchesEnv && !matchesDb) {
      return jsonResponse(
        {error: 'INVALID_CREDENTIALS', message: 'Current secret or password did not match.'},
        401
      );
    }

    const now = new Date().toISOString();
    let updatedEmail = adminUser.email;

    if (parsed.data.newEmail) {
      const cleanEmail = parsed.data.newEmail.trim();
      const norm = normalizeEmail(cleanEmail);
      const conflict = await db
        .prepare('SELECT id FROM users WHERE normalized_email = ? AND id != ?')
        .bind(norm, adminUser.id)
        .first<{id: string}>();
      if (conflict) {
        return jsonResponse(
          {error: 'EMAIL_IN_USE', message: 'Another account already uses that email address.'},
          409
        );
      }
      await db
        .prepare('UPDATE users SET email = ?, normalized_email = ?, updated_at = ? WHERE id = ?')
        .bind(cleanEmail, norm, now, adminUser.id)
        .run();
      updatedEmail = cleanEmail;
    }

    if (parsed.data.newSecret) {
      const nextHash = await hashPassword(parsed.data.newSecret);
      if (cred) {
        await db
          .prepare(
            "UPDATE admin_credentials SET password_hash = ?, totp_secret = '', totp_enabled = 0, updated_at = ? WHERE user_id = ?"
          )
          .bind(nextHash, now, adminUser.id)
          .run();
      } else {
        await db
          .prepare(
            "INSERT INTO admin_credentials (id, user_id, password_hash, totp_secret, totp_enabled, created_at, updated_at) VALUES (?, ?, ?, '', 0, ?, ?)"
          )
          .bind(generateId('acrd'), adminUser.id, nextHash, now, now)
          .run();
      }
    }

    await writeAuditLog(db, adminUser.id, 'ADMIN_CREDENTIALS_UPDATED', 'admin_credentials', adminUser.id, 'Admin secret/email updated');
    return jsonResponse({ok: true, email: updatedEmail});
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
      ai_free_only,
      ai_paid_fallback_enabled,
      ai_monthly_paid_budget_usd,
      ai_daily_global_request_cap,
      ai_daily_user_limit,
      ai_trial_allowed,
      ai_credit_costs,
      ai_contextual_mode_enabled,
    ] = await Promise.all([
      getSystemSetting(db, 'ai_enabled', true),
      getSystemSetting(db, 'ai_emergency_shutdown', false),
      getSystemSetting(db, 'ai_mode', 'multi_llm_free'),
      getSystemSetting(db, 'ai_model', 'gemini-4-hydrogen'),
      getSystemSetting(db, 'ai_free_only', true),
      getSystemSetting(db, 'ai_paid_fallback_enabled', false),
      getSystemSetting(db, 'ai_monthly_paid_budget_usd', 0),
      getSystemSetting(db, 'ai_daily_global_request_cap', 5000),
      getSystemSetting(db, 'ai_daily_user_limit', 25),
      getSystemSetting(db, 'ai_trial_allowed', true),
      getSystemSetting(db, 'ai_credit_costs', {}),
      getSystemSetting(db, 'ai_contextual_mode_enabled', false),
    ]);
    return jsonResponse({
      ai_enabled,
      ai_emergency_shutdown,
      ai_mode,
      ai_model,
      ai_free_only,
      ai_paid_fallback_enabled,
      ai_monthly_paid_budget_usd,
      ai_daily_global_request_cap,
      ai_daily_user_limit,
      ai_trial_allowed,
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
      'ai_free_only',
      'ai_paid_fallback_enabled',
      'ai_monthly_paid_budget_usd',
      'ai_daily_global_request_cap',
      'ai_daily_user_limit',
      'ai_trial_allowed',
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

  if (subPath === '/ai/overview' && method === 'GET') {
    const periodParam = url.searchParams.get('period') || 'daily';
    const period =
      periodParam === 'weekly' || periodParam === 'monthly' ? periodParam : 'daily';
    const store = createD1AiStore(db);
    const runtimeEnv = buildWorkerAiRuntimeEnv(env);

    const data = await getAiControlCenterOverview({
      sql: {
        async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const res = await db.prepare(sql).bind(...params).all<T>();
          return res.results;
        },
        async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          return (await db.prepare(sql).bind(...params).first<T>()) ?? null;
        },
      },
      store,
      env: runtimeEnv,
      period,
    });
    return jsonResponse(data);
  }

  const aiProvMatch = subPath.match(/^\/ai\/providers\/([^/]+)$/);
  if (aiProvMatch && method === 'PATCH') {
    const providerId = decodeURIComponent(aiProvMatch[1]) as AiProviderId;
    const schema = z.object({
      isEnabled: z.boolean().optional(),
      routingPriority: z.number().int().min(1).max(99).optional(),
      isFreeTierOnly: z.boolean().optional(),
      allowPaidModels: z.boolean().optional(),
      rateLimitRpm: z.number().int().min(1).max(10000).optional(),
      rateLimitRpd: z.number().int().min(1).max(1000000).optional(),
      tokenLimitTpm: z.number().int().min(100).max(10000000).optional(),
      tokenLimitTpd: z.number().int().min(100).max(100000000).optional(),
      dailyNeuronLimit: z.number().int().min(0).max(10000000).optional(),
      monthlyBudgetUsd: z.number().min(0).max(10000).optional(),
      maxAttempts: z.number().int().min(1).max(5).optional(),
      timeoutMs: z.number().int().min(1000).max(30000).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const store = createD1AiStore(db);
    const existing = await store.getProvider(providerId);
    if (!existing) return jsonResponse({error: 'PROVIDER_NOT_FOUND'}, 404);

    await store.updateProvider(providerId, parsed.data);
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_PROVIDER_UPDATED',
      targetType: 'ai_provider',
      targetId: providerId,
      reason: 'Admin provider configuration update',
      changes: parsed.data,
    });
    await writeAuditLog(db, adminUser.id, 'AI_PROVIDER_UPDATED', 'ai_providers', providerId, 'Admin update', parsed.data);
    return jsonResponse({ok: true});
  }

  const aiProvTestMatch = subPath.match(/^\/ai\/providers\/([^/]+)\/test$/);
  if (aiProvTestMatch && method === 'POST') {
    const providerId = decodeURIComponent(aiProvTestMatch[1]) as AiProviderId;
    const store = createD1AiStore(db);
    const runtimeEnv = buildWorkerAiRuntimeEnv(env);
    const provider = await store.getProvider(providerId);
    if (!provider) return jsonResponse({error: 'PROVIDER_NOT_FOUND'}, 404);

    const result = await runProviderHealthCheckWithSelfHeal({
      providerId,
      store,
      env: runtimeEnv,
    });
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_PROVIDER_TESTED',
      targetType: 'ai_provider',
      targetId: providerId,
      reason: result.message,
      changes: {
        ok: result.ok,
        latencyMs: result.latencyMs,
        testedModelId: result.testedModelId ?? null,
        disabledInaccessibleModels: result.disabledInaccessibleModels ?? [],
      },
    });
    return jsonResponse(result);
  }

  const aiBreakerResetMatch = subPath.match(/^\/ai\/providers\/([^/]+)\/reset-breaker$/);
  if (aiBreakerResetMatch && method === 'POST') {
    const providerId = decodeURIComponent(aiBreakerResetMatch[1]) as AiProviderId;
    const store = createD1AiStore(db);
    const breaker = await resetCircuitBreaker(store, providerId);
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_BREAKER_RESET',
      targetType: 'ai_circuit_breaker',
      targetId: providerId,
      reason: 'Manual circuit breaker reset',
      changes: {state: breaker.state},
    });
    return jsonResponse({ok: true, breaker});
  }

  if (subPath === '/ai/models' && method === 'POST') {
    const schema = z.object({
      providerId: z.enum(['groq', 'gemini', 'cloudflare', 'openrouter', 'local']),
      modelId: z.string().min(2).max(160),
      displayName: z.string().min(2).max(160),
      isFreeTier: z.boolean().default(true),
      isCommercialUseAllowed: z.boolean().default(true),
      supportsStructuredOutput: z.boolean().default(true),
      supportsStreaming: z.boolean().default(true),
      routingPriority: z.number().int().min(1).max(99).default(10),
      maxOutputTokens: z.number().int().min(128).max(8192).default(1600),
      rpmLimit: z.number().int().min(1).max(5000).default(20),
      tpmLimit: z.number().int().min(500).max(5000000).default(30000),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const store = createD1AiStore(db);
    const now = new Date().toISOString();
    const id = generateId('mdl');
    await store.upsertModel({
      id,
      providerId: parsed.data.providerId,
      modelId: parsed.data.modelId.trim(),
      displayName: parsed.data.displayName.trim(),
      capabilities: ['chat', 'structured_output', 'streaming', 'planning', 'summarization'],
      contextWindow: 65536,
      maxInputTokens: 16384,
      maxOutputTokens: parsed.data.maxOutputTokens,
      supportsStructuredOutput: parsed.data.supportsStructuredOutput,
      supportsStreaming: parsed.data.supportsStreaming,
      isFreeTier: parsed.data.isFreeTier,
      isCommercialUseAllowed: parsed.data.isCommercialUseAllowed,
      privacyTier: 'restricted',
      regionalAvailability: 'global',
      rpmLimit: parsed.data.rpmLimit,
      tpmLimit: parsed.data.tpmLimit,
      estimatedInputCostPer1m: 0,
      estimatedOutputCostPer1m: 0,
      isEnabled: true,
      routingPriority: parsed.data.routingPriority,
      featureTags: ['chat'],
      updatedAt: now,
    });
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_MODEL_CREATED',
      targetType: 'ai_model',
      targetId: id,
      reason: parsed.data.modelId,
      changes: parsed.data,
    });
    return jsonResponse({ok: true, id}, 201);
  }

  const aiModelMatch = subPath.match(/^\/ai\/models\/([^/]+)$/);
  if (aiModelMatch && method === 'PATCH') {
    const modelId = decodeURIComponent(aiModelMatch[1]);
    const schema = z.object({
      isEnabled: z.boolean().optional(),
      routingPriority: z.number().int().min(1).max(99).optional(),
      maxOutputTokens: z.number().int().min(128).max(8192).optional(),
      rpmLimit: z.number().int().min(1).max(10000).optional(),
      tpmLimit: z.number().int().min(500).max(10000000).optional(),
      isFreeTier: z.boolean().optional(),
      isCommercialUseAllowed: z.boolean().optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'});

    const store = createD1AiStore(db);
    await store.updateModel(modelId, parsed.data);
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_MODEL_UPDATED',
      targetType: 'ai_model',
      targetId: modelId,
      reason: 'Model registry update',
      changes: parsed.data,
    });
    return jsonResponse({ok: true});
  }

  const aiPrivMatch = subPath.match(/^\/ai\/privacy\/([^/]+)$/);
  if (aiPrivMatch && method === 'PATCH') {
    const providerId = decodeURIComponent(aiPrivMatch[1]) as AiProviderId;
    const schema = z.object({
      commercialUsePermitted: z.boolean().optional(),
      trainsOnData: z.boolean().optional(),
      isReviewedApproved: z.boolean().optional(),
      approvedClassifications: z
        .array(
          z.enum([
            'generic_public',
            'non_confidential',
            'personal_productivity',
            'confidential_business',
            'private_academic',
            'sensitive_personal',
          ])
        )
        .optional(),
      privacySettingsNotes: z.string().max(600).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const store = createD1AiStore(db);
    const patch: Record<string, unknown> = {...parsed.data};
    if (parsed.data.isReviewedApproved !== undefined) {
      patch.reviewedBy = adminUser.email;
      patch.reviewedAt = new Date().toISOString();
    }
    await store.updatePrivacyPolicy(
      providerId,
      patch as {
        commercialUsePermitted?: boolean;
        trainsOnData?: boolean;
        isReviewedApproved?: boolean;
        approvedClassifications?: PrivacyClassification[];
        privacySettingsNotes?: string;
        reviewedBy?: string;
        reviewedAt?: string;
      }
    );
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_PRIVACY_POLICY_UPDATED',
      targetType: 'ai_privacy_policy',
      targetId: providerId,
      reason: 'Admin privacy policy update',
      changes: parsed.data,
    });
    return jsonResponse({ok: true});
  }

  const aiRouteMatch = subPath.match(/^\/ai\/feature-routes\/([^/]+)$/);
  if (aiRouteMatch && method === 'PATCH') {
    const op = decodeURIComponent(aiRouteMatch[1]) as AiOperationType;
    const schema = z.object({
      preferredProviderId: z
        .enum(['groq', 'gemini', 'cloudflare', 'openrouter', 'local'])
        .nullable()
        .optional(),
      preferredModelId: z.string().max(160).nullable().optional(),
      allowFallback: z.boolean().optional(),
      maxOutputTokens: z.number().int().min(128).max(8192).optional(),
      creditCost: z.number().int().min(0).max(50).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const store = createD1AiStore(db);
    const existing = await store.getFeatureRoute(op);
    if (!existing) return jsonResponse({error: 'ROUTE_NOT_FOUND'}, 404);

    await store.upsertFeatureRoute({
      operationType: op,
      preferredProviderId:
        parsed.data.preferredProviderId !== undefined
          ? parsed.data.preferredProviderId
          : existing.preferredProviderId,
      preferredModelId:
        parsed.data.preferredModelId !== undefined
          ? parsed.data.preferredModelId
          : existing.preferredModelId,
      allowFallback: parsed.data.allowFallback ?? existing.allowFallback,
      maxOutputTokens: parsed.data.maxOutputTokens ?? existing.maxOutputTokens,
      creditCost: parsed.data.creditCost ?? existing.creditCost,
      updatedAt: new Date().toISOString(),
    });
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_FEATURE_ROUTE_UPDATED',
      targetType: 'ai_feature_route',
      targetId: op,
      reason: 'Feature routing update',
      changes: parsed.data,
    });
    return jsonResponse({ok: true});
  }

  if (subPath === '/ai/emergency' && method === 'POST') {
    const schema = z.object({
      ai_enabled: z.boolean().optional(),
      ai_emergency_shutdown: z.boolean().optional(),
      ai_mode: z.enum(['multi_llm_free', 'offline_only']).optional(),
      ai_free_only: z.boolean().optional(),
      ai_paid_fallback_enabled: z.boolean().optional(),
      ai_monthly_paid_budget_usd: z.number().min(0).max(10000).optional(),
      ai_daily_global_request_cap: z.number().int().min(0).max(1000000).optional(),
      ai_daily_user_limit: z.number().int().min(1).max(1000).optional(),
      ai_trial_allowed: z.boolean().optional(),
      reason: z.string().max(240).optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const store = createD1AiStore(db);
    const {reason = 'Emergency governance action', ...settings} = parsed.data;
    for (const [k, v] of Object.entries(settings)) {
      if (v !== undefined) {
        await setSystemSetting(db, k, v);
      }
    }
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_EMERGENCY_CONTROLS_UPDATED',
      targetType: 'system_settings',
      targetId: 'ai_emergency',
      reason,
      changes: settings,
    });
    await writeAuditLog(db, adminUser.id, 'AI_EMERGENCY_CONTROLS_UPDATED', 'system_settings', 'ai', reason, settings);
    return jsonResponse({ok: true});
  }

  if (subPath === '/ai/credits/grant' && method === 'POST') {
    const schema = z.object({
      userId: z.string().min(3).max(80),
      bucket: z.enum(['monthly', 'promotional', 'purchased']).default('promotional'),
      amount: z.number().int().min(1).max(5000),
      expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
      reason: z.string().min(2).max(200).default('Admin AI credit allocation'),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const store = createD1AiStore(db);
    const expiresAt = parsed.data.expiresInDays
      ? new Date(Date.now() + parsed.data.expiresInDays * 86400_000).toISOString()
      : null;
    await store.grantCredits({
      userId: parsed.data.userId,
      bucket: parsed.data.bucket,
      amount: parsed.data.amount,
      operationId: generateId('admcred'),
      operationType: `admin_grant_${parsed.data.bucket}`,
      expiresAt,
    });
    await store.writeConfigAuditLog({
      actorUserId: adminUser.id,
      action: 'AI_CREDITS_GRANTED',
      targetType: 'users',
      targetId: parsed.data.userId,
      reason: parsed.data.reason,
      changes: {amount: parsed.data.amount, bucket: parsed.data.bucket},
    });
    return jsonResponse({ok: true});
  }

  if (subPath === '/coupons' && method === 'GET') {
    const coupons = await db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').bind().all();
    return jsonResponse({coupons: coupons.results});
  }

  if (subPath === '/coupons' && method === 'POST') {
    const schema = z.object({
      code: z.string().trim().min(3, 'Coupon code must be at least 3 characters.').max(32),
      discountType: z.enum(['percent', 'fixed_usd_cents']),
      discountValue: z.number().int().positive(),
      planRestriction: z.enum(['plus', 'pro']).nullable().optional(),
      firstPaymentOnly: z.boolean().optional().default(false),
      maxRedemptions: z.number().int().positive().nullable().optional(),
      perUserLimit: z.number().int().min(1).max(100).optional().default(1),
      expiresAt: z.string().nullable().optional(),
      isActive: z.boolean().optional().default(true),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {error: 'INVALID_INPUT', message: parsed.error.issues[0]?.message || 'Check your coupon details.'},
        400
      );
    }
    const d = parsed.data;
    if (d.discountType === 'percent' && d.discountValue > 100) {
      return jsonResponse({error: 'INVALID_DISCOUNT', message: 'Percentage discount cannot exceed 100%.'}, 400);
    }
    const normalizedCode = d.code.trim().toUpperCase();
    const existingCode = await db
      .prepare('SELECT id FROM coupons WHERE code = ?')
      .bind(normalizedCode)
      .first<{id: string}>();
    if (existingCode) {
      return jsonResponse({error: 'COUPON_EXISTS', message: `Coupon code ${normalizedCode} already exists.`}, 409);
    }

    const id = generateId('cpn');
    await db
      .prepare(
        `INSERT INTO coupons (
           id, code, discount_type, discount_value, plan_restriction,
           first_payment_only, max_redemptions, per_user_limit, expires_at, is_active, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        normalizedCode,
        d.discountType,
        d.discountValue,
        d.planRestriction ?? null,
        d.firstPaymentOnly ? 1 : 0,
        d.maxRedemptions ?? null,
        d.perUserLimit,
        d.expiresAt ? d.expiresAt.trim() || null : null,
        d.isActive ? 1 : 0,
        new Date().toISOString()
      )
      .run();
    const coupon = await db.prepare('SELECT * FROM coupons WHERE id = ?').bind(id).first();
    await writeAuditLog(db, adminUser.id, 'COUPON_CREATED', 'coupons', id, normalizedCode);
    return jsonResponse({ok: true, id, coupon}, 201);
  }

  const couponMatch = subPath.match(/^\/coupons\/([^/]+)$/);
  if (couponMatch && method === 'PATCH') {
    const couponId = decodeURIComponent(couponMatch[1]);
    const schema = z.object({
      code: z.string().trim().min(3, 'Coupon code must be at least 3 characters.').max(32).optional(),
      discountType: z.enum(['percent', 'fixed_usd_cents']).optional(),
      discountValue: z.number().int().positive().optional(),
      planRestriction: z.enum(['plus', 'pro']).nullable().optional(),
      firstPaymentOnly: z.boolean().optional(),
      maxRedemptions: z.number().int().positive().nullable().optional(),
      perUserLimit: z.number().int().min(1).max(100).optional(),
      expiresAt: z.string().nullable().optional(),
      isActive: z.boolean().optional(),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {error: 'INVALID_INPUT', message: parsed.error.issues[0]?.message || 'Invalid coupon update payload.'},
        400
      );
    }

    const existing = await db.prepare('SELECT * FROM coupons WHERE id = ?').bind(couponId).first<{
      id: string;
      code: string;
      discount_type: 'percent' | 'fixed_usd_cents';
      discount_value: number;
      plan_restriction: string | null;
      first_payment_only: number;
      max_redemptions: number | null;
      per_user_limit: number;
      expires_at: string | null;
      is_active: number;
    }>();
    if (!existing) return jsonResponse({error: 'NOT_FOUND', message: 'Coupon not found.'}, 404);

    const u = parsed.data;
    const nextCode = u.code !== undefined ? u.code.trim().toUpperCase() : existing.code;
    const nextType = u.discountType ?? existing.discount_type;
    const nextValue = u.discountValue ?? existing.discount_value;

    if (nextType === 'percent' && nextValue > 100) {
      return jsonResponse({error: 'INVALID_DISCOUNT', message: 'Percentage discount cannot exceed 100%.'}, 400);
    }
    if (nextCode !== existing.code) {
      const conflict = await db
        .prepare('SELECT id FROM coupons WHERE code = ? AND id != ?')
        .bind(nextCode, couponId)
        .first<{id: string}>();
      if (conflict) {
        return jsonResponse({error: 'COUPON_EXISTS', message: `Coupon code ${nextCode} already exists.`}, 409);
      }
    }

    const nextPlan = u.planRestriction !== undefined ? u.planRestriction : existing.plan_restriction;
    const nextFirstOnly =
      u.firstPaymentOnly !== undefined ? (u.firstPaymentOnly ? 1 : 0) : existing.first_payment_only;
    const nextMaxRedemptions =
      u.maxRedemptions !== undefined ? u.maxRedemptions : existing.max_redemptions;
    const nextPerUserLimit = u.perUserLimit ?? existing.per_user_limit;
    const nextExpiresAt =
      u.expiresAt !== undefined ? (u.expiresAt ? u.expiresAt.trim() || null : null) : existing.expires_at;
    const nextIsActive = u.isActive !== undefined ? (u.isActive ? 1 : 0) : existing.is_active;

    await db
      .prepare(
        `UPDATE coupons SET
           code = ?, discount_type = ?, discount_value = ?, plan_restriction = ?,
           first_payment_only = ?, max_redemptions = ?, per_user_limit = ?,
           expires_at = ?, is_active = ?
         WHERE id = ?`
      )
      .bind(
        nextCode,
        nextType,
        nextValue,
        nextPlan,
        nextFirstOnly,
        nextMaxRedemptions,
        nextPerUserLimit,
        nextExpiresAt,
        nextIsActive,
        couponId
      )
      .run();

    const coupon = await db.prepare('SELECT * FROM coupons WHERE id = ?').bind(couponId).first();
    const action =
      u.isActive !== undefined && Object.keys(u).length === 1
        ? u.isActive
          ? 'COUPON_RESUMED'
          : 'COUPON_STOPPED'
        : 'COUPON_UPDATED';
    await writeAuditLog(db, adminUser.id, action, 'coupons', couponId, nextCode, u);
    return jsonResponse({ok: true, coupon});
  }

  if (couponMatch && method === 'DELETE') {
    const couponId = decodeURIComponent(couponMatch[1]);
    const existing = await db
      .prepare('SELECT id, code FROM coupons WHERE id = ?')
      .bind(couponId)
      .first<{id: string; code: string}>();
    if (!existing) return jsonResponse({error: 'NOT_FOUND', message: 'Coupon not found.'}, 404);
    await db.prepare('DELETE FROM coupons WHERE id = ?').bind(couponId).run();
    await writeAuditLog(db, adminUser.id, 'COUPON_DELETED', 'coupons', couponId, existing.code);
    return jsonResponse({ok: true});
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
