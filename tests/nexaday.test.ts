import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {calculateGhsFromUsdCents} from '../shared/types.ts';
import {computeDailyFocusStreak} from '../src/pages/app/DashboardPage.tsx';
import {computeHabitStreak} from '../src/pages/app/ProjectsGoalsHabitsPages.tsx';
import {
  cleanSecretValue,
  createSignedOAuthState,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  renderOAuthCallbackHtml,
  sanitizeRichHtml,
  signOfflineEntitlement,
  timingSafeStringEqual,
  verifyOfflineEntitlement,
  verifyPassword,
  verifySignedOAuthState,
  verifyTotpCode,
} from '../server/security.ts';

let tempDbPath = '';

beforeAll(() => {
  tempDbPath = path.join(os.tmpdir(), `nexaday-test-${Date.now()}.sqlite`);
  process.env.SQLITE_PATH = tempDbPath;
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_nexaday_verification_secret';
});

afterAll(() => {
  try {
    if (tempDbPath && fs.existsSync(tempDbPath)) {
      fs.rmSync(tempDbPath, {force: true});
    }
  } catch {
    // ignore cleanup lock
  }
});

describe('USD-to-GHS Decimal Calculation', () => {
  it('converts $5 monthly and $10 monthly to exact pesewas without floating drift', () => {
    const plus = calculateGhsFromUsdCents(500, 15.25, 0);
    expect(plus.finalUsdCents).toBe(500);
    expect(plus.finalUsdDollars).toBe(5);
    expect(plus.paystackPesewas).toBe(7625);
    expect(plus.payableGhs).toBe(76.25);

    const pro = calculateGhsFromUsdCents(1000, 14.87, 200);
    expect(pro.finalUsdCents).toBe(800);
    expect(pro.paystackPesewas).toBe(11896);
    expect(pro.payableGhs).toBe(118.96);
  });

  it('caps discount at base USD amount so final payable never goes negative', () => {
    const res = calculateGhsFromUsdCents(500, 15.0, 9999);
    expect(res.finalUsdCents).toBe(0);
    expect(res.paystackPesewas).toBe(0);
    expect(res.payableGhs).toBe(0);
  });
});

describe('Security, Password Scrypt, TOTP MFA & HTML Sanitization', () => {
  it('hashes and verifies passwords with scrypt timing-safe check', async () => {
    const hash = await hashPassword('NexaDay!Strong2026');
    expect(hash.startsWith('scrypt:')).toBe(true);
    expect(await verifyPassword('NexaDay!Strong2026', hash)).toBe(true);
    expect(await verifyPassword('wrong-pass', hash)).toBe(false);
  });

  it('generates and verifies RFC 6238 6-digit TOTP MFA codes', () => {
    const secret = generateTotpSecret();
    const code = generateTotpCode(secret);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, '000000')).toBe(false);
  });

  it('strips dangerous scripts, event handlers, and javascript: links from notes HTML', () => {
    const dirty =
      '<p onclick="alert(1)">Hello</p><script>evil()</script><a href="javascript:steal()">click</a><a href="https://nexaday.app">safe</a>';
    const clean = sanitizeRichHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<p>Hello</p>');
    expect(clean).toContain('href="https://nexaday.app"');
  });

  it('signs and verifies short-lived offline entitlement tokens', () => {
    const tok = signOfflineEntitlement({
      userId: 'usr_1',
      planCode: 'trial',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    const decoded = verifyOfflineEntitlement(tok);
    expect(decoded?.userId).toBe('usr_1');
    expect(verifyOfflineEntitlement(`${tok}tamper`)).toBeNull();
  });

  it('creates and verifies HMAC-signed OAuth state tokens and rejects tampering or expiry', () => {
    const validState = createSignedOAuthState(60_000);
    expect(verifySignedOAuthState(validState)).toBe(true);
    expect(verifySignedOAuthState(`${validState}x`)).toBe(false);
    const expiredState = createSignedOAuthState(-1000);
    expect(verifySignedOAuthState(expiredState)).toBe(false);
  });

  it('hashes passwords via Worker PBKDF2-SHA256 and verifies OAuth state across isolates', async () => {
    const cfSec = await import('../cloudflare/lib/security.ts');
    const pbkdf2Hash = await cfSec.hashPassword('Pass1234');
    expect(pbkdf2Hash.startsWith('pbkdf2:100000:')).toBe(true);
    expect(await cfSec.verifyPassword('Pass1234', pbkdf2Hash)).toBe(true);
    expect(await cfSec.verifyPassword('Wrong123', pbkdf2Hash)).toBe(false);

    const mockEnv = {GOOGLE_CLIENT_SECRET: 'test-client-secret-value'} as any;
    const state = cfSec.createSignedOAuthState(mockEnv);
    expect(cfSec.verifySignedOAuthState(state, mockEnv)).toBe(true);
    expect(cfSec.verifySignedOAuthState(`${state}tamper`, mockEnv)).toBe(false);
  });

  it('cleans accidental quotes/whitespace from secrets and compares strings in timing-safe manner', async () => {
    const cfSec = await import('../cloudflare/lib/security.ts');
    expect(cleanSecretValue('  "my-secret-value"  ')).toBe('my-secret-value');
    expect(cfSec.cleanSecretValue(" 'abc_123' ")).toBe('abc_123');

    expect(timingSafeStringEqual('SuperSecret#1', 'SuperSecret#1')).toBe(true);
    expect(timingSafeStringEqual('SuperSecret#1', 'SuperSecret#2')).toBe(false);
    expect(cfSec.timingSafeStringEqual('EdgeSecret', 'EdgeSecret')).toBe(true);
    expect(cfSec.timingSafeStringEqual('EdgeSecret', 'Wrong')).toBe(false);

    const html = renderOAuthCallbackHtml({
      ok: false,
      error: 'oauth_token_failed',
      message: 'Google redirect URI mismatch for https://example.com/api/auth/google/callback',
    });
    expect(html).toContain('&reason=');
    expect(html).toContain('redirect URI mismatch');
  });
});

describe('Habit Streak Calculation', () => {
  it('preserves streak when today is not yet checked off and respects weekday schedule', () => {
    const streak = computeHabitStreak(
      {
        id: 'h1',
        userId: 'u1',
        title: 'Read',
        category: 'Study',
        scheduleType: 'weekdays',
        scheduledDays: [1, 2, 3, 4, 5],
        weeklyTarget: 5,
        reminderTime: null,
        isPaused: false,
        isArchived: false,
        // 2026-11-25 is Wednesday; Tue 24 & Mon 23 & Fri 20 completed (Sat 21 & Sun 22 skipped as weekend)
        completedDates: ['2026-11-20', '2026-11-23', '2026-11-24'],
        revision: 1,
        deletedAt: null,
        createdAt: '2026-11-01T00:00:00Z',
        updatedAt: '2026-11-24T00:00:00Z',
      },
      '2026-11-25'
    );
    expect(streak).toBe(3);
  });
});

describe('Daily Focus Streak Calculation', () => {
  it('counts consecutive completed days including today and preserves streak until yesterday if today is pending', () => {
    expect(computeDailyFocusStreak([], '2026-11-26')).toBe(0);

    // Streak ending today (26, 25, 24) with gap before (22)
    expect(
      computeDailyFocusStreak(
        [
          {date: '2026-11-26', text: 'Ship release', completedAt: '2026-11-26T10:00:00Z'},
          {date: '2026-11-25', text: 'Write tests', completedAt: '2026-11-25T10:00:00Z'},
          {date: '2026-11-24', text: 'Plan sprint', completedAt: '2026-11-24T10:00:00Z'},
          {date: '2026-11-22', text: 'Earlier goal', completedAt: '2026-11-22T10:00:00Z'},
        ],
        '2026-11-26'
      )
    ).toBe(3);

    // Today not completed yet, yesterday & day before completed -> streak is 2
    expect(
      computeDailyFocusStreak(
        [
          {date: '2026-11-25', text: 'Write tests', completedAt: '2026-11-25T10:00:00Z'},
          {date: '2026-11-24', text: 'Plan sprint', completedAt: '2026-11-24T10:00:00Z'},
        ],
        '2026-11-26'
      )
    ).toBe(2);

    // Neither today nor yesterday completed -> streak broken (0)
    expect(
      computeDailyFocusStreak(
        [{date: '2026-11-24', text: 'Old goal', completedAt: '2026-11-24T10:00:00Z'}],
        '2026-11-26'
      )
    ).toBe(0);
  });
});

describe('Trial Entitlement Lifecycle, Anti-Reset Protection & Paystack Webhook Verification', () => {
  it('activates 168-hour trial on registration, enforces lock on expiry, and activates paid plan preserving trial days', async () => {
    const {getDb} = await import('../server/db.ts');
    const {ensureInitialTrialForUser, getPlanByCode, normalizeEmail, resolveUserEntitlement} =
      await import('../server/entitlements.ts');
    const {activatePaidSubscriptionForOrder, processPaystackWebhook} = await import(
      '../server/billing.ts'
    );

    const db = getDb();
    expect(normalizeEmail('Jane.Doe+promo@gmail.com')).toBe('janedoe@gmail.com');

    const userId = 'usr_test_ent_1';
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, created_at, updated_at)
      VALUES (?, 'Jane.Doe+1@gmail.com', 'janedoe@gmail.com', 'Jane Doe', 'customer', ?, ?)
    `).run(userId, now, now);

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    const trialRes = ensureInitialTrialForUser(userRow);
    expect(trialRes.activated).toBe(true);

    // Calling again for same normalized email must NOT grant a second trial
    const dupTrial = ensureInitialTrialForUser(userRow);
    expect(dupTrial.activated).toBe(false);

    const entActive = resolveUserEntitlement(userRow);
    expect(entActive.accessState).toBe('trial_active');
    expect(entActive.hasProductivityAccess).toBe(true);
    expect(entActive.aiCreditsBalance).toBe(10);

    // Simulate trial expiration in DB -> strict application lock
    const pastIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    db.prepare('UPDATE trial_identities SET trial_end_at = ? WHERE user_id = ?').run(
      pastIso,
      userId
    );
    const entExpired = resolveUserEntitlement(userRow);
    expect(entExpired.accessState).toBe('trial_expired');
    expect(entExpired.hasProductivityAccess).toBe(false);
    expect(entExpired.aiCreditsBalance).toBe(0);

    // Insert exchange rate + quotation + pending order and verify Paystack HMAC-SHA512 webhook
    const plusPlan = getPlanByCode('plus')!;
    db.prepare(`
      INSERT INTO exchange_rates (id, base_currency, target_currency, rate, provider, fetched_at)
      VALUES ('fx_test', 'USD', 'GHS', 15.0, 'open.er-api.com', ?)
    `).run(now);

    db.prepare(`
      INSERT INTO payment_quotations (
        id, user_id, plan_id, plan_code, plan_version, billing_interval,
        usd_base_cents, usd_discount_cents, final_usd_cents, exchange_rate_id,
        applied_rate, rate_source, rate_timestamp, payable_ghs, paystack_pesewas,
        currency, status, expires_at, created_at
      ) VALUES (
        'qt_test', ?, ?, 'plus', 1, 'monthly',
        500, 0, 500, 'fx_test', 15.0, 'open.er-api.com', ?, 75.0, 7500,
        'GHS', 'open', '2099-01-01T00:00:00Z', ?
      )
    `).run(userId, plusPlan.id, now, now);

    db.prepare(`
      INSERT INTO payment_orders (
        id, quotation_id, user_id, idempotency_key, payment_reference,
        plan_code, billing_interval, usd_base_cents, usd_discount_cents,
        final_usd_cents, applied_rate, rate_source, payable_ghs, paystack_pesewas,
        currency, status, created_at, updated_at
      ) VALUES (
        'ord_test', 'qt_test', ?, 'idem_test_1', 'NXD-REF-100',
        'plus', 'monthly', 500, 0, 500, 15.0, 'open.er-api.com', 75.0, 7500,
        'GHS', 'pending', ?, ?
      )
    `).run(userId, now, now);

    const payloadBuf = Buffer.from(
      JSON.stringify({
        event: 'charge.success',
        data: {
          reference: 'NXD-REF-100',
          amount: 7500,
          currency: 'GHS',
          channel: 'mobile_money',
          fees: 150,
        },
      }),
      'utf8'
    );

    // Invalid signature must fail
    expect(() => processPaystackWebhook(payloadBuf, 'bad_signature')).toThrow();

    // Valid HMAC-SHA512 signature activates subscription
    const validSig = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!)
      .update(payloadBuf)
      .digest('hex');

    const whRes = processPaystackWebhook(payloadBuf, validSig);
    expect(whRes.duplicate).toBe(false);

    // Duplicate webhook replay is idempotently ignored
    const whReplay = processPaystackWebhook(payloadBuf, validSig);
    expect(whReplay.duplicate).toBe(true);

    const entPaid = resolveUserEntitlement(userRow);
    expect(entPaid.accessState).toBe('active_subscription');
    expect(entPaid.planCode).toBe('plus');
    expect(entPaid.hasProductivityAccess).toBe(true);
    expect(entPaid.aiCreditsBalance).toBeGreaterThanOrEqual(50);

    // Ensure direct order activation helper handles already-verified safely
    activatePaidSubscriptionForOrder('ord_test', 'card', 100);
  });
});

describe('Super Admin Synced Secret Login (No MFA/TOTP)', () => {
  it('allows super admin login with live ADMIN_PASSCODE without TOTP/MFA and immediately syncs passcode changes', async () => {
    const express = (await import('express')).default;
    const {adminRouter} = await import('../server/routes/admin.ts');
    const {getDb} = await import('../server/db.ts');
    const http = await import('node:http');

    process.env.ADMIN_PASSCODE = 'NexaSecret#2026';

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;

      const statusRes = await fetch(`${base}/api/admin/bootstrap-status`);
      const statusJson = (await statusRes.json()) as {
        hasSuperAdmin: boolean;
        hasEnvPasscode: boolean;
        mfaEnabled: boolean;
      };
      expect(statusJson.mfaEnabled).toBe(false);
      expect(statusJson.hasEnvPasscode).toBe(true);

      // Login using live ADMIN_PASSCODE without email or TOTP code
      const loginRes = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
        },
        body: JSON.stringify({password: 'NexaSecret#2026'}),
      });
      const loginJson = (await loginRes.json()) as {ok: boolean; token?: string; user?: {role: string}};
      expect(loginRes.status).toBe(200);
      expect(loginJson.ok).toBe(true);
      expect(loginJson.user?.role).toBe('super_admin');
      expect(Boolean(loginJson.token)).toBe(true);

      // Verify totp_enabled is 0 in DB
      const db = getDb();
      const cred = db
        .prepare("SELECT ac.totp_enabled FROM admin_credentials ac JOIN users u ON u.id = ac.user_id WHERE u.role = 'super_admin' LIMIT 1")
        .get() as {totp_enabled: number};
      expect(cred.totp_enabled).toBe(0);

      // Rotate ADMIN_PASSCODE live -> old passcode rejected (401), new passcode accepted immediately (200)
      process.env.ADMIN_PASSCODE = 'RotatedSecret#99';
      const oldTry = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
        },
        body: JSON.stringify({password: 'NexaSecret#2026'}),
      });
      const rotatedTry = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
        },
        body: JSON.stringify({password: 'RotatedSecret#99'}),
      });
      expect(oldTry.status).toBe(401);
      expect(rotatedTry.status).toBe(200);

      // Change in-DB secret using Authorization Bearer token & verify security-status
      const secStatus = await fetch(`${base}/api/admin/security-status`, {
        headers: {Authorization: `Bearer ${loginJson.token}`},
      });
      const secJson = (await secStatus.json()) as {mfaEnabled: boolean; hasEnvPasscode: boolean};
      expect(secJson.mfaEnabled).toBe(false);
      expect(secJson.hasEnvPasscode).toBe(true);

      const updateCreds = await fetch(`${base}/api/admin/credentials`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginJson.token}`,
        },
        body: JSON.stringify({
          currentSecret: 'RotatedSecret#99',
          newEmail: 'owner@nexaday.app',
          newSecret: 'DbSecretUpdated1',
        }),
      });
      expect(updateCreds.status).toBe(200);

      const dbSecretLogin = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
        },
        body: JSON.stringify({email: 'owner@nexaday.app', password: 'DbSecretUpdated1'}),
      });
      expect(dbSecretLogin.status).toBe(200);
    } finally {
      delete process.env.ADMIN_PASSCODE;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('grants admins free instant access to any selected plan at login and when switching plans', async () => {
    const express = (await import('express')).default;
    const {adminRouter} = await import('../server/routes/admin.ts');
    const {productivityRouter} = await import('../server/routes/productivity.ts');
    const {getDb} = await import('../server/db.ts');
    const {reserveAiCredits, resolveUserEntitlement} = await import('../server/entitlements.ts');
    const {generateId, generateToken, sha256Hex} = await import('../server/security.ts');

    process.env.ADMIN_PASSCODE = 'AdminPlanSecret#2026';

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/productivity', productivityRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;

      // 1. Login as admin selecting 'plus' -> instant active entitlement without Paystack payment
      const loginRes = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
        },
        body: JSON.stringify({
          password: 'AdminPlanSecret#2026',
          selectedPlan: 'plus',
        }),
      });
      const loginJson = (await loginRes.json()) as {
        ok: boolean;
        token: string;
        user: {id: string; role: string; onboardingCompleted: boolean};
        entitlement: {
          planCode: string;
          accessState: string;
          hasProductivityAccess: boolean;
          isTrial: boolean;
          offlineToken?: string;
        };
      };
      expect(loginRes.status).toBe(200);
      expect(loginJson.ok).toBe(true);
      expect(loginJson.user.onboardingCompleted).toBe(true);
      expect(loginJson.entitlement.planCode).toBe('plus');
      expect(loginJson.entitlement.hasProductivityAccess).toBe(true);
      expect(loginJson.entitlement.isTrial).toBe(false);
      expect(Boolean(loginJson.entitlement.offlineToken)).toBe(true);
      expect(verifyOfflineEntitlement(loginJson.entitlement.offlineToken!)?.planCode).toBe('plus');

      // 2. Switch active plan to 'trial' via /api/admin/active-plan and confirm persisted entitlement reflects it
      const switchRes = await fetch(`${base}/api/admin/active-plan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
          Authorization: `Bearer ${loginJson.token}`,
        },
        body: JSON.stringify({planCode: 'trial'}),
      });
      const switchJson = (await switchRes.json()) as {
        ok: boolean;
        entitlement: {planCode: string; hasProductivityAccess: boolean; isTrial: boolean};
      };
      expect(switchRes.status).toBe(200);
      expect(switchJson.ok).toBe(true);
      expect(switchJson.entitlement.planCode).toBe('trial');
      expect(switchJson.entitlement.hasProductivityAccess).toBe(true);
      expect(switchJson.entitlement.isTrial).toBe(false);

      const db = getDb();
      const updatedAdminRow = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(loginJson.user.id) as unknown as import('../server/entitlements.ts').UserRow;
      const resolvedAfterSwitch = resolveUserEntitlement(updatedAdminRow);
      expect(resolvedAfterSwitch.planCode).toBe('trial');
      expect(resolvedAfterSwitch.hasProductivityAccess).toBe(true);
      expect(resolvedAfterSwitch.isTrial).toBe(false);

      // 3. Even while on 'trial', admin bypasses Pro template lock on POST /api/productivity/templates/apply/:id
      const proTplId = 'tpl_admin_pro_bypass_test';
      db.prepare(`
        INSERT OR IGNORE INTO templates (
          id, title, category, description, usd_cents, included_in_plan, payload_json, is_published, created_at
        ) VALUES (?, 'Pro Blueprint', 'Business', 'Pro template test', 0, 'pro', ?, 1, ?)
      `).run(
        proTplId,
        JSON.stringify({tasks: [{title: 'Launch Milestone', priority: 'high', estimatedMinutes: 30, category: 'Ops'}]}),
        new Date().toISOString()
      );
      const applyRes = await fetch(`${base}/api/productivity/templates/apply/${proTplId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
          Authorization: `Bearer ${loginJson.token}`,
        },
        body: JSON.stringify({}),
      });
      expect(applyRes.status).toBe(201);

      // 4. Customer calling /api/admin/active-plan is strictly rejected with 403
      const nowIso = new Date().toISOString();
      const custId = generateId('usr');
      const custToken = generateToken(24);
      db.prepare(`
        INSERT INTO users (id, email, normalized_email, display_name, role, created_at, updated_at)
        VALUES (?, ?, ?, 'Regular Customer', 'customer', ?, ?)
      `).run(custId, `cust-${custId}@example.com`, `cust-${custId}@example.com`, nowIso, nowIso);
      db.prepare(`
        INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        generateId('ses'),
        custId,
        sha256Hex(custToken),
        new Date(Date.now() + 86_400_000).toISOString(),
        nowIso
      );

      const custAttempt = await fetch(`${base}/api/admin/active-plan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
          Authorization: `Bearer ${custToken}`,
        },
        body: JSON.stringify({planCode: 'pro'}),
      });
      expect(custAttempt.status).toBe(403);

      // 5. Admin bypasses AI credit balance check in reserveAiCredits even with 0 wallet credits
      const bypass = reserveAiCredits(loginJson.user.id, 999999, 'admin_test_op', 'test', {
        isAdmin: true,
      });
      expect(bypass.ok).toBe(true);
    } finally {
      delete process.env.ADMIN_PASSCODE;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

