import {Router} from 'express';
import {z} from 'zod';
import {refundPaidOrderAdmin} from '../billing.ts';
import {getDb, getSystemSetting, setSystemSetting, writeAuditLog} from '../db.ts';
import {
  getActivePlans,
  getAdminSelectedPlanCode,
  normalizeEmail,
  resolveUserEntitlement,
  sanitizeUserForClient,
  type UserRow,
} from '../entitlements.ts';
import {
  getLatestApprovedExchangeRate,
  refreshUsdToGhsRate,
  setEmergencyExchangeRateOverride,
} from '../exchange.ts';
import {buildNodeAiRuntimeEnv, createSqliteAiStore} from '../ai.ts';
import {getAiControlCenterOverview} from '../ai/admin-analytics.ts';
import {resetCircuitBreaker} from '../ai/circuit-breaker.ts';
import {runProviderHealthCheckWithSelfHeal} from '../ai/health-tester.ts';
import type {AiOperationType, AiProviderId, PrivacyClassification} from '../ai/types.ts';
import type {AuthedRequest} from '../middleware.ts';
import {requireAdminRole, requireAuth} from '../middleware.ts';
import {
  cleanSecretValue,
  generateId,
  generateToken,
  hashPassword,
  rateLimit,
  sanitizeRichHtml,
  setSessionCookie,
  sha256Hex,
  timingSafeStringEqual,
  verifyPassword,
  verifySameOriginMutation,
} from '../security.ts';

export const adminRouter = Router();

// Check whether first-run super admin account has been claimed
adminRouter.get('/bootstrap-status', (_req, res) => {
  const db = getDb();
  const countRow = db
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'")
    .get() as {cnt: number};
  const hasEnvPasscode = cleanSecretValue(process.env.ADMIN_PASSCODE).length > 0;
  res.json({
    hasSuperAdmin: countRow.cnt > 0,
    hasEnvPasscode,
    mfaEnabled: false,
  });
});

// First-run atomic super admin bootstrap (no TOTP MFA; locks immediately once claimed)
adminRouter.post('/bootstrap', rateLimit(10, 60_000), async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    return res.status(403).json({error: 'CSRF_REJECTED', message: 'Invalid request origin.'});
  }
  const schema = z.object({
    email: z.string().email(),
    displayName: z.string().min(2).max(80),
    password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'INVALID_INPUT',
      message: 'Valid email, display name, and secret/password (8+ characters) required.',
    });
  }

  const db = getDb();
  const existingCount = db
    .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'")
    .get() as {cnt: number};
  if (existingCount.cnt > 0) {
    return res.status(409).json({
      error: 'ALREADY_CLAIMED',
      message: 'Super administrator has already been provisioned.',
    });
  }

  const now = new Date().toISOString();
  const normEmail = normalizeEmail(parsed.data.email);
  const passwordHash = await hashPassword(parsed.data.password);
  const userId = generateId('adm');

  db.exec('BEGIN IMMEDIATE');
  try {
    const doubleCheck = db
      .prepare("SELECT COUNT(*) as cnt FROM users WHERE role = 'super_admin'")
      .get() as {cnt: number};
    if (doubleCheck.cnt > 0) {
      db.exec('ROLLBACK');
      return res.status(409).json({error: 'ALREADY_CLAIMED'});
    }

    db.prepare(`
      INSERT INTO users (
        id, email, normalized_email, display_name, role, onboarding_completed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'super_admin', 1, ?, ?)
    `).run(userId, parsed.data.email.trim(), normEmail, parsed.data.displayName.trim(), now, now);

    db.prepare(`
      INSERT INTO admin_credentials (id, user_id, password_hash, totp_secret, totp_enabled, created_at, updated_at)
      VALUES (?, ?, ?, '', 0, ?, ?)
    `).run(generateId('acrd'), userId, passwordHash, now, now);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  writeAuditLog(userId, 'SUPER_ADMIN_BOOTSTRAPPED', 'users', userId, 'Initial setup (no MFA)');

  res.status(201).json({ok: true});
});

// Admin login (MFA/TOTP disabled; supports live-synced ADMIN_PASSCODE secret and/or DB secret)
adminRouter.post('/login', rateLimit(15, 60_000), async (req, res) => {
  if (!verifySameOriginMutation(req)) {
    return res.status(403).json({error: 'CSRF_REJECTED', message: 'Invalid request origin.'});
  }
  const schema = z.object({
    email: z.string().trim().optional(),
    password: z.string().min(1, 'Admin secret or password is required.').max(256),
    selectedPlan: z.enum(['trial', 'plus', 'pro']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({error: 'INVALID_INPUT', message: 'Enter your admin secret.'});
  }

  const db = getDb();
  const rawEmail = parsed.data.email?.trim() || '';
  const hasValidEmail = z.string().email().safeParse(rawEmail).success;
  const norm = hasValidEmail ? normalizeEmail(rawEmail) : '';

  let user = norm
    ? (db
        .prepare("SELECT * FROM users WHERE normalized_email = ? AND role != 'customer'")
        .get(norm) as UserRow | undefined)
    : undefined;

  const envPasscode = cleanSecretValue(process.env.ADMIN_PASSCODE);
  const envMatch = Boolean(envPasscode && timingSafeStringEqual(parsed.data.password, envPasscode));

  const persistAdminPlanAndCompleteOnboarding = (targetUser: UserRow): UserRow => {
    const chosenPlan = parsed.data.selectedPlan ?? getAdminSelectedPlanCode(targetUser);
    let currentPrefs: Record<string, unknown> = {};
    try {
      currentPrefs = JSON.parse(targetUser.preferences_json || '{}') as Record<string, unknown>;
    } catch {
      currentPrefs = {};
    }
    const mergedPrefs = {...currentPrefs, adminPlanCode: chosenPlan};
    const nowIso = new Date().toISOString();
    db.prepare(
      'UPDATE users SET onboarding_completed = 1, preferences_json = ?, updated_at = ? WHERE id = ?'
    ).run(JSON.stringify(mergedPrefs), nowIso, targetUser.id);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(targetUser.id) as unknown as UserRow;
  };

  if (envMatch) {
    if (!user) {
      user = db
        .prepare("SELECT * FROM users WHERE role = 'super_admin' LIMIT 1")
        .get() as UserRow | undefined;
    }

    // Auto-provision super_admin on first login using the live-synced ADMIN_PASSCODE secret
    if (!user) {
      const now = new Date().toISOString();
      const adminEmail = hasValidEmail ? rawEmail : 'admin@nexaday.app';
      const normAdminEmail = normalizeEmail(adminEmail);
      const userId = generateId('adm');
      const passwordHash = await hashPassword(generateToken(32));

      db.prepare(`
        INSERT INTO users (
          id, email, normalized_email, display_name, role, onboarding_completed, created_at, updated_at
        ) VALUES (?, ?, ?, 'Super Admin', 'super_admin', 1, ?, ?)
      `).run(userId, adminEmail, normAdminEmail, now, now);

      db.prepare(`
        INSERT INTO admin_credentials (id, user_id, password_hash, totp_secret, totp_enabled, created_at, updated_at)
        VALUES (?, ?, ?, '', 0, ?, ?)
      `).run(generateId('acrd'), userId, passwordHash, now, now);

      user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as UserRow;
      writeAuditLog(userId, 'SUPER_ADMIN_AUTO_PROVISIONED', 'users', userId, 'Synced ADMIN_PASSCODE login');
    }

    const updatedUser = persistAdminPlanAndCompleteOnboarding(user);
    const entitlement = resolveUserEntitlement(updatedUser);
    const token = generateToken(32);
    const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
    db.prepare(
      'INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      generateId('ses'),
      updatedUser.id,
      sha256Hex(token),
      'Admin Console (Secret Sync)',
      expiresAt,
      new Date().toISOString()
    );

    setSessionCookie(res, token, 8 * 3600);
    writeAuditLog(
      updatedUser.id,
      'ADMIN_LOGIN',
      'sessions',
      updatedUser.id,
      `Synced ADMIN_PASSCODE login (plan=${entitlement.planCode})`
    );
    return res.json({
      ok: true,
      token,
      user: sanitizeUserForClient(updatedUser),
      entitlement,
    });
  }

  if (!user && !rawEmail) {
    user = db
      .prepare("SELECT * FROM users WHERE role = 'super_admin' LIMIT 1")
      .get() as UserRow | undefined;
  }

  if (!user) {
    return res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid administrator credentials or secret.',
    });
  }

  const cred = db
    .prepare('SELECT * FROM admin_credentials WHERE user_id = ?')
    .get(user.id) as {password_hash: string; totp_secret: string; totp_enabled: number} | undefined;

  if (!cred) {
    return res.status(401).json({error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials.'});
  }

  const passMatch = await verifyPassword(parsed.data.password, cred.password_hash);
  if (!passMatch) {
    return res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid administrator credentials or secret.',
    });
  }

  const updatedUser = persistAdminPlanAndCompleteOnboarding(user);
  const entitlement = resolveUserEntitlement(updatedUser);
  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, device_label, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(generateId('ses'), updatedUser.id, sha256Hex(token), 'Admin Console', expiresAt, new Date().toISOString());

  setSessionCookie(res, token, 8 * 3600);
  writeAuditLog(
    updatedUser.id,
    'ADMIN_LOGIN',
    'sessions',
    updatedUser.id,
    `Password login (MFA disabled, plan=${entitlement.planCode})`
  );
  res.json({
    ok: true,
    token,
    user: sanitizeUserForClient(updatedUser),
    entitlement,
  });
});

// Require authenticated admin role for all routes below
adminRouter.use(requireAuth);
adminRouter.use(requireAdminRole);

adminRouter.post('/active-plan', (req: AuthedRequest, res) => {
  const schema = z.object({
    planCode: z.enum(['trial', 'plus', 'pro']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({error: 'INVALID_INPUT', message: 'Select trial, plus, or pro.'});
  }
  const db = getDb();
  const currentUser = req.user!;
  let currentPrefs: Record<string, unknown> = {};
  try {
    currentPrefs = JSON.parse(currentUser.preferences_json || '{}') as Record<string, unknown>;
  } catch {
    currentPrefs = {};
  }
  const mergedPrefs = {...currentPrefs, adminPlanCode: parsed.data.planCode};
  const nowIso = new Date().toISOString();
  db.prepare(
    'UPDATE users SET onboarding_completed = 1, preferences_json = ?, updated_at = ? WHERE id = ?'
  ).run(JSON.stringify(mergedPrefs), nowIso, currentUser.id);

  const updatedUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(currentUser.id) as unknown as UserRow;
  const entitlement = resolveUserEntitlement(updatedUser);
  writeAuditLog(
    updatedUser.id,
    'ADMIN_PLAN_SWITCHED',
    'users',
    updatedUser.id,
    `Switched admin free access plan to ${parsed.data.planCode}`
  );
  res.json({
    ok: true,
    user: sanitizeUserForClient(updatedUser),
    entitlement,
  });
});

adminRouter.get('/security-status', (req: AuthedRequest, res) => {
  const db = getDb();
  const hasEnvPasscode = cleanSecretValue(process.env.ADMIN_PASSCODE).length > 0;
  const cred = db
    .prepare('SELECT id FROM admin_credentials WHERE user_id = ?')
    .get(req.user!.id) as {id: string} | undefined;
  res.json({
    adminEmail: req.user!.email,
    role: req.user!.role,
    hasEnvPasscode,
    hasDbSecret: Boolean(cred),
    mfaEnabled: false,
  });
});

adminRouter.post('/credentials', async (req: AuthedRequest, res) => {
  if (req.user!.role !== 'super_admin') {
    return res.status(403).json({error: 'FORBIDDEN', message: 'Only Super Admin may update access credentials.'});
  }
  const schema = z.object({
    currentSecret: z.string().min(1, 'Current admin secret or password is required.'),
    newEmail: z.string().email().optional(),
    newSecret: z.string().min(8, 'New admin secret must be at least 8 characters.').max(128).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'INVALID_INPUT',
      message: parsed.error.issues[0]?.message || 'Check your inputs.',
    });
  }

  const db = getDb();
  const cred = db
    .prepare('SELECT * FROM admin_credentials WHERE user_id = ?')
    .get(req.user!.id) as {id: string; password_hash: string} | undefined;

  const envPasscode = cleanSecretValue(process.env.ADMIN_PASSCODE);
  const matchesEnv = Boolean(
    envPasscode && timingSafeStringEqual(parsed.data.currentSecret, envPasscode)
  );
  const matchesDb = cred
    ? await verifyPassword(parsed.data.currentSecret, cred.password_hash)
    : false;

  if (!matchesEnv && !matchesDb) {
    return res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Current secret or password did not match.',
    });
  }

  const now = new Date().toISOString();
  let updatedEmail = req.user!.email;

  if (parsed.data.newEmail) {
    const cleanEmail = parsed.data.newEmail.trim();
    const norm = normalizeEmail(cleanEmail);
    const conflict = db
      .prepare('SELECT id FROM users WHERE normalized_email = ? AND id != ?')
      .get(norm, req.user!.id) as {id: string} | undefined;
    if (conflict) {
      return res.status(409).json({
        error: 'EMAIL_IN_USE',
        message: 'Another account already uses that email address.',
      });
    }
    db.prepare('UPDATE users SET email = ?, normalized_email = ?, updated_at = ? WHERE id = ?').run(
      cleanEmail,
      norm,
      now,
      req.user!.id
    );
    updatedEmail = cleanEmail;
  }

  if (parsed.data.newSecret) {
    const nextHash = await hashPassword(parsed.data.newSecret);
    if (cred) {
      db.prepare(
        "UPDATE admin_credentials SET password_hash = ?, totp_secret = '', totp_enabled = 0, updated_at = ? WHERE user_id = ?"
      ).run(nextHash, now, req.user!.id);
    } else {
      db.prepare(
        "INSERT INTO admin_credentials (id, user_id, password_hash, totp_secret, totp_enabled, created_at, updated_at) VALUES (?, ?, ?, '', 0, ?, ?)"
      ).run(generateId('acrd'), req.user!.id, nextHash, now, now);
    }
  }

  writeAuditLog(req.user!.id, 'ADMIN_CREDENTIALS_UPDATED', 'admin_credentials', req.user!.id, 'Admin secret/email updated');
  res.json({ok: true, email: updatedEmail});
});

adminRouter.get('/overview', async (_req, res) => {
  const db = getDb();
  const nowIso = new Date().toISOString();

  const totalUsers = (db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'customer'").get() as {c: number}).c;
  const activeTrials = (
    db.prepare('SELECT COUNT(*) as c FROM trial_identities WHERE trial_end_at > ? AND converted_at IS NULL').get(nowIso) as {c: number}
  ).c;
  const expiredTrials = (
    db.prepare('SELECT COUNT(*) as c FROM trial_identities WHERE trial_end_at <= ? AND converted_at IS NULL').get(nowIso) as {c: number}
  ).c;
  const convertedTrials = (
    db.prepare('SELECT COUNT(*) as c FROM trial_identities WHERE converted_at IS NOT NULL').get() as {c: number}
  ).c;

  const activeSubs = db
    .prepare("SELECT plan_code, billing_interval, contracted_usd_cents, status FROM subscriptions WHERE end_at > ? AND status IN ('active_subscription', 'cancellation_scheduled')")
    .all(nowIso) as Array<{plan_code: string; billing_interval: string; contracted_usd_cents: number; status: string}>;

  const plusCount = activeSubs.filter((s) => s.plan_code === 'plus').length;
  const proCount = activeSubs.filter((s) => s.plan_code === 'pro').length;
  const mrrUsdCents = activeSubs.reduce((sum, s) => {
    return sum + (s.billing_interval === 'annual' ? Math.round(s.contracted_usd_cents / 12) : s.contracted_usd_cents);
  }, 0);

  const ghsSummary = db
    .prepare("SELECT COALESCE(SUM(payable_ghs), 0) as gross_ghs, COALESCE(SUM(provider_fee_pesewas), 0) as fees_pesewas, COUNT(*) as cnt FROM payment_orders WHERE status = 'verified'")
    .get() as {gross_ghs: number; fees_pesewas: number; cnt: number};
  const refundSummary = db
    .prepare("SELECT COALESCE(SUM(payable_ghs), 0) as refunded_ghs, COUNT(*) as cnt FROM payment_orders WHERE status = 'refunded'")
    .get() as {refunded_ghs: number; cnt: number};

  const aiUsage = db
    .prepare("SELECT COUNT(*) as reqs, COALESCE(SUM(tokens_used), 0) as tokens FROM ai_credit_ledger WHERE delta < 0 AND status = 'committed'")
    .get() as {reqs: number; tokens: number};

  const rate = await getLatestApprovedExchangeRate();

  res.json({
    metrics: {
      totalUsers,
      activeTrials,
      expiredTrials,
      convertedTrials,
      trialConversionRatePct:
        activeTrials + expiredTrials + convertedTrials > 0
          ? Number(((convertedTrials / (activeTrials + expiredTrials + convertedTrials)) * 100).toFixed(1))
          : 0,
      plusSubscribers: plusCount,
      proSubscribers: proCount,
      activeSubscriptions: activeSubs.length,
      // USD normalized recurring revenue
      mrrUsdDollars: Number((mrrUsdCents / 100).toFixed(2)),
      arrUsdDollars: Number(((mrrUsdCents * 12) / 100).toFixed(2)),
      // GHS actual collected revenue (strictly separated from USD reporting!)
      grossCollectedGhs: Number(ghsSummary.gross_ghs.toFixed(2)),
      paystackFeesGhs: Number((ghsSummary.fees_pesewas / 100).toFixed(2)),
      refundedGhs: Number(refundSummary.refunded_ghs.toFixed(2)),
      netCollectedGhs: Number(
        (ghsSummary.gross_ghs - ghsSummary.fees_pesewas / 100 - refundSummary.refunded_ghs).toFixed(2)
      ),
      verifiedTransactionsCount: ghsSummary.cnt,
      refundedTransactionsCount: refundSummary.cnt,
      aiRequestsCount: aiUsage.reqs,
      aiTokensConsumed: aiUsage.tokens,
    },
    exchangeRate: rate,
    infrastructure: {
      runtime: 'Express + SQLite (Cloudflare Workers + D1 compatible)',
      freeTierNote:
        'Cloudflare D1 / Workers live quota telemetry is read from wrangler/Cloudflare Dashboard upon production deployment.',
    },
  });
});

// Users & Trials (metadata only — never exposing private task/idea/journal contents)
adminRouter.get('/users', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT u.id, u.email, u.display_name, u.role, u.is_suspended, u.created_at,
        t.trial_start_at, t.trial_end_at, t.converted_at,
        (SELECT plan_code FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.end_at DESC LIMIT 1) as sub_plan,
        (SELECT status FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.end_at DESC LIMIT 1) as sub_status,
        (SELECT end_at FROM subscriptions s WHERE s.user_id = u.id ORDER BY s.end_at DESC LIMIT 1) as sub_end_at
      FROM users u
      LEFT JOIN trial_identities t ON t.user_id = u.id
      GROUP BY u.id
      ORDER BY u.created_at DESC
      LIMIT 200
    `)
    .all();
  res.json({users: rows});
});

adminRouter.post('/users/:id/suspend', (req: AuthedRequest, res) => {
  const db = getDb();
  const suspend = Boolean(req.body?.suspend);
  const reason = String(req.body?.reason || 'Administrative review');
  db.prepare('UPDATE users SET is_suspended = ?, updated_at = ? WHERE id = ?').run(
    suspend ? 1 : 0,
    new Date().toISOString(),
    req.params.id
  );
  writeAuditLog(req.user!.id, suspend ? 'USER_SUSPENDED' : 'USER_RESTORED', 'users', req.params.id, reason);
  res.json({ok: true});
});

adminRouter.post('/users/:id/extend-trial', (req: AuthedRequest, res) => {
  const hours = Math.min(336, Math.max(1, Number(req.body?.hours || 48)));
  const reason = String(req.body?.reason || 'Promotional support extension');
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM trial_identities WHERE user_id = ? LIMIT 1')
    .get(req.params.id) as {trial_end_at: string} | undefined;
  if (!row) return res.status(404).json({error: 'TRIAL_NOT_FOUND'});
  const base = Math.max(Date.now(), new Date(row.trial_end_at).getTime());
  const nextEnd = new Date(base + hours * 3600 * 1000).toISOString();
  db.prepare('UPDATE trial_identities SET trial_end_at = ? WHERE user_id = ?').run(
    nextEnd,
    req.params.id
  );
  writeAuditLog(req.user!.id, 'TRIAL_EXTENDED', 'trial_identities', req.params.id, reason, {
    hours,
    nextEnd,
  });
  res.json({ok: true, nextEnd});
});

// Subscription Plans (USD cents only — never fixed GHS!)
adminRouter.get('/plans', (_req, res) => {
  res.json({plans: getActivePlans()});
});

adminRouter.patch('/plans/:id', (req: AuthedRequest, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const current = db.prepare('SELECT * FROM plans WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!current) return res.status(404).json({error: 'NOT_FOUND'});

  db.prepare(`
    UPDATE plans SET
      name = ?, usd_monthly_cents = ?, usd_annual_cents = ?,
      project_limit = ?, goal_limit = ?, habit_limit = ?,
      storage_limit_mb = ?, ai_credits_allocation = ?, version = version + 1
    WHERE id = ?
  `).run(
    String(d.name ?? current.name),
    Number(d.usdMonthlyCents ?? current.usd_monthly_cents),
    Number(d.usdAnnualCents ?? current.usd_annual_cents),
    d.projectLimit !== undefined ? d.projectLimit : (current.project_limit as number | null),
    d.goalLimit !== undefined ? d.goalLimit : (current.goal_limit as number | null),
    d.habitLimit !== undefined ? d.habitLimit : (current.habit_limit as number | null),
    Number(d.storageLimitMb ?? current.storage_limit_mb),
    Number(d.aiCreditsAllocation ?? current.ai_credits_allocation),
    req.params.id
  );

  writeAuditLog(req.user!.id, 'PLAN_UPDATED', 'plans', req.params.id, 'USD pricing/limits update', d);
  res.json({ok: true});
});

// Exchange Rate Management
adminRouter.get('/exchange-rate', async (_req, res) => {
  const db = getDb();
  const current = await getLatestApprovedExchangeRate();
  const history = db
    .prepare('SELECT * FROM exchange_rates ORDER BY fetched_at DESC LIMIT 30')
    .all();
  const failures = db
    .prepare('SELECT * FROM exchange_rate_failures ORDER BY occurred_at DESC LIMIT 20')
    .all();
  res.json({
    current,
    history,
    failures,
    maxAgeHours: getSystemSetting('max_exchange_rate_age_hours', 48),
    quotationValidityMinutes: getSystemSetting('quotation_validity_minutes', 15),
  });
});

adminRouter.post('/exchange-rate/refresh', async (req: AuthedRequest, res) => {
  const rate = await refreshUsdToGhsRate(true);
  writeAuditLog(req.user!.id, 'EXCHANGE_RATE_REFRESHED', 'exchange_rates', rate?.id || 'none');
  res.json({rate});
});

adminRouter.post('/exchange-rate/override', (req: AuthedRequest, res) => {
  const schema = z.object({
    rate: z.number().positive(),
    source: z.string().min(2).max(160),
    reason: z.string().min(4).max(300),
    validHours: z.number().int().min(1).max(72).default(24),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const override = setEmergencyExchangeRateOverride({
    adminUserId: req.user!.id,
    ...parsed.data,
  });
  res.json({rate: override});
});

// Orders & Refunds
adminRouter.get('/orders', (_req, res) => {
  const db = getDb();
  const orders = db
    .prepare(`
      SELECT o.*, u.email as user_email
      FROM payment_orders o
      JOIN users u ON u.id = o.user_id
      ORDER BY o.created_at DESC LIMIT 100
    `)
    .all();
  res.json({orders});
});

adminRouter.post('/orders/:id/refund', (req: AuthedRequest, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({error: 'REASON_REQUIRED'});
  try {
    refundPaidOrderAdmin({adminUserId: req.user!.id, orderId: req.params.id, reason});
    res.json({ok: true});
  } catch (err) {
    res.status(400).json({error: 'REFUND_FAILED', message: err instanceof Error ? err.message : 'Error'});
  }
});

// AI Settings & Governance
adminRouter.get('/ai-settings', (_req, res) => {
  res.json({
    ai_enabled: getSystemSetting('ai_enabled', true),
    ai_emergency_shutdown: getSystemSetting('ai_emergency_shutdown', false),
    ai_mode: getSystemSetting('ai_mode', 'multi_llm_free'),
    ai_model: getSystemSetting('ai_model', 'gemini-4-hydrogen'),
    ai_free_only: getSystemSetting('ai_free_only', true),
    ai_paid_fallback_enabled: getSystemSetting('ai_paid_fallback_enabled', false),
    ai_monthly_paid_budget_usd: getSystemSetting('ai_monthly_paid_budget_usd', 0),
    ai_daily_global_request_cap: getSystemSetting('ai_daily_global_request_cap', 5000),
    ai_daily_user_limit: getSystemSetting('ai_daily_user_limit', 25),
    ai_trial_allowed: getSystemSetting('ai_trial_allowed', true),
    ai_credit_costs: getSystemSetting('ai_credit_costs', {}),
    ai_contextual_mode_enabled: getSystemSetting('ai_contextual_mode_enabled', false),
  });
});

adminRouter.patch('/ai-settings', (req: AuthedRequest, res) => {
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
    if (req.body[k] !== undefined) {
      setSystemSetting(k, req.body[k]);
    }
  }
  writeAuditLog(req.user!.id, 'AI_SETTINGS_UPDATED', 'system_settings', 'ai', 'Admin configuration', req.body);
  res.json({ok: true});
});

// Multi-LLM Super Admin AI Control Center
adminRouter.get('/ai/overview', async (req, res) => {
  const periodParam = String(req.query.period || 'daily');
  const period =
    periodParam === 'weekly' || periodParam === 'monthly' ? periodParam : 'daily';
  const db = getDb();
  const store = createSqliteAiStore(db);
  const env = buildNodeAiRuntimeEnv();

  const data = await getAiControlCenterOverview({
    sql: {
      async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        return db.prepare(sql).all(...(params as Array<string | number | null>)) as T[];
      },
      async first<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        return (db.prepare(sql).get(...(params as Array<string | number | null>)) as T) ?? null;
      },
    },
    store,
    env,
    period,
  });
  res.json(data);
});

adminRouter.patch('/ai/providers/:id', async (req: AuthedRequest, res) => {
  const providerId = req.params.id as AiProviderId;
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
  const existing = await store.getProvider(providerId);
  if (!existing) return res.status(404).json({error: 'PROVIDER_NOT_FOUND'});

  await store.updateProvider(providerId, parsed.data);
  await store.writeConfigAuditLog({
    actorUserId: req.user!.id,
    action: 'AI_PROVIDER_UPDATED',
    targetType: 'ai_provider',
    targetId: providerId,
    reason: 'Admin provider configuration update',
    changes: parsed.data,
  });
  writeAuditLog(req.user!.id, 'AI_PROVIDER_UPDATED', 'ai_providers', providerId, 'Admin update', parsed.data);
  res.json({ok: true});
});

adminRouter.post('/ai/providers/:id/test', async (req: AuthedRequest, res) => {
  const providerId = req.params.id as AiProviderId;
  const store = createSqliteAiStore();
  const env = buildNodeAiRuntimeEnv();
  const provider = await store.getProvider(providerId);
  if (!provider) return res.status(404).json({error: 'PROVIDER_NOT_FOUND'});

  const result = await runProviderHealthCheckWithSelfHeal({providerId, store, env});
  await store.writeConfigAuditLog({
    actorUserId: req.user!.id,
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
  res.json(result);
});

adminRouter.post('/ai/providers/:id/reset-breaker', async (req: AuthedRequest, res) => {
  const providerId = req.params.id as AiProviderId;
  const store = createSqliteAiStore();
  const breaker = await resetCircuitBreaker(store, providerId);
  await store.writeConfigAuditLog({
    actorUserId: req.user!.id,
    action: 'AI_BREAKER_RESET',
    targetType: 'ai_circuit_breaker',
    targetId: providerId,
    reason: 'Manual circuit breaker reset',
    changes: {state: breaker.state},
  });
  res.json({ok: true, breaker});
});

adminRouter.post('/ai/models', async (req: AuthedRequest, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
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
    actorUserId: req.user!.id,
    action: 'AI_MODEL_CREATED',
    targetType: 'ai_model',
    targetId: id,
    reason: parsed.data.modelId,
    changes: parsed.data,
  });
  res.status(201).json({ok: true, id});
});

adminRouter.patch('/ai/models/:id', async (req: AuthedRequest, res) => {
  const schema = z.object({
    isEnabled: z.boolean().optional(),
    routingPriority: z.number().int().min(1).max(99).optional(),
    maxOutputTokens: z.number().int().min(128).max(8192).optional(),
    rpmLimit: z.number().int().min(1).max(10000).optional(),
    tpmLimit: z.number().int().min(500).max(10000000).optional(),
    isFreeTier: z.boolean().optional(),
    isCommercialUseAllowed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
  await store.updateModel(req.params.id, parsed.data);
  await store.writeConfigAuditLog({
    actorUserId: req.user!.id,
    action: 'AI_MODEL_UPDATED',
    targetType: 'ai_model',
    targetId: req.params.id,
    reason: 'Model registry update',
    changes: parsed.data,
  });
  res.json({ok: true});
});

adminRouter.patch('/ai/privacy/:providerId', async (req: AuthedRequest, res) => {
  const providerId = req.params.providerId as AiProviderId;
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
  const patch: Record<string, unknown> = {...parsed.data};
  if (parsed.data.isReviewedApproved !== undefined) {
    patch.reviewedBy = req.user!.email;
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
    actorUserId: req.user!.id,
    action: 'AI_PRIVACY_POLICY_UPDATED',
    targetType: 'ai_privacy_policy',
    targetId: providerId,
    reason: 'Admin privacy policy update',
    changes: parsed.data,
  });
  res.json({ok: true});
});

adminRouter.patch('/ai/feature-routes/:operationType', async (req: AuthedRequest, res) => {
  const op = req.params.operationType as AiOperationType;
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
  const existing = await store.getFeatureRoute(op);
  if (!existing) return res.status(404).json({error: 'ROUTE_NOT_FOUND'});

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
    actorUserId: req.user!.id,
    action: 'AI_FEATURE_ROUTE_UPDATED',
    targetType: 'ai_feature_route',
    targetId: op,
    reason: 'Feature routing update',
    changes: parsed.data,
  });
  res.json({ok: true});
});

adminRouter.post('/ai/emergency', async (req: AuthedRequest, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
  const {reason = 'Emergency governance action', ...settings} = parsed.data;
  for (const [k, v] of Object.entries(settings)) {
    if (v !== undefined) {
      setSystemSetting(k, v);
    }
  }
  await store.writeConfigAuditLog({
    actorUserId: req.user!.id,
    action: 'AI_EMERGENCY_CONTROLS_UPDATED',
    targetType: 'system_settings',
    targetId: 'ai_emergency',
    reason,
    changes: settings,
  });
  writeAuditLog(req.user!.id, 'AI_EMERGENCY_CONTROLS_UPDATED', 'system_settings', 'ai', reason, settings);
  res.json({ok: true});
});

adminRouter.post('/ai/credits/grant', async (req: AuthedRequest, res) => {
  const schema = z.object({
    userId: z.string().min(3).max(80),
    bucket: z.enum(['monthly', 'promotional', 'purchased']).default('promotional'),
    amount: z.number().int().min(1).max(5000),
    expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
    reason: z.string().min(2).max(200).default('Admin AI credit allocation'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const store = createSqliteAiStore();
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
    actorUserId: req.user!.id,
    action: 'AI_CREDITS_GRANTED',
    targetType: 'users',
    targetId: parsed.data.userId,
    reason: parsed.data.reason,
    changes: {amount: parsed.data.amount, bucket: parsed.data.bucket},
  });
  res.json({ok: true});
});

// Coupons
adminRouter.get('/coupons', (_req, res) => {
  const db = getDb();
  res.json({coupons: db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').all()});
});

adminRouter.post('/coupons', (req: AuthedRequest, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'INVALID_INPUT',
      message: parsed.error.issues[0]?.message || 'Check your coupon details.',
    });
  }
  const d = parsed.data;
  if (d.discountType === 'percent' && d.discountValue > 100) {
    return res.status(400).json({
      error: 'INVALID_DISCOUNT',
      message: 'Percentage discount cannot exceed 100%.',
    });
  }
  const normalizedCode = d.code.trim().toUpperCase();
  const db = getDb();
  const existingCode = db.prepare('SELECT id FROM coupons WHERE code = ?').get(normalizedCode) as
    | {id: string}
    | undefined;
  if (existingCode) {
    return res.status(409).json({
      error: 'COUPON_EXISTS',
      message: `Coupon code ${normalizedCode} already exists.`,
    });
  }

  const id = generateId('cpn');
  db.prepare(`
    INSERT INTO coupons (
      id, code, discount_type, discount_value, plan_restriction,
      first_payment_only, max_redemptions, per_user_limit, expires_at, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
  );
  const coupon = db.prepare('SELECT * FROM coupons WHERE id = ?').get(id);
  writeAuditLog(req.user!.id, 'COUPON_CREATED', 'coupons', id, normalizedCode);
  res.status(201).json({ok: true, id, coupon});
});

adminRouter.patch('/coupons/:id', (req: AuthedRequest, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'INVALID_INPUT',
      message: parsed.error.issues[0]?.message || 'Invalid coupon update payload.',
    });
  }

  const db = getDb();
  const existing = db.prepare('SELECT * FROM coupons WHERE id = ?').get(req.params.id) as
    | {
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
      }
    | undefined;
  if (!existing) {
    return res.status(404).json({error: 'NOT_FOUND', message: 'Coupon not found.'});
  }

  const u = parsed.data;
  const nextCode = u.code !== undefined ? u.code.trim().toUpperCase() : existing.code;
  const nextType = u.discountType ?? existing.discount_type;
  const nextValue = u.discountValue ?? existing.discount_value;

  if (nextType === 'percent' && nextValue > 100) {
    return res.status(400).json({
      error: 'INVALID_DISCOUNT',
      message: 'Percentage discount cannot exceed 100%.',
    });
  }

  if (nextCode !== existing.code) {
    const conflict = db
      .prepare('SELECT id FROM coupons WHERE code = ? AND id != ?')
      .get(nextCode, req.params.id) as {id: string} | undefined;
    if (conflict) {
      return res.status(409).json({
        error: 'COUPON_EXISTS',
        message: `Coupon code ${nextCode} already exists.`,
      });
    }
  }

  const nextPlan =
    u.planRestriction !== undefined ? u.planRestriction : existing.plan_restriction;
  const nextFirstOnly =
    u.firstPaymentOnly !== undefined ? (u.firstPaymentOnly ? 1 : 0) : existing.first_payment_only;
  const nextMaxRedemptions =
    u.maxRedemptions !== undefined ? u.maxRedemptions : existing.max_redemptions;
  const nextPerUserLimit = u.perUserLimit ?? existing.per_user_limit;
  const nextExpiresAt =
    u.expiresAt !== undefined ? (u.expiresAt ? u.expiresAt.trim() || null : null) : existing.expires_at;
  const nextIsActive = u.isActive !== undefined ? (u.isActive ? 1 : 0) : existing.is_active;

  db.prepare(`
    UPDATE coupons SET
      code = ?, discount_type = ?, discount_value = ?, plan_restriction = ?,
      first_payment_only = ?, max_redemptions = ?, per_user_limit = ?,
      expires_at = ?, is_active = ?
    WHERE id = ?
  `).run(
    nextCode,
    nextType,
    nextValue,
    nextPlan,
    nextFirstOnly,
    nextMaxRedemptions,
    nextPerUserLimit,
    nextExpiresAt,
    nextIsActive,
    req.params.id
  );

  const coupon = db.prepare('SELECT * FROM coupons WHERE id = ?').get(req.params.id);
  const action =
    u.isActive !== undefined && Object.keys(u).length === 1
      ? u.isActive
        ? 'COUPON_RESUMED'
        : 'COUPON_STOPPED'
      : 'COUPON_UPDATED';
  writeAuditLog(req.user!.id, action, 'coupons', req.params.id, nextCode, u);
  res.json({ok: true, coupon});
});

adminRouter.delete('/coupons/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT id, code FROM coupons WHERE id = ?').get(req.params.id) as
    | {id: string; code: string}
    | undefined;
  if (!existing) {
    return res.status(404).json({error: 'NOT_FOUND', message: 'Coupon not found.'});
  }
  db.prepare('DELETE FROM coupons WHERE id = ?').run(req.params.id);
  writeAuditLog(req.user!.id, 'COUPON_DELETED', 'coupons', req.params.id, existing.code);
  res.json({ok: true});
});

// CMS Content Management
adminRouter.get('/cms', (_req, res) => {
  const db = getDb();
  res.json({
    sections: db.prepare('SELECT * FROM cms_content').all(),
    posts: db.prepare('SELECT * FROM blog_posts ORDER BY updated_at DESC').all(),
  });
});

adminRouter.put('/cms/:key', (req: AuthedRequest, res) => {
  const schema = z.object({
    title: z.string().min(1).max(200),
    bodyHtml: z.string().min(1).max(20000),
    status: z.enum(['draft', 'published']).default('published'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  db.prepare(`
    INSERT INTO cms_content (key, title, body_html, status, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      title = excluded.title, body_html = excluded.body_html,
      status = excluded.status, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).run(
    req.params.key,
    parsed.data.title,
    sanitizeRichHtml(parsed.data.bodyHtml),
    parsed.data.status,
    req.user!.id,
    new Date().toISOString()
  );
  writeAuditLog(req.user!.id, 'CMS_UPDATED', 'cms_content', req.params.key);
  res.json({ok: true});
});

// Support Tickets Desk
adminRouter.get('/support', (_req, res) => {
  const db = getDb();
  const tickets = db
    .prepare(`
      SELECT t.*, u.email as user_email
      FROM support_tickets t
      JOIN users u ON u.id = t.user_id
      ORDER BY t.updated_at DESC
    `)
    .all();
  res.json({tickets});
});

adminRouter.post('/support/:id/reply', (req: AuthedRequest, res) => {
  const body = String(req.body?.body || '').trim();
  const status = String(req.body?.status || 'in_progress');
  if (!body) return res.status(400).json({error: 'BODY_REQUIRED'});
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO support_messages (id, ticket_id, sender_user_id, sender_role, body, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(generateId('msg'), req.params.id, req.user!.id, req.user!.role, body, now);
  db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(
    status,
    now,
    req.params.id
  );
  res.json({ok: true});
});

// Audit Logs
adminRouter.get('/audit-logs', (_req, res) => {
  const db = getDb();
  res.json({
    logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all(),
  });
});
