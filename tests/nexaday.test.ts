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

describe('Calendar Location/Patch/Delete, Task Custom Minutes=0 & Min-8 Password Rules', () => {
  it('preserves task estimatedMinutes=0, scheduledTime, reminderAt and supports calendar location, PATCH & DELETE', async () => {
    const express = (await import('express')).default;
    const {productivityRouter} = await import('../server/routes/productivity.ts');
    const {getDb} = await import('../server/db.ts');
    const {ensureInitialTrialForUser} = await import('../server/entitlements.ts');
    const {generateId, generateToken, sha256Hex} = await import('../server/security.ts');
    const {z} = await import('zod');

    const db = getDb();
    const userId = generateId('usr');
    const token = generateToken(24);
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, created_at, updated_at)
      VALUES (?, ?, ?, 'Productivity Tester', 'customer', ?, ?)
    `).run(userId, `prod-${userId}@example.com`, `prod-${userId}@example.com`, nowIso, nowIso);
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    ensureInitialTrialForUser(userRow);

    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      userId,
      sha256Hex(token),
      new Date(Date.now() + 86_400_000).toISOString(),
      nowIso
    );

    const app = express();
    app.use(express.json());
    app.use('/api/productivity', productivityRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const headers = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'NexaDay-SPA',
        Authorization: `Bearer ${token}`,
      };

      // 1. Task with estimatedMinutes = 0, scheduledTime & reminderAt must NOT coerce 0 to 30
      const taskRes = await fetch(`${base}/api/productivity/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Quick Zero-Estimate Check-in',
          dueDate: '2026-12-01',
          scheduledTime: '14:30',
          estimatedMinutes: 0,
          reminderAt: '2026-12-01T14:30:00.000Z',
        }),
      });
      expect(taskRes.status).toBe(201);
      const taskJson = (await taskRes.json()) as {
        task: {id: string; estimatedMinutes: number; scheduledTime: string; reminderAt: string};
      };
      expect(taskJson.task.estimatedMinutes).toBe(0);
      expect(taskJson.task.scheduledTime).toBe('14:30');
      expect(taskJson.task.reminderAt).toBe('2026-12-01T14:30:00.000Z');

      // 2. Calendar event with location -> PATCH -> ICS export -> DELETE
      const createEv = await fetch(`${base}/api/productivity/calendar`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          title: 'Client Strategy Sync',
          location: 'Accra Innovation Hub',
          startAt: '2026-12-02T09:00:00.000Z',
          endAt: '2026-12-02T10:30:00.000Z',
        }),
      });
      expect(createEv.status).toBe(201);
      const evJson = (await createEv.json()) as {event: {id: string; location: string; title: string}};
      expect(evJson.event.location).toBe('Accra Innovation Hub');

      const patchEv = await fetch(`${base}/api/productivity/calendar/${evJson.event.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          title: 'Client Strategy Sync (Updated)',
          location: 'Zoom Room 4',
        }),
      });
      expect(patchEv.status).toBe(200);
      const patchedJson = (await patchEv.json()) as {event: {title: string; location: string}};
      expect(patchedJson.event.title).toBe('Client Strategy Sync (Updated)');
      expect(patchedJson.event.location).toBe('Zoom Room 4');

      const icsRes = await fetch(`${base}/api/productivity/calendar/export.ics`, {headers});
      const icsText = await icsRes.text();
      expect(icsText).toContain('LOCATION:Zoom Room 4');

      const delEv = await fetch(`${base}/api/productivity/calendar/${evJson.event.id}`, {
        method: 'DELETE',
        headers,
      });
      expect(delEv.status).toBe(200);

      // 3. Verify min 8 / max 128 password validation semantics
      const pwdSchema = z.string().min(8).max(128);
      expect(pwdSchema.safeParse('1234567').success).toBe(false);
      expect(pwdSchema.safeParse('12345678').success).toBe(true);
      expect(pwdSchema.safeParse('LongSecurePassphrase2026!').success).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Local Task Notifications Scheduler & Voice Harmonics', () => {
  it('computes sorted scheduled task alerts respecting leadMinutes and skips completed tasks', async () => {
    const {
      computeHarmonicBars,
      computeTaskNotificationSchedule,
      findNextUpcomingTaskAlert,
      formatCountdownShort,
    } = await import('../src/lib/taskNotifications.ts');

    const baseTask = {
      userId: 'u1',
      description: '',
      category: 'Work',
      priority: 'high' as const,
      startDate: null,
      estimatedMinutes: 30,
      actualMinutes: 0,
      isTopPriority: false,
      recurrenceRule: null,
      linkedProjectId: null,
      linkedGoalId: null,
      linkedIdeaId: null,
      subtasks: [],
      tags: [],
      dependencies: [],
      notes: '',
      completedAt: null,
      revision: 1,
      deletedAt: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    const tasks = [
      {
        ...baseTask,
        id: 't_done',
        title: 'Completed Task',
        status: 'completed' as const,
        dueDate: '2026-12-01',
        scheduledTime: '09:00',
        reminderAt: '2026-12-01T09:00:00',
      },
      {
        ...baseTask,
        id: 't_later',
        title: 'Afternoon Sync',
        status: 'pending' as const,
        dueDate: '2026-12-01',
        scheduledTime: '14:30',
        reminderAt: null,
      },
      {
        ...baseTask,
        id: 't_sooner',
        title: 'Morning Standup',
        status: 'in_progress' as const,
        dueDate: '2026-12-01',
        scheduledTime: '09:30',
        reminderAt: '2026-12-01T09:25:00',
      },
    ];

    const schedule = computeTaskNotificationSchedule(tasks, {
      leadMinutes: 5,
      autoAlarmForScheduledTasks: true,
    });

    expect(schedule.map((s) => s.task.id)).toEqual(['t_sooner', 't_later']);
    expect(schedule[1].triggerMs).toBe(schedule[1].scheduledMs - 5 * 60_000);

    const nowMs = new Date('2026-12-01T09:10:00').getTime();
    const next = findNextUpcomingTaskAlert(tasks, nowMs, {
      leadMinutes: 5,
      autoAlarmForScheduledTasks: true,
    });
    expect(next?.task.id).toBe('t_sooner');
    expect(formatCountdownShort(next!.triggerMs, nowMs)).toBe('in 15m');

    // Verify harmonic waveform bars stay bounded [0.14..1] both with FFT bytes and speech fallback
    const synthBars = computeHarmonicBars(null, 0.85, 1.2, 24);
    expect(synthBars).toHaveLength(24);
    expect(synthBars.every((b) => b >= 0.14 && b <= 1)).toBe(true);

    const fft = new Uint8Array([220, 180, 150, 90, 40, 20, 10, 5]);
    const fftBars = computeHarmonicBars(fft, 0.9, 0.5, 16);
    expect(fftBars).toHaveLength(16);
    expect(fftBars.every((b) => b >= 0.14 && b <= 1)).toBe(true);
    // Center harmonic bar should reflect stronger energy than outer edge bar
    expect(fftBars[8]).toBeGreaterThan(fftBars[0]);
  });
});

describe('SEO & Generative Engine Optimization (GEO) Metadata', () => {
  it('generates unrestricted, indexable metadata and SoftwareApplication/FAQPage schema for public routes and noindex for private workspace routes', async () => {
    const {resolveRouteSeo} = await import('../src/lib/seoConfig.ts');

    const home = resolveRouteSeo('/', 'https://nexaday.app');
    expect(home.robots).toBe('index, follow');
    expect(home.title).toContain('NexaDay');
    expect(home.title).toContain('Nexa');
    expect(home.description.length).toBeGreaterThan(220);
    expect(home.description).toContain('Idea Vault');
    expect(home.description).toContain('Focus Lock');

    const features = resolveRouteSeo('/features', 'https://nexaday.app');
    expect(features.robots).toBe('index, follow');
    expect(features.description.length).toBeGreaterThan(220);

    const pricing = resolveRouteSeo('/pricing', 'https://nexaday.app');
    expect(pricing.robots).toBe('index, follow');
    expect(pricing.description.length).toBeGreaterThan(200);

    const graph = (home.jsonLd?.['@graph'] as Array<Record<string, unknown>>) || [];
    const softwareNode = graph.find((n) => n['@type'] === 'SoftwareApplication') as
      | Record<string, unknown>
      | undefined;
    expect(Boolean(softwareNode)).toBe(true);
    expect(String(softwareNode?.description || '').length).toBeGreaterThan(220);
    expect((softwareNode?.aggregateRating as Record<string, unknown>)?.ratingValue).toBe('4.9');
    expect(Array.isArray(softwareNode?.review) && softwareNode.review.length).toBeGreaterThanOrEqual(3);
    expect(Array.isArray(softwareNode?.areaServed) && softwareNode.areaServed.length).toBeGreaterThanOrEqual(4);
    expect(graph.some((n) => n['@type'] === 'FAQPage')).toBe(true);
    expect(graph.some((n) => n['@type'] === 'Service')).toBe(true);

    const workspace = resolveRouteSeo('/app/tasks', 'https://nexaday.app');
    expect(workspace.robots).toBe('noindex, nofollow');

    const admin = resolveRouteSeo('/management', 'https://nexaday.app');
    expect(admin.robots).toBe('noindex, nofollow');
  });
});

describe('Template Default Selection & Revert Flow', () => {
  it('allows applying templates, preserving manual tasks, setting a default template, and reverting back to default or previous', async () => {
    const express = (await import('express')).default;
    const {productivityRouter} = await import('../server/routes/productivity.ts');
    const {getDb} = await import('../server/db.ts');
    const {ensureInitialTrialForUser} = await import('../server/entitlements.ts');
    const {generateId, generateToken, sha256Hex} = await import('../server/security.ts');

    const db = getDb();
    const userId = generateId('adm');
    const token = generateToken(24);
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, preferences_json, created_at, updated_at)
      VALUES (?, ?, ?, 'Template Tester', 'super_admin', '{"adminPlanCode":"pro"}', ?, ?)
    `).run(userId, `tpl-${userId}@example.com`, `tpl-${userId}@example.com`, nowIso, nowIso);
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    ensureInitialTrialForUser(userRow);

    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      userId,
      sha256Hex(token),
      new Date(Date.now() + 86_400_000).toISOString(),
      nowIso
    );

    const app = express();
    app.use(express.json());
    app.use('/api/productivity', productivityRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const headers = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'NexaDay-SPA',
        Authorization: `Bearer ${token}`,
      };

      // 1. User creates a manual task before applying any template
      const manualRes = await fetch(`${base}/api/productivity/tasks`, {
        method: 'POST',
        headers,
        body: JSON.stringify({title: 'Manual Personal Task Keep Me'}),
      });
      expect(manualRes.status).toBe(201);

      // 2. Apply starter template tpl_daily_exec and set it as saved default
      const apply1 = await fetch(`${base}/api/productivity/templates/apply/tpl_daily_exec`, {
        method: 'POST',
        headers,
      });
      expect(apply1.status).toBe(201);
      const apply1Json = (await apply1.json()) as any;
      expect(apply1Json.templateState.activeTemplate.templateId).toBe('tpl_daily_exec');
      expect(apply1Json.templateState.previousTemplateId).toBe('clean');

      const setDef = await fetch(`${base}/api/productivity/templates/default`, {
        method: 'POST',
        headers,
        body: JSON.stringify({templateId: 'tpl_daily_exec'}),
      });
      expect(setDef.status).toBe(200);

      // 3. Apply a second template (tpl_startup_launch) -> creates a project & startup tasks
      const apply2 = await fetch(`${base}/api/productivity/templates/apply/tpl_startup_launch`, {
        method: 'POST',
        headers,
      });
      expect(apply2.status).toBe(201);
      const apply2Json = (await apply2.json()) as any;
      expect(apply2Json.templateState.activeTemplate.templateId).toBe('tpl_startup_launch');
      expect(apply2Json.templateState.previousTemplateId).toBe('tpl_daily_exec');

      // 4. User doesn't like tpl_startup_launch -> reverts back to saved default (tpl_daily_exec)
      const revertDef = await fetch(`${base}/api/productivity/templates/revert-default`, {
        method: 'POST',
        headers,
      });
      expect(revertDef.status).toBe(200);
      const revertDefJson = (await revertDef.json()) as any;
      expect(revertDefJson.templateState.activeTemplate.templateId).toBe('tpl_daily_exec');
      expect(revertDefJson.removedCount).toBeGreaterThanOrEqual(4); // 1 project + 3 startup tasks removed

      // Verify manual task is preserved while startup project was removed
      const tasksRes = await fetch(`${base}/api/productivity/tasks`, {headers});
      const tasksData = (await tasksRes.json()) as {tasks: Array<{title: string}>};
      expect(tasksData.tasks.some((t) => t.title === 'Manual Personal Task Keep Me')).toBe(true);
      expect(
        tasksData.tasks.some((t) => t.title === 'Draft 5 non-leading discovery interview questions')
      ).toBe(false);

      const projectsRes = await fetch(`${base}/api/productivity/projects`, {headers});
      const projectsData = (await projectsRes.json()) as {projects: Array<{name: string}>};
      expect(projectsData.projects).toHaveLength(0);

      // 5. Switch default back to Clean Workspace and revert-default -> removes remaining template items
      await fetch(`${base}/api/productivity/templates/default`, {
        method: 'POST',
        headers,
        body: JSON.stringify({templateId: 'clean'}),
      });
      const revertClean = await fetch(`${base}/api/productivity/templates/revert-default`, {
        method: 'POST',
        headers,
      });
      expect(revertClean.status).toBe(200);
      const revertCleanJson = (await revertClean.json()) as any;
      expect(revertCleanJson.templateState.activeTemplate).toBeNull();
      expect(revertCleanJson.templateState.defaultTemplateId).toBe('clean');

      // Manual task is STILL preserved!
      const finalTasksRes = await fetch(`${base}/api/productivity/tasks`, {headers});
      const finalTasksData = (await finalTasksRes.json()) as {tasks: Array<{title: string}>};
      expect(finalTasksData.tasks.map((t) => t.title)).toEqual(['Manual Personal Task Keep Me']);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Admin Coupon Management (Create, Stop, Edit, Delete)', () => {
  it('supports creating, stopping, editing, resuming, and deleting coupons with checkout enforcement', async () => {
    const express = (await import('express')).default;
    const {adminRouter} = await import('../server/routes/admin.ts');
    const {getDb} = await import('../server/db.ts');
    const {createPaymentQuotation} = await import('../server/billing.ts');
    const {generateId, generateToken, sha256Hex} = await import('../server/security.ts');

    const db = getDb();
    const adminId = generateId('adm');
    const custId = generateId('usr');
    const adminToken = generateToken(24);
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, created_at, updated_at)
      VALUES (?, ?, ?, 'Coupon Admin', 'super_admin', ?, ?)
    `).run(adminId, `cpnadm-${adminId}@example.com`, `cpnadm-${adminId}@example.com`, nowIso, nowIso);
    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, created_at, updated_at)
      VALUES (?, ?, ?, 'Coupon Buyer', 'customer', ?, ?)
    `).run(custId, `cpnbuy-${custId}@example.com`, `cpnbuy-${custId}@example.com`, nowIso, nowIso);

    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      adminId,
      sha256Hex(adminToken),
      new Date(Date.now() + 86_400_000).toISOString(),
      nowIso
    );

    // Ensure an approved exchange rate exists for checkout quotation verification
    db.prepare(`
      INSERT INTO exchange_rates (id, base_currency, target_currency, rate, provider, fetched_at, is_override, status)
      VALUES (?, 'USD', 'GHS', 15.0, 'test_seed', ?, 0, 'active')
    `).run(generateId('fx'), nowIso);

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const headers = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'NexaDay-SPA',
        Authorization: `Bearer ${adminToken}`,
      };

      // 1. Create coupon
      const createRes = await fetch(`${base}/api/admin/coupons`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          code: 'SAVE25',
          discountType: 'percent',
          discountValue: 25,
          maxRedemptions: 10,
          perUserLimit: 2,
        }),
      });
      expect(createRes.status).toBe(201);
      const createdJson = (await createRes.json()) as {id: string; coupon: {code: string; is_active: number}};
      const couponId = createdJson.id;
      expect(createdJson.coupon.code).toBe('SAVE25');
      expect(createdJson.coupon.is_active).toBe(1);

      // 2. Duplicate code returns 409
      const dupRes = await fetch(`${base}/api/admin/coupons`, {
        method: 'POST',
        headers,
        body: JSON.stringify({code: 'SAVE25', discountType: 'percent', discountValue: 10}),
      });
      expect(dupRes.status).toBe(409);

      // 3. Stop / pause coupon -> checkout rejects SAVE25 immediately
      const stopRes = await fetch(`${base}/api/admin/coupons/${couponId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({isActive: false}),
      });
      expect(stopRes.status).toBe(200);
      const stoppedJson = (await stopRes.json()) as {coupon: {is_active: number}};
      expect(stoppedJson.coupon.is_active).toBe(0);

      await expect(
        createPaymentQuotation({
          userId: custId,
          planCode: 'plus',
          billingInterval: 'monthly',
          couponCode: 'SAVE25',
        })
      ).rejects.toThrow(/invalid or inactive/i);

      // 4. Edit & reactivate coupon -> checkout applies updated 30% discount on Pro
      const editRes = await fetch(`${base}/api/admin/coupons/${couponId}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          code: 'PRO30',
          discountValue: 30,
          planRestriction: 'pro',
          isActive: true,
        }),
      });
      expect(editRes.status).toBe(200);
      const editedJson = (await editRes.json()) as {
        coupon: {code: string; discount_value: number; plan_restriction: string; is_active: number};
      };
      expect(editedJson.coupon.code).toBe('PRO30');
      expect(editedJson.coupon.discount_value).toBe(30);
      expect(editedJson.coupon.plan_restriction).toBe('pro');
      expect(editedJson.coupon.is_active).toBe(1);

      const quote = await createPaymentQuotation({
        userId: custId,
        planCode: 'pro',
        billingInterval: 'monthly',
        couponCode: 'PRO30',
      });
      expect(quote.usdBaseCents).toBe(1000);
      expect(quote.usdDiscountCents).toBe(300);
      expect(quote.finalUsdCents).toBe(700);

      // 5. Delete coupon -> removed from listing and 404 on retry
      const delRes = await fetch(`${base}/api/admin/coupons/${couponId}`, {
        method: 'DELETE',
        headers,
      });
      expect(delRes.status).toBe(200);

      const listRes = await fetch(`${base}/api/admin/coupons`, {headers});
      const listJson = (await listRes.json()) as {coupons: Array<{id: string}>};
      expect(listJson.coupons.some((c) => c.id === couponId)).toBe(false);

      const delAgain = await fetch(`${base}/api/admin/coupons/${couponId}`, {
        method: 'DELETE',
        headers,
      });
      expect(delAgain.status).toBe(404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Agent Skills Discovery & RFC 8288 Link Headers', () => {
  it('publishes /.well-known/agent-skills/index.json, skill docs, API catalog, OpenAPI spec, markdown alternate, and RFC 8288 Link headers', async () => {
    const express = (await import('express')).default;
    const {securityHeadersMiddleware} = await import('../server/security.ts');
    const {discoveryRouter} = await import('../server/routes/discovery.ts');
    const {jsonResponse: cfJsonResponse, withSecurityHeaders: cfWithSecurityHeaders} = await import(
      '../cloudflare/lib/security.ts'
    );

    const app = express();
    app.use(securityHeadersMiddleware);
    app.use(discoveryRouter);
    app.get('/api/health', (_req, res) => res.json({ok: true}));

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as import('node:net').AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      // 1. Agent Skills index
      const skillsRes = await fetch(`${base}/.well-known/agent-skills/index.json`);
      expect(skillsRes.status).toBe(200);
      expect(skillsRes.headers.get('content-type')).toContain('application/json');

      const parseFrontmatterMd = (md: string) => {
        const match = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n+([\s\S]*)$/);
        return match ? {frontmatter: match[1], body: match[2]} : null;
      };

      const linkHeader = skillsRes.headers.get('link') || '';
      expect(linkHeader).toContain('rel="canonical"');
      expect(linkHeader).toContain('</sitemap.xml>; rel="sitemap"');
      expect(linkHeader).toContain('</index.md>; rel="alternate"; type="text/markdown"');
      expect(linkHeader).toContain('</openapi.json>; rel="service-desc"');
      expect(linkHeader).toContain('</.well-known/api-catalog>; rel="api-catalog"');

      const skillsJson = (await skillsRes.json()) as {
        $schema: string;
        name: string;
        skills: Array<{name: string; type: string; description: string; url: string; digest: string}>;
      };
      expect(skillsJson.$schema).toContain('schemas.agentskills.io');
      expect(skillsJson.skills.length).toBeGreaterThanOrEqual(6);
      for (const skill of skillsJson.skills) {
        expect(skill.name.length).toBeGreaterThan(2);
        expect(skill.description.length).toBeGreaterThan(20);
        expect(skill.url).toMatch(/^\/\.well-known\/agent-skills\/[^/]+\/SKILL\.md$/);
        expect(skill.digest).toMatch(/^sha256-[a-f0-9]{64}$/);

        const skillDocRes = await fetch(`${base}${skill.url}`);
        expect(skillDocRes.status).toBe(200);
        expect(skillDocRes.headers.get('content-type')).toContain('text/markdown');
        expect(skillDocRes.headers.get('link') || '').toContain('rel="canonical"');
        const skillText = await skillDocRes.text();
        expect(skillText.length).toBeGreaterThan(40);
        const parsedSkill = parseFrontmatterMd(skillText);
        expect(Boolean(parsedSkill)).toBe(true);
        expect(parsedSkill!.frontmatter).toContain('title:');
        expect(parsedSkill!.frontmatter).toContain('description:');
        expect(parsedSkill!.frontmatter).toContain('canonical:');
        expect(parsedSkill!.frontmatter).toContain('last-updated:');
        expect(parsedSkill!.body.trimStart().startsWith('# ')).toBe(true);
      }

      // 2. API Catalog (RFC 9727)
      const catalogRes = await fetch(`${base}/.well-known/api-catalog`);
      expect(catalogRes.status).toBe(200);
      expect(catalogRes.headers.get('content-type')).toContain('application/linkset+json');
      const catalogJson = (await catalogRes.json()) as {linkset: Array<Record<string, unknown>>};
      expect(Array.isArray(catalogJson.linkset)).toBe(true);
      expect(catalogJson.linkset[0]).toHaveProperty('service-desc');
      expect(catalogJson.linkset[0]).toHaveProperty('service-doc');

      // 3. OpenAPI Service Description (unique operationIds, typed scalar schemas, valid $refs, LLM-compatible descriptions)
      const openapiRes = await fetch(`${base}/openapi.json`);
      expect(openapiRes.status).toBe(200);
      expect(openapiRes.headers.get('content-type')).toContain('application/openapi+json');
      const openapiJson = (await openapiRes.json()) as {
        openapi: string;
        components?: {schemas?: Record<string, Record<string, unknown>>};
        paths: Record<string, Record<string, Record<string, unknown>>>;
      };
      expect(openapiJson.openapi).toBe('3.1.0');
      expect(openapiJson.paths).toHaveProperty('/api/health');
      expect(openapiJson.paths).toHaveProperty('/api/ai/local-insights');
      expect(openapiJson.paths['/api/ai/local-insights']).toHaveProperty('get');
      expect(openapiJson.paths['/api/ai/local-insights']).not.toHaveProperty('post');
      expect(openapiJson.paths).toHaveProperty('/api/ai/generate');
      expect(Boolean(openapiJson.components?.schemas)).toBe(true);

      const schemaNames = new Set(Object.keys(openapiJson.components?.schemas || {}));
      const assertScalarSchemaNode = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        const rec = node as Record<string, unknown>;
        if ('$ref' in rec && typeof rec.$ref === 'string') {
          const refName = rec.$ref.replace('#/components/schemas/', '');
          expect(schemaNames.has(refName)).toBe(true);
        }
        if ('type' in rec) {
          // Strict scalar type string required by LLM OpenAPI function-calling parsers
          expect(typeof rec.type).toBe('string');
        }
        if (rec.properties && typeof rec.properties === 'object') {
          for (const propSchema of Object.values(rec.properties as Record<string, unknown>)) {
            const propObj = propSchema as Record<string, unknown>;
            if (typeof propObj.$ref === 'string') {
              const refName = propObj.$ref.replace('#/components/schemas/', '');
              const target = openapiJson.components?.schemas?.[refName];
              expect(String(target?.description || '').length).toBeGreaterThan(2);
            } else {
              expect(String(propObj.description || '').length).toBeGreaterThan(2);
            }
            assertScalarSchemaNode(propSchema);
          }
        }
        if (rec.items) {
          assertScalarSchemaNode(rec.items);
        }
      };

      for (const compSchema of Object.values(openapiJson.components?.schemas || {})) {
        assertScalarSchemaNode(compSchema);
      }

      const aiReq = openapiJson.components?.schemas?.AiGenerateRequest as {
        required?: string[];
        properties?: Record<string, unknown>;
      };
      expect(aiReq.required).toEqual(['operationType', 'genericTopic', 'operationId']);
      expect(aiReq.properties).toHaveProperty('genericTopic');
      expect(aiReq.properties).toHaveProperty('operationId');

      const seenOpIds = new Set<string>();
      for (const [pathKey, methodsObj] of Object.entries(openapiJson.paths)) {
        for (const [httpMethod, op] of Object.entries(methodsObj)) {
          const opId = String(op.operationId || '');
          expect(opId.length).toBeGreaterThan(2);
          expect(seenOpIds.has(opId)).toBe(false);
          seenOpIds.add(opId);
          expect(String(op.summary || '').length).toBeGreaterThan(3);
          expect(String(op.description || '').length).toBeGreaterThan(10);
          if (httpMethod === 'post' || httpMethod === 'patch') {
            expect(Boolean(op.requestBody)).toBe(true);
            const bodySchema = (op.requestBody as {content?: Record<string, {schema?: unknown}>})
              ?.content?.['application/json']?.schema;
            assertScalarSchemaNode(bodySchema);
          }
          if (pathKey.includes('{id}')) {
            expect(Array.isArray(op.parameters) && op.parameters.length > 0).toBe(true);
            for (const param of op.parameters as Array<{schema?: unknown}>) {
              assertScalarSchemaNode(param.schema);
            }
          }
          const responses = op.responses as Record<string, {content?: Record<string, {schema?: unknown}>}>;
          const okResp = responses['200'] || responses['201'];
          const respSchema = okResp?.content?.['application/json']?.schema;
          expect(Boolean(respSchema)).toBe(true);
          assertScalarSchemaNode(respSchema);
        }
      }
      expect(seenOpIds.size).toBeGreaterThanOrEqual(25);

      // 4. Markdown twins for every public page (--- frontmatter + Markdown heading, never <!doctype html>)
      const {PUBLIC_MARKDOWN_TWINS} = await import('../shared/discovery.ts');
      const {resolveRouteSeo} = await import('../src/lib/seoConfig.ts');
      for (const [pageRoute, mdPath] of Object.entries(PUBLIC_MARKDOWN_TWINS)) {
        const seo = resolveRouteSeo(pageRoute, base);
        expect(seo.markdownAlternate).toBe(mdPath);

        const twinRes = await fetch(`${base}${mdPath}`);
        expect(twinRes.status).toBe(200);
        expect(twinRes.headers.get('content-type')).toContain('text/markdown');
        expect(twinRes.headers.get('link') || '').toContain('rel="canonical"');
        const twinText = await twinRes.text();
        const parsedTwin = parseFrontmatterMd(twinText);
        expect(Boolean(parsedTwin)).toBe(true);
        expect(parsedTwin!.frontmatter).toContain('title:');
        expect(parsedTwin!.frontmatter).toContain('canonical:');
        expect(parsedTwin!.frontmatter).toContain('last-updated:');
        expect(parsedTwin!.body.trimStart().startsWith('# ')).toBe(true);
        expect(twinText.toLowerCase()).not.toContain('<!doctype html>');

        const headOnlyRes = await fetch(`${base}${pageRoute}`, {headers: {Accept: 'text/markdown'}});
        expect(headOnlyRes.status).toBe(200);
        expect(headOnlyRes.headers.get('content-type')).toContain('text/markdown');
        expect(headOnlyRes.headers.get('link')).toContain(`<${mdPath}>; rel="alternate"; type="text/markdown"`);
        expect(headOnlyRes.headers.get('link')).toContain('rel="canonical"');
      }

      // 5. ARD (/.well-known/ard.json), AI Catalog (/.well-known/ai-catalog.json), & MCP Server Card
      for (const catalogPath of ['/.well-known/ard.json', '/.well-known/ai-catalog.json']) {
        const ardRes = await fetch(`${base}${catalogPath}`);
        expect(ardRes.status).toBe(200);
        expect(ardRes.headers.get('content-type')).toContain('application/json');
        const ardJson = (await ardRes.json()) as {
          specVersion: string;
          host: {displayName: string; identifier: string};
          entries: Array<{
            identifier: string;
            displayName: string;
            type: string;
            url: string;
            description: string;
          }>;
        };
        expect(ardJson.specVersion).toBe('0.91');
        expect(ardJson.entries.length).toBeGreaterThanOrEqual(1);
        const mcpEntry = ardJson.entries.find((e) => e.type === 'application/mcp-server-card+json');
        expect(Boolean(mcpEntry)).toBe(true);
        expect(mcpEntry!.identifier).toMatch(/^urn:air:[^:]+:mcp:/);
        expect(mcpEntry!.url).toBe(`${base}/mcp/server-card`);
      }

      const cardRes = await fetch(`${base}/mcp/server-card`);
      expect(cardRes.status).toBe(200);
      const cardJson = (await cardRes.json()) as {
        $schema: string;
        name: string;
        description: string;
        version: string;
        remotes: Array<{type: string; url: string}>;
        tools?: unknown;
      };
      expect(cardJson.$schema).toBe(
        'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'
      );
      expect(cardJson.name).toBe('app.nexaday/mcp');
      expect(cardJson.description.length).toBeLessThanOrEqual(100);
      expect(cardJson.version).toBe('2.0.0');
      expect(cardJson.remotes[0].type).toBe('streamable-http');
      expect(cardJson.remotes[0].url).toBe(`${base}/mcp`);
      expect(cardJson.tools).toBeUndefined();

      const mcpInitRes = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'initialize'}),
      });
      expect(mcpInitRes.status).toBe(200);
      const mcpInitJson = (await mcpInitRes.json()) as {result: {serverInfo: {name: string}}};
      expect(mcpInitJson.result.serverInfo.name).toBe('nexaday-mcp');

      const mcpToolsRes = await fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({jsonrpc: '2.0', id: 2, method: 'tools/list'}),
      });
      expect(mcpToolsRes.status).toBe(200);
      const mcpToolsJson = (await mcpToolsRes.json()) as {
        result: {
          tools: Array<{
            name: string;
            annotations?: {readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean};
          }>;
        };
      };
      expect(mcpToolsJson.result.tools.length).toBeGreaterThanOrEqual(4);
      for (const tool of mcpToolsJson.result.tools) {
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
        expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
      }

      // 6. Cloudflare Worker response helpers also include RFC 8288 Link header & rel="canonical"
      const cfRes = cfJsonResponse({ok: true});
      expect(cfRes.headers.get('Link')).toContain('</sitemap.xml>; rel="sitemap"');
      expect(cfRes.headers.get('Link')).toContain('rel="canonical"');
      expect(cfRes.headers.get('Link')).toContain('</.well-known/ard.json>; rel="ard"');
      expect(cfRes.headers.get('Link')).toContain('</.well-known/ai-catalog.json>; rel="ai-catalog"');
      const wrappedRes = cfWithSecurityHeaders(new Response('ok'), '/features', base);
      expect(wrappedRes.headers.get('Link')).toContain(`<${base}/features>; rel="canonical"`);
      expect(wrappedRes.headers.get('Link')).toContain('</features.md>; rel="alternate"; type="text/markdown"');
      expect(wrappedRes.headers.get('Link')).toContain('</openapi.json>; rel="service-desc"');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('serves >= 500 chars raw HTML with sequential headings, canonical/og signals, Organization & ItemList JSON-LD, /llms.md, and Markdown/HTML content negotiation with Vary: Accept', async () => {
    const express = (await import('express')).default;
    const fsNode = await import('node:fs');
    const pathNode = await import('node:path');
    const {securityHeadersMiddleware} = await import('../server/security.ts');
    const {createPublicHtmlSsrMiddleware, discoveryRouter} = await import(
      '../server/routes/discovery.ts'
    );
    const {prefersMarkdown, PUBLIC_PAGE_HTML} = await import('../shared/discovery.ts');

    // Test q-value MIME negotiation directly
    expect(prefersMarkdown('text/markdown')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html;q=0.9')).toBe(true);
    expect(prefersMarkdown('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')).toBe(
      false
    );
    expect(prefersMarkdown('*/*')).toBe(false);

    const rawIndexHtml = fsNode.readFileSync(
      pathNode.resolve(process.cwd(), 'index.html'),
      'utf8'
    );

    const app = express();
    app.use(securityHeadersMiddleware);
    app.use(discoveryRouter);
    app.use(createPublicHtmlSsrMiddleware(async () => rawIndexHtml));

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as import('node:net').AddressInfo;
      const base = `http://127.0.0.1:${addr.port}`;

      // 1. Static root /llms.md cold-discovery markdown with YAML frontmatter
      const llmsMdRes = await fetch(`${base}/llms.md`);
      expect(llmsMdRes.status).toBe(200);
      expect(llmsMdRes.headers.get('content-type')).toContain('text/markdown');
      const llmsMdText = await llmsMdRes.text();
      expect(llmsMdText.startsWith('---\n')).toBe(true);
      expect(llmsMdText).toMatch(/\ntitle: /);
      expect(llmsMdText).toMatch(/\ncanonical: /);
      expect(llmsMdText).toMatch(/\nlast-updated: /);
      expect(llmsMdText.replace(/^---[\s\S]*?---\r?\n+/, '').startsWith('# ')).toBe(true);

      // 2. Content negotiation on homepage /: text/markdown vs text/html
      const mdHome = await fetch(`${base}/`, {headers: {Accept: 'text/markdown'}});
      expect(mdHome.status).toBe(200);
      expect(mdHome.headers.get('content-type')).toContain('text/markdown');
      expect(mdHome.headers.get('vary')).toContain('Accept');
      expect(mdHome.headers.get('link') || '').toContain(`<${base}/>; rel="canonical"`);
      const mdHomeText = await mdHome.text();
      expect(mdHomeText.startsWith('---\n')).toBe(true);
      expect(mdHomeText.replace(/^---[\s\S]*?---\r?\n+/, '').startsWith('# ')).toBe(true);

      const htmlHome = await fetch(`${base}/`, {headers: {Accept: 'text/html'}});
      expect(htmlHome.status).toBe(200);
      expect(htmlHome.headers.get('content-type')).toContain('text/html');
      expect(htmlHome.headers.get('vary')).toContain('Accept');
      const homeHtmlText = await htmlHome.text();

      // Head signals: lang, canonical, og:type, og:image
      expect(homeHtmlText).toMatch(/<html\s+lang="en"/i);
      expect(homeHtmlText).toContain(`<link rel="canonical" href="${base}/"`);
      expect(homeHtmlText).toContain('<meta property="og:type" content="website"');
      expect(homeHtmlText).toContain(`<meta property="og:image" content="${base}/og-image.png"`);

      // Extract JSON-LD graph and assert Organization verification fields & ItemList
      const jsonLdMatch = homeHtmlText.match(
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i
      );
      expect(Boolean(jsonLdMatch?.[1])).toBe(true);
      const parsedLd = JSON.parse(jsonLdMatch![1]) as {'@graph': Array<Record<string, unknown>>};
      const org = parsedLd['@graph'].find((n) => n['@type'] === 'Organization') as Record<
        string,
        unknown
      >;
      expect(Boolean(org)).toBe(true);
      expect(String(org.description || '').length).toBeGreaterThan(50);
      expect(org.url).toBe(base);
      expect(org.logo).toBe(`${base}/pwa-512x512.png`);
      expect(Array.isArray(org.sameAs) && org.sameAs.length).toBeGreaterThanOrEqual(2);
      expect((org.address as Record<string, unknown>)?.['@type']).toBe('PostalAddress');
      expect(Array.isArray(org.contactPoint) && org.contactPoint.length).toBeGreaterThanOrEqual(1);
      expect(parsedLd['@graph'].some((n) => n['@type'] === 'ItemList')).toBe(true);
      expect(parsedLd['@graph'].some((n) => n['@type'] === 'FAQPage')).toBe(true);

      // 3. Check raw HTML text length >= 500 chars & sequential headings on /, /about, /contact, /privacy, /features, /pricing
      for (const route of Object.keys(PUBLIC_PAGE_HTML)) {
        const res = await fetch(`${base}${route}`, {headers: {Accept: 'text/html'}});
        expect(res.status).toBe(200);
        expect(res.headers.get('vary')).toContain('Accept');
        const html = await res.text();
        const mainMatch = html.match(/<main>([\s\S]*?)<\/main>/i);
        expect(Boolean(mainMatch?.[1])).toBe(true);
        const plainMainText = mainMatch![1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        expect(plainMainText.length).toBeGreaterThanOrEqual(500);

        const headings = Array.from(mainMatch![1].matchAll(/<h([1-6])\b/gi)).map((m) =>
          Number(m[1])
        );
        expect(headings[0]).toBe(1);
        expect(headings.filter((h) => h === 1)).toHaveLength(1);
        for (let i = 1; i < headings.length; i++) {
          expect(headings[i] - headings[i - 1]).toBeLessThanOrEqual(1);
        }
      }

      // 4. Real HTTP 404 with Markdown error body pointing to docs, sitemap & llms.txt
      const {sendNotFoundResponse} = await import('../server/routes/discovery.ts');
      app.use((req, res) => void sendNotFoundResponse(req, res, async () => rawIndexHtml));

      const notFoundMd = await fetch(`${base}/some-path-that-does-not-exist`, {
        headers: {Accept: 'text/markdown'},
      });
      expect(notFoundMd.status).toBe(404);
      expect(notFoundMd.headers.get('content-type')).toContain('text/markdown');
      expect(notFoundMd.headers.get('vary')).toContain('Accept');
      const notFoundMdText = await notFoundMd.text();
      expect(notFoundMdText.startsWith('---\n')).toBe(true);
      expect(notFoundMdText.replace(/^---[\s\S]*?---\r?\n+/, '').startsWith('# 404')).toBe(true);
      expect(notFoundMdText.length).toBeGreaterThanOrEqual(80);
      expect(notFoundMdText).toContain('/llms.txt');
      expect(notFoundMdText).toContain('/sitemap.xml');

      const notFoundHtml = await fetch(`${base}/some-path-that-does-not-exist`, {
        headers: {Accept: 'text/html'},
      });
      expect(notFoundHtml.status).toBe(404);
      expect(notFoundHtml.headers.get('content-type')).toContain('text/html');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('registers WebMCP tools via document.modelContext.registerTool() with behavioral annotations and falls back to navigator.modelContext', async () => {
    const {registerNexaDayWebMcpTools} = await import('../src/lib/webmcp.ts');

    type RegisteredWebMcpTool = {
      name: string;
      description: string;
      annotations?: {readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean};
    };
    const docTools: RegisteredWebMcpTool[] = [];
    const navTools: RegisteredWebMcpTool[] = [];
    const origDoc = (globalThis as any).document;
    const navObj = (globalThis as any).navigator as Record<string, unknown>;
    const hadNavModelContext = navObj && 'modelContext' in navObj;
    const origNavModelContext = navObj?.modelContext;

    try {
      // Primary: document.modelContext.registerTool()
      (globalThis as any).document = {
        modelContext: {
          registerTool: (t: RegisteredWebMcpTool) => docTools.push(t),
        },
      };
      navObj.modelContext = {
        registerTool: (t: RegisteredWebMcpTool) => navTools.push(t),
      };
      const cleanupDoc = registerNexaDayWebMcpTools(() => {});
      expect(docTools.length).toBeGreaterThanOrEqual(4);
      expect(docTools.some((t) => t.name === 'navigate_nexaday')).toBe(true);
      for (const tool of docTools) {
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
        expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
      }
      const captureTool = docTools.find((t) => t.name === 'quick_capture_idea');
      expect(captureTool?.annotations?.readOnlyHint).toBe(false);
      expect(captureTool?.annotations?.destructiveHint).toBe(false);
      expect(navTools).toHaveLength(0);
      cleanupDoc();

      // Trailing fallback: navigator.modelContext when document.modelContext absent
      (globalThis as any).document = {};
      const cleanupNav = registerNexaDayWebMcpTools(() => {});
      expect(navTools.length).toBeGreaterThanOrEqual(4);
      cleanupNav();
    } finally {
      (globalThis as any).document = origDoc;
      if (hadNavModelContext) {
        navObj.modelContext = origNavModelContext;
      } else {
        delete navObj.modelContext;
      }
    }
  });

  it('supports Interledger Protocol (ILP) Web Monetization via meta and link tags across HTML, SSR, and SPA config', async () => {
    const fsNode = await import('node:fs');
    const pathNode = await import('node:path');
    const {resolveIlpMonetizationConfig} = await import('../src/lib/seoConfig.ts');
    const {injectHtmlForRoute} = await import('../shared/discovery.ts');

    const rawIndexHtml = fsNode.readFileSync(
      pathNode.resolve(process.cwd(), 'index.html'),
      'utf8'
    );
    expect(rawIndexHtml).toContain('<meta name="monetization" content="$ilp.interledger-test.dev/nexaday"');
    expect(rawIndexHtml).toContain('<link rel="monetization" href="https://ilp.interledger-test.dev/nexaday"');

    expect(resolveIlpMonetizationConfig()).toEqual({
      paymentPointer: '$ilp.interledger-test.dev/nexaday',
      walletUrl: 'https://ilp.interledger-test.dev/nexaday',
    });
    expect(resolveIlpMonetizationConfig('$wallet.example.com/alice')).toEqual({
      paymentPointer: '$wallet.example.com/alice',
      walletUrl: 'https://wallet.example.com/alice',
    });
    expect(resolveIlpMonetizationConfig('https://ilp.example.org/nexa')).toEqual({
      paymentPointer: '$ilp.example.org/nexa',
      walletUrl: 'https://ilp.example.org/nexa',
    });

    const renderedFeatures = injectHtmlForRoute(rawIndexHtml, '/features', 'https://nexaday.app', {
      ilpPaymentPointer: '$wallet.example.com/creator',
    });
    expect(renderedFeatures).toContain('<meta name="monetization" content="$wallet.example.com/creator"');
    expect(renderedFeatures).toContain('<link rel="monetization" href="https://wallet.example.com/creator"');
  });
});

function createInMemoryIdbFactory(): IDBFactory {
  type IndexMeta = {name: string; keyPath: string};
  type StoreData = {
    keyPath: string;
    indexes: Map<string, IndexMeta>;
    records: Map<string, Record<string, unknown>>;
  };

  const databases = new Map<string, Map<string, StoreData>>();

  return {
    open(name: string) {
      let storeMap = databases.get(name);
      const isNew = !storeMap;
      if (!storeMap) {
        storeMap = new Map<string, StoreData>();
        databases.set(name, storeMap);
      }

      const dbObj: Record<string, unknown> = {
        name,
        objectStoreNames: {
          contains: (storeName: string) => storeMap!.has(storeName),
        },
        createObjectStore: (storeName: string, opts?: {keyPath?: string}) => {
          const data: StoreData = {
            keyPath: opts?.keyPath || 'id',
            indexes: new Map(),
            records: new Map(),
          };
          storeMap!.set(storeName, data);
          return {
            createIndex: (idxName: string, keyPath: string) => {
              data.indexes.set(idxName, {name: idxName, keyPath});
              return {};
            },
          };
        },
        transaction: (storeNames: string | string[]) => {
          void storeNames;
          let pendingOps = 0;
          let commitTimer: ReturnType<typeof setTimeout> | null = null;
          let finished = false;

          const txObj: Record<string, unknown> = {
            error: null,
            oncomplete: null,
            onerror: null,
            onabort: null,
          };

          const scheduleCommitCheck = () => {
            if (commitTimer) {
              clearTimeout(commitTimer);
              commitTimer = null;
            }
            if (pendingOps === 0 && !finished) {
              commitTimer = setTimeout(() => {
                if (pendingOps === 0 && !finished) {
                  finished = true;
                  if (typeof txObj.oncomplete === 'function') {
                    (txObj.oncomplete as () => void)();
                  }
                }
              }, 0);
            }
          };

          const wrapReq = <T>(executor: () => T): IDBRequest<T> => {
            pendingOps += 1;
            if (commitTimer) {
              clearTimeout(commitTimer);
              commitTimer = null;
            }
            const req: Record<string, unknown> = {
              result: undefined,
              error: null,
              onsuccess: null,
              onerror: null,
            };
            queueMicrotask(() => {
              try {
                req.result = executor();
                if (typeof req.onsuccess === 'function') {
                  (req.onsuccess as (ev: unknown) => void)({target: req});
                }
              } catch (err) {
                req.error = err;
                if (typeof req.onerror === 'function') {
                  (req.onerror as (ev: unknown) => void)({target: req});
                }
              } finally {
                pendingOps -= 1;
                scheduleCommitCheck();
              }
            });
            return req as unknown as IDBRequest<T>;
          };

          txObj.objectStore = (storeName: string) => {
            const s = storeMap!.get(storeName);
            if (!s) throw new Error(`Missing objectStore ${storeName}`);
            return {
              get: (key: string) => wrapReq(() => structuredClone(s.records.get(key))),
              getAll: () => wrapReq(() => Array.from(s.records.values()).map((r) => structuredClone(r))),
              put: (value: Record<string, unknown>) =>
                wrapReq(() => {
                  const key = String(value[s.keyPath]);
                  s.records.set(key, structuredClone(value));
                  return key;
                }),
              delete: (key: string) =>
                wrapReq(() => {
                  s.records.delete(String(key));
                  return undefined;
                }),
              index: (idxName: string) => {
                const idx = s.indexes.get(idxName);
                if (!idx) throw new Error(`Missing index ${idxName}`);
                return {
                  getAll: (query?: unknown) =>
                    wrapReq(() => {
                      const all = Array.from(s.records.values());
                      const filtered =
                        query === undefined
                          ? all
                          : all.filter((r) => r[idx.keyPath] === query);
                      return filtered.map((r) => structuredClone(r));
                    }),
                };
              },
            };
          };

          scheduleCommitCheck();
          return txObj as unknown as IDBTransaction;
        },
        close: () => {},
      };

      const openReq: Record<string, unknown> = {
        result: dbObj,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };

      queueMicrotask(() => {
        if (isNew && typeof openReq.onupgradeneeded === 'function') {
          (openReq.onupgradeneeded as (ev: unknown) => void)({target: openReq});
        }
        if (typeof openReq.onsuccess === 'function') {
          (openReq.onsuccess as (ev: unknown) => void)({target: openReq});
        }
      });

      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe('Offline Background Sync (IndexedDB Outbox & Service Worker)', () => {
  it('coalesces task, habit, and idea mutations in IndexedDB and preserves them across server pull merges', async () => {
    const syncDb = await import('../src/lib/syncDb.ts');
    const idb = createInMemoryIdbFactory();
    syncDb.setCustomIndexedDBForTests(idb);

    try {
      const userId = 'usr_coalesce_1';
      await syncDb.setActiveSyncUser(userId);
      expect(await syncDb.getActiveSyncUser()).toBe(userId);

      // 1. Create + update offline task -> merges into single create keeping client ID
      const tskId = syncDb.generateOfflineEntityId('tsk');
      const r1 = await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'task',
        action: 'create',
        entityId: tskId,
        endpoint: '/api/productivity/tasks',
        method: 'POST',
        payload: {id: tskId, title: 'Offline task draft', priority: 'medium'},
        snapshot: {id: tskId, userId, title: 'Offline task draft', priority: 'medium', status: 'pending'},
      });
      expect(r1.coalesced).toBe('created');

      const r2 = await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'task',
        action: 'update',
        entityId: tskId,
        endpoint: `/api/productivity/tasks/${tskId}`,
        method: 'PATCH',
        payload: {title: 'Offline task finalized', priority: 'high', status: 'in_progress'},
        snapshot: {id: tskId, userId, title: 'Offline task finalized', priority: 'high', status: 'in_progress'},
      });
      expect(r2.coalesced).toBe('merged_into_create');
      expect(r2.entry?.action).toBe('create');
      expect(r2.entry?.payload?.id).toBe(tskId);
      expect(r2.entry?.payload?.title).toBe('Offline task finalized');

      // 2. Create + delete offline idea -> cancels pending create cleanly
      const ideaTempId = syncDb.generateOfflineEntityId('idea');
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'idea',
        action: 'create',
        entityId: ideaTempId,
        endpoint: '/api/productivity/ideas',
        method: 'POST',
        payload: {id: ideaTempId, title: 'Throwaway idea', rawText: 'Throwaway idea'},
      });
      const rCancel = await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'idea',
        action: 'delete',
        entityId: ideaTempId,
        endpoint: `/api/productivity/ideas/${ideaTempId}`,
        method: 'DELETE',
        payload: null,
      });
      expect(rCancel.coalesced).toBe('cancelled_create');

      // 3. Existing habit: update + update coalesces patches
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'habit',
        action: 'update',
        entityId: 'hab_existing_1',
        endpoint: '/api/productivity/habits/hab_existing_1',
        method: 'PATCH',
        payload: {weeklyTarget: 6},
      });
      const rHabit = await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'habit',
        action: 'update',
        entityId: 'hab_existing_1',
        endpoint: '/api/productivity/habits/hab_existing_1',
        method: 'PATCH',
        payload: {completedDates: ['2026-12-01']},
      });
      expect(rHabit.coalesced).toBe('merged_into_update');
      expect(rHabit.entry?.payload).toEqual({weeklyTarget: 6, completedDates: ['2026-12-01']});

      // 4. Existing idea: update then delete removes prior update
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'idea',
        action: 'update',
        entityId: 'idea_existing_del',
        endpoint: '/api/productivity/ideas/idea_existing_del',
        method: 'PATCH',
        payload: {title: 'Edited before deleting'},
      });
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'idea',
        action: 'delete',
        entityId: 'idea_existing_del',
        endpoint: '/api/productivity/ideas/idea_existing_del',
        method: 'DELETE',
        payload: null,
      });

      const pending = await syncDb.listOutboxEntries(userId);
      expect(pending).toHaveLength(3); // tsk create, habit update, idea delete
      expect(await syncDb.getPendingOutboxCount(userId)).toBe(3);

      // 5. Merge outbox over stale server pull state
      const merged = await syncDb.applyPendingOutboxToArrays(userId, {
        tasks: [] as import('../shared/types.ts').TaskRecord[],
        habits: [
          {
            id: 'hab_existing_1',
            userId,
            title: 'Read 20m',
            category: 'Learning',
            scheduleType: 'daily',
            scheduledDays: [0, 1, 2, 3, 4, 5, 6],
            weeklyTarget: 7,
            reminderTime: null,
            isPaused: false,
            isArchived: false,
            completedDates: [],
            revision: 1,
            deletedAt: null,
            createdAt: '2026-11-01T00:00:00Z',
            updatedAt: '2026-11-01T00:00:00Z',
          },
        ],
        ideas: [
          {
            id: 'idea_existing_del',
            userId,
            title: 'Old idea on server',
            rawText: 'Old idea on server',
            description: '',
            problemIdentified: '',
            proposedSolution: '',
            targetAudience: '',
            inspirationSource: '',
            category: 'General',
            tags: [],
            stage: 'Captured',
            priority: 'medium',
            importanceScore: 3,
            feasibilityScore: 3,
            uniquenessScore: 3,
            impactScore: 3,
            interestScore: 3,
            estimatedCost: '',
            potentialRevenue: '',
            requiredResources: '',
            challenges: '',
            researchNotes: '',
            referenceLinks: [],
            implementationSteps: [],
            relatedIdeaIds: [],
            isFavorite: false,
            isPinned: false,
            revision: 1,
            deletedAt: null,
            createdAt: '2026-11-01T00:00:00Z',
            updatedAt: '2026-11-01T00:00:00Z',
          },
        ],
      });
      expect(merged.tasks.some((t) => t.id === tskId && t.title === 'Offline task finalized')).toBe(true);
      expect(merged.habits[0].weeklyTarget).toBe(6);
      expect(merged.habits[0].completedDates).toEqual(['2026-12-01']);
      expect(merged.ideas).toHaveLength(0);
    } finally {
      syncDb.setCustomIndexedDBForTests(null);
    }
  });

  it('replays offline task, habit, and idea mutations idempotently against Express productivity routes and handles retries cleanly', async () => {
    const express = (await import('express')).default;
    const {productivityRouter} = await import('../server/routes/productivity.ts');
    const {getDb} = await import('../server/db.ts');
    const {ensureInitialTrialForUser} = await import('../server/entitlements.ts');
    const {generateId, generateToken, sha256Hex} = await import('../server/security.ts');
    const syncDb = await import('../src/lib/syncDb.ts');
    const {replaySyncOutbox} = await import('../src/lib/syncReplay.ts');

    const db = getDb();
    const userId = generateId('usr');
    const token = generateToken(24);
    const nowIso = new Date().toISOString();

    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, preferences_json, created_at, updated_at)
      VALUES (?, ?, ?, 'Offline Sync User', 'super_admin', '{"adminPlanCode":"pro"}', ?, ?)
    `).run(userId, `bgsync-${userId}@example.com`, `bgsync-${userId}@example.com`, nowIso, nowIso);
    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    ensureInitialTrialForUser(userRow);

    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      userId,
      sha256Hex(token),
      new Date(Date.now() + 86_400_000).toISOString(),
      nowIso
    );

    const app = express();
    app.use(express.json());
    app.use('/api/productivity', productivityRouter);

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    const idb = createInMemoryIdbFactory();
    syncDb.setCustomIndexedDBForTests(idb);

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const authHeaders = {
        'X-Requested-With': 'NexaDay-SPA',
        Authorization: `Bearer ${token}`,
      };
      const routedFetch: typeof fetch = (input, init) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const resolved = urlStr.startsWith('http') ? urlStr : `${base}${urlStr}`;
        return fetch(resolved, init);
      };

      await syncDb.setActiveSyncUser(userId);
      const tskId = syncDb.generateOfflineEntityId('tsk');
      const habId = syncDb.generateOfflineEntityId('hab');
      const ideaId = syncDb.generateOfflineEntityId('idea');

      // Queue offline mutations for tasks, habits, ideas
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'task',
        action: 'create',
        entityId: tskId,
        endpoint: '/api/productivity/tasks',
        method: 'POST',
        payload: {id: tskId, title: 'Sync me when back online', priority: 'critical'},
      });
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'task',
        action: 'update',
        entityId: tskId,
        endpoint: `/api/productivity/tasks/${tskId}`,
        method: 'PATCH',
        payload: {status: 'completed', actualMinutes: 25},
      });
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'habit',
        action: 'create',
        entityId: habId,
        endpoint: '/api/productivity/habits',
        method: 'POST',
        payload: {id: habId, title: 'Offline journal habit', scheduleType: 'daily', weeklyTarget: 7},
      });
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'idea',
        action: 'create',
        entityId: ideaId,
        endpoint: '/api/productivity/ideas',
        method: 'POST',
        payload: {
          id: ideaId,
          title: 'Offline mobile sync engine',
          rawText: 'Offline mobile sync engine',
          category: 'Engineering',
          importanceScore: 5,
        },
      });

      const replayResult = await replaySyncOutbox({
        source: 'service-worker',
        userId,
        fetchImpl: routedFetch,
        extraHeaders: authHeaders,
      });

      expect(replayResult.syncedCount).toBe(3);
      expect(replayResult.failedCount).toBe(0);
      expect(replayResult.remainingCount).toBe(0);
      expect(replayResult.needsRetry).toBe(false);
      expect(replayResult.syncedEntities.sort()).toEqual(['habit', 'idea', 'task']);

      const meta = await syncDb.getLastBackgroundSyncMeta();
      expect(meta?.source).toBe('service-worker');
      expect(meta?.syncedCount).toBe(3);

      // Verify idempotent POST with same client ID does not duplicate on retry
      const dupRes = await fetch(`${base}/api/productivity/tasks`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...authHeaders},
        body: JSON.stringify({id: tskId, title: 'Duplicate retry', priority: 'low'}),
      });
      expect(dupRes.status).toBe(200);

      const tasksRes = await fetch(`${base}/api/productivity/tasks`, {headers: authHeaders});
      const tasksJson = (await tasksRes.json()) as {tasks: Array<{id: string; status: string}>};
      expect(tasksJson.tasks.filter((t) => t.id === tskId)).toHaveLength(1);
      expect(tasksJson.tasks.find((t) => t.id === tskId)?.status).toBe('completed');

      const habitsRes = await fetch(`${base}/api/productivity/habits`, {headers: authHeaders});
      const habitsJson = (await habitsRes.json()) as {habits: Array<{id: string; title: string}>};
      expect(habitsJson.habits.some((h) => h.id === habId)).toBe(true);

      const ideasRes = await fetch(`${base}/api/productivity/ideas`, {headers: authHeaders});
      const ideasJson = (await ideasRes.json()) as {ideas: Array<{id: string; title: string}>};
      expect(ideasJson.ideas.some((i) => i.id === ideaId)).toBe(true);

      // Transient network failure keeps entry pending with needsRetry: true
      const retryTskId = syncDb.generateOfflineEntityId('tsk');
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'task',
        action: 'create',
        entityId: retryTskId,
        endpoint: '/api/productivity/tasks',
        method: 'POST',
        payload: {id: retryTskId, title: 'Retry me after outage'},
      });

      const failedNetworkResult = await replaySyncOutbox({
        source: 'service-worker',
        userId,
        fetchImpl: async () => new Response(JSON.stringify({error: 'Service unavailable'}), {status: 503}),
      });
      expect(failedNetworkResult.needsRetry).toBe(true);
      expect(failedNetworkResult.remainingCount).toBe(1);

      // Non-retryable 4xx validation error marks failed without blocking subsequent entries
      const badIdeaId = syncDb.generateOfflineEntityId('idea');
      await syncDb.enqueueOutboxMutation({
        userId,
        entityType: 'idea',
        action: 'create',
        entityId: badIdeaId,
        endpoint: '/api/productivity/ideas',
        method: 'POST',
        payload: {id: badIdeaId, rawText: ''},
      });

      const mixedResult = await replaySyncOutbox({
        source: 'service-worker',
        userId,
        fetchImpl: routedFetch,
        extraHeaders: authHeaders,
      });
      expect(mixedResult.syncedCount).toBe(1);
      expect(mixedResult.failedCount).toBe(1);
      expect(mixedResult.remainingCount).toBe(0);
      expect(mixedResult.needsRetry).toBe(false);
    } finally {
      syncDb.setCustomIndexedDBForTests(null);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('registers Background Sync API tag on ServiceWorkerRegistration and preserves fallback when SyncManager is absent', async () => {
    const fsNode = await import('node:fs');
    const pathNode = await import('node:path');
    const {registerProductivityBackgroundSync} = await import('../src/lib/backgroundSync.ts');
    const {SYNC_TAG} = await import('../src/lib/syncDb.ts');

    expect(SYNC_TAG).toBe('nexaday-productivity-sync');

    const swSource = fsNode.readFileSync(pathNode.resolve(process.cwd(), 'src/sw.ts'), 'utf8');
    expect(swSource).toContain("addEventListener('sync'");
    expect(swSource).toContain('SYNC_TAG');
    expect(swSource).toContain('replaySyncOutbox');

    const navObj = (globalThis as any).navigator as Record<string, unknown>;
    const hadServiceWorker = navObj && 'serviceWorker' in navObj;
    const origSwDescriptor = hadServiceWorker
      ? Object.getOwnPropertyDescriptor(navObj, 'serviceWorker')
      : undefined;

    const registeredTags: string[] = [];
    try {
      Object.defineProperty(navObj, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: async () => ({
            active: {postMessage: () => {}},
            sync: {
              register: async (tag: string) => {
                registeredTags.push(tag);
              },
            },
          }),
          ready: Promise.resolve({}),
        },
      });

      const regResult = await registerProductivityBackgroundSync();
      expect(regResult).toEqual({registered: true, mode: 'sync-manager'});
      expect(registeredTags).toEqual(['nexaday-productivity-sync']);

      // Fallback when browser lacks SyncManager (e.g. Safari/Firefox)
      Object.defineProperty(navObj, 'serviceWorker', {
        configurable: true,
        value: {
          getRegistration: async () => ({
            active: {postMessage: () => {}},
          }),
          ready: Promise.resolve({}),
        },
      });
      const fallbackResult = await registerProductivityBackgroundSync();
      expect(fallbackResult).toEqual({registered: false, mode: 'fallback'});
    } finally {
      if (hadServiceWorker && origSwDescriptor) {
        Object.defineProperty(navObj, 'serviceWorker', origSwDescriptor);
      } else {
        delete navObj.serviceWorker;
      }
    }
  });
});

describe('Multi-LLM AI Gateway, Fallback, Privacy, Credits & Admin Control Center', () => {
  async function seedAiTestUser(opts?: {
    role?: string;
    tier?: 'trial' | 'plus' | 'pro';
    expiredTrial?: boolean;
    credits?: number;
    ageVerified?: boolean;
    consentGranted?: boolean;
  }) {
    const {getDb} = await import('../server/db.ts');
    const {ensureInitialTrialForUser} = await import('../server/entitlements.ts');
    const {generateId, generateToken, sha256Hex} = await import('../server/security.ts');
    const db = getDb();
    const userId = generateId('usr');
    const token = generateToken(24);
    const nowIso = new Date().toISOString();
    const role = opts?.role ?? 'customer';
    const tier = opts?.tier ?? 'plus';

    db.prepare(`
      INSERT INTO users (
        id, email, normalized_email, display_name, role,
        age_verified_for_ai, ai_consent_granted, preferences_json, created_at, updated_at
      )
      VALUES (?, ?, ?, 'AI Gateway Tester', ?, ?, ?, '{}', ?, ?)
    `).run(
      userId,
      `ai-${userId}@example.com`,
      `ai-${userId}@example.com`,
      role,
      opts?.ageVerified === false ? 0 : 1,
      opts?.consentGranted ? 1 : 0,
      nowIso,
      nowIso
    );

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    ensureInitialTrialForUser(userRow);

    if (opts?.expiredTrial) {
      const past = new Date(Date.now() - 86_400_000).toISOString();
      db.prepare('UPDATE trial_identities SET trial_end_at = ? WHERE user_id = ?').run(past, userId);
    } else if (tier === 'plus' || tier === 'pro') {
      const planRow = db
        .prepare('SELECT id, version FROM plans WHERE code = ? AND is_active = 1 LIMIT 1')
        .get(tier) as {id: string; version: number} | undefined;
      const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
      db.prepare(`
        INSERT INTO subscriptions (
          id, user_id, plan_id, plan_code, plan_version, billing_interval, status,
          contracted_usd_cents, start_at, end_at, cancel_at_period_end, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'monthly', 'active_subscription', 500, ?, ?, 0, ?, ?)
      `).run(
        generateId('sub'),
        userId,
        planRow?.id || `plan_${tier}_v1`,
        tier,
        planRow?.version ?? 1,
        nowIso,
        future,
        nowIso,
        nowIso
      );
    }

    if (typeof opts?.credits === 'number') {
      db.prepare(`
        INSERT INTO ai_credit_ledger (
          id, user_id, bucket, delta, operation_id, operation_type, status, created_at
        ) VALUES (?, ?, 'promotional', ?, ?, 'test_seed', 'committed', ?)
      `).run(generateId('cred'), userId, opts.credits, generateId('seedop'), nowIso);
    }

    db.prepare(`
      INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      generateId('ses'),
      userId,
      sha256Hex(token),
      new Date(Date.now() + 86_400_000).toISOString(),
      nowIso
    );

    return {userId, token};
  }

  it('routes primary inference to Groq via mocked fetch and charges credits once', async () => {
    const {createSqliteAiStore} = await import('../server/ai/store-sqlite.ts');
    const {executeAiGateway, DEFAULT_ADAPTERS} = await import('../server/ai/gateway.ts');
    const {groqAdapter} = await import('../server/ai/providers/groq.ts');
    const {userId} = await seedAiTestUser({tier: 'plus', credits: 20});

    const store = createSqliteAiStore();
    const initialBal = await store.getCreditBalance(userId);
    let calledUrl = '';

    const mockFetch: typeof fetch = async (input) => {
      calledUrl = String(input);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  suggestedTitle: 'Solar Drip Pilot',
                  summary: 'Structured validation framework for smallholder drip irrigation.',
                  problemIdentified: 'High water waste and manual valve timing.',
                  proposedSolution: 'Solar-timed micro-valve controller.',
                  targetAudience: 'Smallholder vegetable growers',
                  challenges: ['Upfront sensor cost'],
                  actionSteps: [{title: 'Interview 10 farmers', estimatedMinutes: 45, priority: 'high'}],
                  validationQuestions: ['What is current weekly fuel/pump spend?'],
                  disclaimer: 'Verify hardware durability in field trials.',
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: {prompt_tokens: 120, completion_tokens: 180},
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}}
      );
    };

    const res = await executeAiGateway(
      {
        store,
        env: {
          groqApiKey: 'gsk_test_mock_key_123456',
          freeOnly: true,
          fetchImpl: mockFetch,
        },
        adapters: {...DEFAULT_ADAPTERS, groq: groqAdapter},
      },
      {
        user: {
          userId,
          subscriptionTier: 'plus',
          ageVerifiedForAi: true,
          aiConsentGranted: false,
        },
        isAdmin: false,
        request: {
          operationId: `op_groq_${Date.now()}`,
          operationType: 'idea_development',
          genericTopic: 'Solar drip irrigation validation plan',
          privacyClassification: 'generic_public',
        },
      }
    );

    expect(calledUrl).toContain('api.groq.com');
    expect(res.providerId).toBe('groq');
    expect(res.fallbackUsed).toBe(false);
    expect(res.isLocalFallback).toBe(false);
    expect(res.creditsCharged).toBe(2);
    expect(res.structured.suggestedTitle).toBe('Solar Drip Pilot');
    expect(await store.getCreditBalance(userId)).toBe(initialBal - 2);
  });

  it('sequentially falls back Groq -> Gemini -> Cloudflare binding -> OpenRouter :free -> Local Intelligence', async () => {
    const {createSqliteAiStore} = await import('../server/ai/store-sqlite.ts');
    const {executeAiGateway} = await import('../server/ai/gateway.ts');
    const {resetCircuitBreaker} = await import('../server/ai/circuit-breaker.ts');
    const {cloudflareAdapter} = await import('../server/ai/providers/cloudflare.ts');
    const {openrouterAdapter} = await import('../server/ai/providers/openrouter.ts');
    const {localAdapter} = await import('../server/ai/providers/local.ts');
    const {NormalizedAiError} = await import('../server/ai/types.ts');
    const {userId} = await seedAiTestUser({tier: 'plus', credits: 30});

    const store = createSqliteAiStore();
    for (const pid of ['groq', 'gemini', 'cloudflare', 'openrouter'] as const) {
      await resetCircuitBreaker(store, pid);
      await store.updateProvider(pid, {isEnabled: true});
    }

    const callOrder: string[] = [];
    const customAdapters = {
      groq: {
        providerId: 'groq' as const,
        isConfigured: () => true,
        async generate() {
          callOrder.push('groq');
          throw new NormalizedAiError({
            providerId: 'groq',
            category: 'rate_limit',
            statusCode: 429,
            retryAfterSeconds: 2,
            message: 'Groq RPM limit reached',
          });
        },
        async *generateStream() {
          yield {type: 'done' as const};
        },
        async checkHealth() {
          return {ok: false, latencyMs: 1, message: 'rate limited'};
        },
      },
      gemini: {
        providerId: 'gemini' as const,
        isConfigured: () => true,
        async generate() {
          callOrder.push('gemini');
          throw new NormalizedAiError({
            providerId: 'gemini',
            category: 'server_error',
            statusCode: 500,
            message: 'Gemini transient 500',
          });
        },
        async *generateStream() {
          yield {type: 'done' as const};
        },
        async checkHealth() {
          return {ok: false, latencyMs: 1, message: 'down'};
        },
      },
      cloudflare: {
        ...cloudflareAdapter,
        async generate(params: any, env: any) {
          callOrder.push('cloudflare');
          return cloudflareAdapter.generate(params, env);
        },
      },
      openrouter: {
        ...openrouterAdapter,
        async generate(params: any, env: any) {
          callOrder.push('openrouter');
          return openrouterAdapter.generate(params, env);
        },
      },
      local: localAdapter,
    };

    // Case A: Groq + Gemini fail -> Cloudflare Workers AI binding succeeds (charged once)
    const beforeBal = await store.getCreditBalance(userId);
    const cfRes = await executeAiGateway(
      {
        store,
        env: {
          groqApiKey: 'gsk_test_key',
          geminiApiKey: 'AIzaTestKey123456',
          openrouterApiKey: 'sk-or-test-123456',
          freeOnly: true,
          maxRequestAttempts: 8,
          cloudflareAiBinding: {
            async run() {
              return {response: 'Cloudflare Workers AI answer: Break the launch into 3 milestones.'};
            },
          },
        },
        adapters: customAdapters as any,
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_cf_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Launch plan milestones',
          privacyClassification: 'generic_public',
        },
      }
    );

    expect(Array.from(new Set(callOrder))).toEqual(['groq', 'gemini', 'cloudflare']);
    expect(cfRes.providerId).toBe('cloudflare');
    expect(cfRes.fallbackUsed).toBe(true);
    expect(cfRes.creditsCharged).toBe(1);
    expect(await store.getCreditBalance(userId)).toBe(beforeBal - 1);

    // Case B: Cloudflare also fails + OpenRouter :free succeeds via mocked fetch
    for (const pid of ['groq', 'gemini', 'cloudflare', 'openrouter'] as const) {
      await resetCircuitBreaker(store, pid);
      await store.updateProvider(pid, {isEnabled: true});
    }
    callOrder.length = 0;

    const orRes = await executeAiGateway(
      {
        store,
        env: {
          groqApiKey: 'gsk_test_key',
          geminiApiKey: 'AIzaTestKey123456',
          openrouterApiKey: 'sk-or-test-123456',
          freeOnly: true,
          maxRequestAttempts: 8,
          cloudflareAiBinding: {
            async run() {
              throw new Error('Workers AI overloaded');
            },
          },
          fetchImpl: async () =>
            new Response(
              JSON.stringify({
                choices: [{message: {content: 'OpenRouter free tier reply.'}, finish_reason: 'stop'}],
                usage: {prompt_tokens: 40, completion_tokens: 30},
              }),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            ),
        },
        adapters: customAdapters as any,
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_or_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Daily focus prioritization advice',
          privacyClassification: 'generic_public',
        },
      }
    );
    expect(callOrder).toContain('openrouter');
    expect(orRes.providerId).toBe('openrouter');
    expect(orRes.modelId.endsWith(':free')).toBe(true);

    // Case C: All external providers fail -> Local Intelligence succeeds with 0 credits charged!
    for (const pid of ['groq', 'gemini', 'cloudflare', 'openrouter'] as const) {
      await resetCircuitBreaker(store, pid);
      await store.updateProvider(pid, {isEnabled: true});
    }
    const balBeforeLocal = await store.getCreditBalance(userId);
    const localRes = await executeAiGateway(
      {
        store,
        env: {
          groqApiKey: 'gsk_test_key',
          geminiApiKey: 'AIzaTestKey123456',
          openrouterApiKey: 'sk-or-test-123456',
          freeOnly: true,
          maxRequestAttempts: 10,
          cloudflareAiBinding: {
            async run() {
              throw new Error('CF down');
            },
          },
          fetchImpl: async () => new Response('upstream error', {status: 503}),
        },
        adapters: customAdapters as any,
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_loc_${Date.now()}`,
          operationType: 'task_breakdown',
          genericTopic: 'Prepare client onboarding checklist',
          privacyClassification: 'generic_public',
        },
      }
    );
    expect(localRes.providerId).toBe('local');
    expect(localRes.isLocalFallback).toBe(true);
    expect(localRes.creditsCharged).toBe(0);
    expect(await store.getCreditBalance(userId)).toBe(balBeforeLocal);
  });

  it('handles missing keys, invalid 401 auth disabling, timeout, malformed JSON retry, and circuit breaker recovery', async () => {
    const {createSqliteAiStore} = await import('../server/ai/store-sqlite.ts');
    const {executeAiGateway, DEFAULT_ADAPTERS} = await import('../server/ai/gateway.ts');
    const {canAttemptCircuit, recordCircuitFailure, recordCircuitSuccess, resetCircuitBreaker} =
      await import('../server/ai/circuit-breaker.ts');
    const {groqAdapter} = await import('../server/ai/providers/groq.ts');
    const {userId} = await seedAiTestUser({tier: 'plus', credits: 25});
    const store = createSqliteAiStore();

    for (const pid of ['groq', 'gemini', 'cloudflare', 'openrouter'] as const) {
      await resetCircuitBreaker(store, pid);
      await store.updateProvider(pid, {isEnabled: true});
    }

    // 1. Missing API keys -> skips external providers cleanly and falls back to Local Intelligence (0 credits)
    const missingKeysRes = await executeAiGateway(
      {store, env: {freeOnly: true}, adapters: DEFAULT_ADAPTERS},
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_nokey_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Plan a quiet Saturday study routine',
        },
      }
    );
    expect(missingKeysRes.providerId).toBe('local');
    expect(missingKeysRes.creditsCharged).toBe(0);
    expect(missingKeysRes.attempts.some((a) => a.errorCategory === 'unconfigured')).toBe(true);

    // 2. Malformed JSON correction retry on Groq succeeds on 2nd attempt
    let attemptNum = 0;
    const retryRes = await executeAiGateway(
      {
        store,
        env: {
          groqApiKey: 'gsk_valid_key_retry',
          freeOnly: true,
          fetchImpl: async () => {
            attemptNum += 1;
            const content =
              attemptNum === 1
                ? 'Here is invalid non-json {{{'
                : JSON.stringify({
                    suggestedTitle: 'Recovered Plan',
                    summary: 'Valid JSON after retry prompt.',
                    actionSteps: [{title: 'Verify step', estimatedMinutes: 20, priority: 'medium'}],
                    validationQuestions: ['Is scope clear?'],
                    disclaimer: 'Check details.',
                  });
            return new Response(
              JSON.stringify({
                choices: [{message: {content}, finish_reason: 'stop'}],
                usage: {prompt_tokens: 20, completion_tokens: 40},
              }),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          },
        },
        adapters: {...DEFAULT_ADAPTERS, groq: groqAdapter},
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_json_retry_${Date.now()}`,
          operationType: 'task_breakdown',
          genericTopic: 'Organize tax receipts',
        },
      }
    );
    expect(attemptNum).toBe(2);
    expect(retryRes.providerId).toBe('groq');
    expect(retryRes.structured.suggestedTitle).toBe('Recovered Plan');

    // 3. Invalid API key (401) triggers auth_failure, opens circuit, disables provider cleanly
    await resetCircuitBreaker(store, 'groq');
    await store.updateProvider('groq', {isEnabled: true});
    const authFailRes = await executeAiGateway(
      {
        store,
        env: {
          groqApiKey: 'gsk_invalid_secret_401',
          freeOnly: true,
          fetchImpl: async () => new Response('Invalid API Key', {status: 401}),
        },
        adapters: {...DEFAULT_ADAPTERS, groq: groqAdapter},
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_401_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Test invalid key fallback',
        },
      }
    );
    expect(authFailRes.providerId).toBe('local');
    const groqAfter401 = await store.getProvider('groq');
    expect(groqAfter401?.isEnabled).toBe(false);
    expect(groqAfter401?.healthStatus).toBe('disabled');
    expect(groqAfter401?.lastErrorCategory).toBe('auth_failure');

    // Re-enable for circuit breaker state-machine test: closed -> open -> cooldown -> half_open -> closed
    await resetCircuitBreaker(store, 'groq');
    await store.updateProvider('groq', {isEnabled: true});
    const baseMs = Date.now();
    await recordCircuitFailure({
      store,
      providerId: 'groq',
      category: 'timeout',
      errorSummary: 'Timed out',
      failureThreshold: 2,
      cooldownMs: 5000,
      nowMs: baseMs,
    });
    const openRec = await recordCircuitFailure({
      store,
      providerId: 'groq',
      category: 'timeout',
      errorSummary: 'Timed out 2',
      failureThreshold: 2,
      cooldownMs: 5000,
      nowMs: baseMs + 100,
    });
    expect(openRec.state).toBe('open');
    expect((await canAttemptCircuit(store, 'groq', baseMs + 1000)).allowed).toBe(false);
    const halfOpenCheck = await canAttemptCircuit(store, 'groq', baseMs + 6000);
    expect(halfOpenCheck.allowed).toBe(true);
    expect(halfOpenCheck.record.state).toBe('half_open');
    await recordCircuitSuccess(store, 'groq', baseMs + 6100);
    const recovered = await store.getCircuitBreaker('groq');
    expect(recovered?.state).toBe('closed');
    expect(recovered?.failureCount).toBe(0);
  });

  it('enforces privacy blocking for PII/journals, consent gating, free-only lock, and Cloudflare neuron ceilings', async () => {
    const {createSqliteAiStore} = await import('../server/ai/store-sqlite.ts');
    const {executeAiGateway, DEFAULT_ADAPTERS} = await import('../server/ai/gateway.ts');
    const {resetCircuitBreaker} = await import('../server/ai/circuit-breaker.ts');
    const {openrouterAdapter} = await import('../server/ai/providers/openrouter.ts');
    const {evaluateProviderQuotaAndCost} = await import('../server/ai/quota-manager.ts');
    const {userId} = await seedAiTestUser({tier: 'plus', credits: 20, consentGranted: false});
    const store = createSqliteAiStore();

    for (const pid of ['groq', 'gemini', 'cloudflare', 'openrouter'] as const) {
      await resetCircuitBreaker(store, pid);
      await store.updateProvider(pid, {isEnabled: true});
    }

    let externalCalled = false;
    const trackingFetch: typeof fetch = async () => {
      externalCalled = true;
      return new Response('should not reach external provider', {status: 500});
    };

    // 1. Sensitive PII / Private Journal -> never calls external APIs; stays on Local Intelligence
    const piiRes = await executeAiGateway(
      {
        store,
        env: {groqApiKey: 'gsk_valid_test', freeOnly: true, fetchImpl: trackingFetch},
        adapters: DEFAULT_ADAPTERS,
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_pii_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Summarize my private journal and email john.doe@example.com with my password',
        },
      }
    );
    expect(externalCalled).toBe(false);
    expect(piiRes.providerId).toBe('local');
    expect(piiRes.privacyClassification).toBe('sensitive_personal');
    expect(piiRes.creditsCharged).toBe(0);

    // 2. OpenRouter blocks paid models & openrouter/auto in free-only mode
    await expect(
      openrouterAdapter.generate(
        {
          model: {
            id: 'bad',
            providerId: 'openrouter',
            modelId: 'openrouter/auto',
            displayName: 'Auto',
            capabilities: ['chat'],
            contextWindow: 8000,
            maxInputTokens: 4000,
            maxOutputTokens: 1000,
            supportsStructuredOutput: true,
            supportsStreaming: true,
            isFreeTier: false,
            isCommercialUseAllowed: true,
            privacyTier: 'restricted',
            regionalAvailability: 'global',
            rpmLimit: 10,
            tpmLimit: 1000,
            estimatedInputCostPer1m: 1,
            estimatedOutputCostPer1m: 1,
            isEnabled: true,
            routingPriority: 1,
            featureTags: ['chat'],
            updatedAt: new Date().toISOString(),
          },
          systemPrompt: 'sys',
          userPrompt: 'hi',
          messages: [{role: 'user', content: 'hi'}],
          maxOutputTokens: 200,
          temperature: 0.5,
          expectJson: false,
          timeoutMs: 3000,
        },
        {openrouterApiKey: 'sk-or-test-key', freeOnly: true}
      )
    ).rejects.toThrow(/disabled/i);

    // 3. Cloudflare daily neuron ceiling enforcement
    const cfProvider = (await store.getProvider('cloudflare'))!;
    const cfModel = (await store.listModels('cloudflare'))[0]!;
    const dayKey = new Date().toISOString().slice(0, 10);
    await store.incrementQuotaUsage({
      providerId: 'cloudflare',
      windowType: 'day',
      windowKey: dayKey,
      requestsDelta: 5,
      failedDelta: 0,
      inputTokensDelta: 100,
      outputTokensDelta: 100,
      neuronsDelta: cfProvider.dailyNeuronLimit,
      estimatedCostDelta: 0,
      isEstimated: true,
    });
    const quotaGate = await evaluateProviderQuotaAndCost({
      store,
      provider: cfProvider,
      model: cfModel,
      env: {freeOnly: true},
    });
    expect(quotaGate.allowed).toBe(false);
    expect(quotaGate.category).toBe('quota_exhausted');
  });

  it('streams SSE tokens cleanly and refunds reserved credits on mid-stream interruption without splicing', async () => {
    const {createSqliteAiStore} = await import('../server/ai/store-sqlite.ts');
    const {streamAiGateway} = await import('../server/ai/gateway.ts');
    const {resetCircuitBreaker} = await import('../server/ai/circuit-breaker.ts');
    const {NormalizedAiError} = await import('../server/ai/types.ts');
    const {userId} = await seedAiTestUser({tier: 'plus', credits: 15});
    const store = createSqliteAiStore();
    await resetCircuitBreaker(store, 'groq');
    await store.updateProvider('groq', {isEnabled: true});

    const beforeCredits = await store.getCreditBalance(userId);
    const okEvents: Array<{type: string; delta?: string; creditsCharged?: number}> = [];
    for await (const ev of streamAiGateway(
      {
        store,
        env: {groqApiKey: 'gsk_stream_ok', freeOnly: true},
        adapters: {
          groq: {
            providerId: 'groq',
            isConfigured: () => true,
            async generate() {
              throw new Error('unused');
            },
            async *generateStream() {
              yield {type: 'delta', delta: 'Step 1: '};
              yield {type: 'delta', delta: 'Focus.'};
              yield {
                type: 'done',
                usage: {
                  inputTokens: 15,
                  outputTokens: 10,
                  neuronsUsed: 0,
                  estimatedCostUsd: 0,
                  isEstimatedUsage: false,
                },
              };
            },
            async checkHealth() {
              return {ok: true, latencyMs: 5, message: 'ok'};
            },
          },
          gemini: (await import('../server/ai/providers/gemini.ts')).geminiAdapter,
          cloudflare: (await import('../server/ai/providers/cloudflare.ts')).cloudflareAdapter,
          openrouter: (await import('../server/ai/providers/openrouter.ts')).openrouterAdapter,
          local: (await import('../server/ai/providers/local.ts')).localAdapter,
        },
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_stream_ok_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Give me one focus tip',
        },
      }
    )) {
      okEvents.push(ev as any);
    }

    expect(okEvents.some((e) => e.type === 'meta')).toBe(true);
    expect(okEvents.filter((e) => e.type === 'delta').map((e) => e.delta).join('')).toBe('Step 1: Focus.');
    expect(okEvents.find((e) => e.type === 'done')?.creditsCharged).toBe(1);
    expect(await store.getCreditBalance(userId)).toBe(beforeCredits - 1);

    // Mid-stream interruption after partial token emits clean error event with refunded=true & refunds credit
    const balBeforeFail = await store.getCreditBalance(userId);
    const failEvents: Array<{type: string; refunded?: boolean}> = [];
    for await (const ev of streamAiGateway(
      {
        store,
        env: {groqApiKey: 'gsk_stream_fail', freeOnly: true},
        adapters: {
          groq: {
            providerId: 'groq',
            isConfigured: () => true,
            async generate() {
              throw new Error('unused');
            },
            async *generateStream() {
              yield {type: 'delta', delta: 'Partial token...'};
              throw new NormalizedAiError({
                providerId: 'groq',
                category: 'network_error',
                message: 'Upstream socket closed mid-stream',
              });
            },
            async checkHealth() {
              return {ok: true, latencyMs: 5, message: 'ok'};
            },
          },
          gemini: (await import('../server/ai/providers/gemini.ts')).geminiAdapter,
          cloudflare: (await import('../server/ai/providers/cloudflare.ts')).cloudflareAdapter,
          openrouter: (await import('../server/ai/providers/openrouter.ts')).openrouterAdapter,
          local: (await import('../server/ai/providers/local.ts')).localAdapter,
        },
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_stream_err_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Simulate mid-stream drop',
        },
      }
    )) {
      failEvents.push(ev as any);
    }

    const errEvent = failEvents.find((e) => e.type === 'error');
    expect(errEvent?.refunded).toBe(true);
    expect(await store.getCreditBalance(userId)).toBe(balBeforeFail);
  });

  it('serves Super Admin AI Control Center endpoints with audit logs and blocks expired accounts', async () => {
    const express = (await import('express')).default;
    const {adminRouter} = await import('../server/routes/admin.ts');
    const {requireAuth, requireProductivityAccess} = await import('../server/middleware.ts');

    const admin = await seedAiTestUser({role: 'super_admin', tier: 'pro', credits: 100});
    const expired = await seedAiTestUser({role: 'customer', tier: 'trial', expiredTrial: true});

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.post('/api/ai/generate', requireAuth, requireProductivityAccess, (_req, res) => {
      res.json({ok: true});
    });

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as import('node:net').AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const adminHeaders = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'NexaDay-SPA',
        Authorization: `Bearer ${admin.token}`,
      };

      // 1. Expired account blocked from AI gateway
      const expRes = await fetch(`${base}/api/ai/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'NexaDay-SPA',
          Authorization: `Bearer ${expired.token}`,
        },
        body: JSON.stringify({operationType: 'chat', genericTopic: 'hello'}),
      });
      expect(expRes.status).toBe(403);

      // 2. Admin AI overview
      const ovRes = await fetch(`${base}/api/admin/ai/overview?period=daily`, {headers: adminHeaders});
      expect(ovRes.status).toBe(200);
      const ovJson = (await ovRes.json()) as {
        providers: Array<{id: string; breakerState: string; failureCount: number}>;
        models: Array<{id: string}>;
        emergencySettings: {ai_free_only: boolean};
      };
      expect(ovJson.providers.map((p) => p.id)).toContain('groq');
      expect(ovJson.providers[0].breakerState).toBeTruthy();
      expect(typeof ovJson.providers[0].failureCount).toBe('number');
      expect(ovJson.models.length).toBeGreaterThanOrEqual(6);
      expect(ovJson.emergencySettings.ai_free_only).toBe(true);

      // 3. Provider toggle + emergency switch + credit grant + audit log check
      const patchProv = await fetch(`${base}/api/admin/ai/providers/openrouter`, {
        method: 'PATCH',
        headers: adminHeaders,
        body: JSON.stringify({rateLimitRpm: 15}),
      });
      expect(patchProv.status).toBe(200);

      const grantRes = await fetch(`${base}/api/admin/ai/credits/grant`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          userId: expired.userId,
          bucket: 'promotional',
          amount: 25,
          reason: 'Winback bonus credits',
        }),
      });
      expect(grantRes.status).toBe(200);

      const ovAfter = await fetch(`${base}/api/admin/ai/overview?period=daily`, {headers: adminHeaders});
      const ovAfterJson = (await ovAfter.json()) as {
        analytics: {recentConfigAudits: Array<{action: string; target_id: string}>};
      };
      expect(
        ovAfterJson.analytics.recentConfigAudits.some(
          (a) => a.action === 'AI_CREDITS_GRANTED' && a.target_id === expired.userId
        )
      ).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('recovers from Groq HTTP 404 model_not_found by falling back to accessible Groq models and self-healing health check', async () => {
    const {createSqliteAiStore} = await import('../server/ai/store-sqlite.ts');
    const {executeAiGateway, DEFAULT_ADAPTERS} = await import('../server/ai/gateway.ts');
    const {runProviderHealthCheckWithSelfHeal} = await import('../server/ai/health-tester.ts');
    const {resetCircuitBreaker} = await import('../server/ai/circuit-breaker.ts');
    const {groqAdapter} = await import('../server/ai/providers/groq.ts');
    const {userId} = await seedAiTestUser({tier: 'plus', credits: 20});
    const store = createSqliteAiStore();
    await resetCircuitBreaker(store, 'groq');
    await store.updateProvider('groq', {isEnabled: true});

    // Force chat route to prefer llama-3.3-70b-versatile which will 404 on this mocked project key
    const chatRoute = (await store.getFeatureRoute('chat'))!;
    await store.upsertFeatureRoute({
      ...chatRoute,
      preferredProviderId: 'groq',
      preferredModelId: 'llama-3.3-70b-versatile',
      updatedAt: new Date().toISOString(),
    });

    const attemptedGroqModels: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            data: [{id: 'openai/gpt-oss-20b', active: true}, {id: 'whisper-large-v3', active: true}],
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}}
        );
      }
      const parsed = JSON.parse(String(init?.body || '{}')) as {model?: string};
      attemptedGroqModels.push(parsed.model || '');
      if (parsed.model === 'llama-3.3-70b-versatile') {
        return new Response(
          JSON.stringify({
            error: {
              message: 'The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.',
              type: 'invalid_request_error',
              code: 'model_not_found',
            },
          }),
          {status: 404, headers: {'Content-Type': 'application/json'}}
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{message: {content: 'Groq alternate model succeeded.'}, finish_reason: 'stop'}],
          usage: {prompt_tokens: 20, completion_tokens: 15},
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}}
      );
    };

    const res = await executeAiGateway(
      {
        store,
        env: {groqApiKey: 'gsk_project_restricted', freeOnly: true, fetchImpl: mockFetch},
        adapters: {...DEFAULT_ADAPTERS, groq: groqAdapter},
      },
      {
        user: {userId, subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: false},
        isAdmin: false,
        request: {
          operationId: `op_404_heal_${Date.now()}`,
          operationType: 'chat',
          genericTopic: 'Plan focused afternoon sprint',
        },
      }
    );

    expect(attemptedGroqModels[0]).toBe('llama-3.3-70b-versatile');
    expect(attemptedGroqModels.length).toBeGreaterThanOrEqual(2);
    expect(res.providerId).toBe('groq');
    expect(res.modelId).not.toBe('llama-3.3-70b-versatile');
    expect(res.creditsCharged).toBe(1);

    // Self-heal health test: re-enable 70b temporarily as top priority and make ALL non-gpt-oss models 404
    await store.updateModel('mdl_groq_llama_3_3_70b', {isEnabled: true, routingPriority: 1});
    const healthRes = await runProviderHealthCheckWithSelfHeal({
      providerId: 'groq',
      store,
      env: {
        groqApiKey: 'gsk_project_restricted',
        fetchImpl: async (input, init) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.endsWith('/models')) {
            return new Response(
              JSON.stringify({data: [{id: 'openai/gpt-oss-20b', active: true}]}),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          }
          const parsed = JSON.parse(String(init?.body || '{}')) as {model?: string};
          if (parsed.model === 'openai/gpt-oss-20b') {
            return new Response(
              JSON.stringify({choices: [{message: {content: 'OK'}}]}),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          }
          return new Response(
            JSON.stringify({error: {code: 'model_not_found', message: 'does not exist'}}),
            {status: 404, headers: {'Content-Type': 'application/json'}}
          );
        },
      },
    });

    expect(healthRes.ok).toBe(true);
    expect(healthRes.testedModelId).toBe('openai/gpt-oss-20b');
    expect(healthRes.disabledInaccessibleModels).toContain('llama-3.3-70b-versatile');
    const breakerAfter = await store.getCircuitBreaker('groq');
    expect(breakerAfter?.state).toBe('closed');
    expect(breakerAfter?.failureCount).toBe(0);

    // OpenRouter self-heal: when existing :free slugs 404, discover live $0 :free model and activate
    const orHealth = await runProviderHealthCheckWithSelfHeal({
      providerId: 'openrouter',
      store,
      env: {
        openrouterApiKey: 'sk-or-test-key-123',
        fetchImpl: async (input, init) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.endsWith('/models')) {
            return new Response(
              JSON.stringify({
                data: [
                  {id: 'openai/gpt-5-paid', pricing: {prompt: '0.00001', completion: '0.00003'}},
                  {id: 'nvidia/nemotron-3-ultra-550b-a55b:free', pricing: {prompt: '0', completion: '0'}},
                ],
              }),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          }
          const parsed = JSON.parse(String(init?.body || '{}')) as {model?: string};
          if (parsed.model === 'nvidia/nemotron-3-ultra-550b-a55b:free') {
            return new Response(
              JSON.stringify({choices: [{message: {content: 'OK'}}]}),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          }
          return new Response(
            JSON.stringify({error: {message: 'This model is unavailable for free.', code: 404}}),
            {status: 404, headers: {'Content-Type': 'application/json'}}
          );
        },
      },
    });
    expect(orHealth.ok).toBe(true);
    expect(orHealth.testedModelId).toBe('nvidia/nemotron-3-ultra-550b-a55b:free');
    expect(orHealth.discoveredModels).not.toContain('openai/gpt-5-paid');

    // Cloudflare REST HTTP 401 code 10000 returns actionable auth_failure guidance
    const cfHealth = await runProviderHealthCheckWithSelfHeal({
      providerId: 'cloudflare',
      store,
      env: {
        cloudflareAccountId: '0123456789abcdef0123456789abcdef',
        cloudflareApiToken: 'bad_token_123456',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              result: null,
              success: false,
              errors: [{code: 10000, message: 'Authentication error'}],
            }),
            {status: 401, headers: {'Content-Type': 'application/json'}}
          ),
      },
    });
    expect(cfHealth.ok).toBe(false);
    expect(cfHealth.category).toBe('auth_failure');
    expect(cfHealth.message).toContain('Workers AI');

    // Active user token with 0 accessible accounts produces exact permission/account-scope guidance
    const cfZeroAcctHealth = await runProviderHealthCheckWithSelfHeal({
      providerId: 'cloudflare',
      store,
      env: {
        cloudflareAccountId: '0123456789abcdef0123456789abcdef',
        cloudflareApiToken: 'cfut_mock_active_token_without_accounts',
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.endsWith('/user/tokens/verify')) {
            return new Response(
              JSON.stringify({success: true, result: {status: 'active'}}),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          }
          if (url.includes('/client/v4/accounts?per_page=')) {
            return new Response(
              JSON.stringify({success: true, result: []}),
              {status: 200, headers: {'Content-Type': 'application/json'}}
            );
          }
          return new Response(
            JSON.stringify({
              result: null,
              success: false,
              errors: [{code: 10000, message: 'Authentication error'}],
            }),
            {status: 401, headers: {'Content-Type': 'application/json'}}
          );
        },
      },
    });
    expect(cfZeroAcctHealth.ok).toBe(false);
    expect(cfZeroAcctHealth.category).toBe('auth_failure');
    expect(cfZeroAcctHealth.message).toContain('0 accessible accounts');

    // Gemini 404 NOT_FOUND normalizes to unsupported_capability and fetchAccessibleGeminiModels picks public free models
    const {normalizeThrownError} = await import('../server/ai/providers/http-utils.ts');
    const {fetchAccessibleGeminiModels} = await import('../server/ai/providers/gemini.ts');
    const gem404 = normalizeThrownError(
      'gemini',
      new Error('{"error":{"code":404,"message":"models/gemini-4-hydrogen is not found","status":"NOT_FOUND"}}')
    );
    expect(gem404.category).toBe('unsupported_capability');
    expect(gem404.retryable).toBe(true);

    const discoveredGem = await fetchAccessibleGeminiModels({
      geminiApiKey: 'AIzaSyTestPublicGeminiKey12345',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            models: [
              {name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent']},
              {name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent']},
              {name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent']},
            ],
          }),
          {status: 200, headers: {'Content-Type': 'application/json'}}
        ),
    });
    expect(discoveredGem).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);

    // String "false" for ai_emergency_shutdown must NOT trigger system-administration disablement
    const {assertGatewayAllowedForUser} = await import('../server/ai/gateway.ts');
    const mockStore = {
      async getSystemSetting<T>(key: string, fallback: T): Promise<T> {
        if (key === 'ai_enabled') return 'true' as unknown as T;
        if (key === 'ai_emergency_shutdown') return 'false' as unknown as T;
        if (key === 'ai_trial_allowed') return 'true' as unknown as T;
        return fallback;
      },
      async getUserDailyRequestCount() {
        return 0;
      },
      async listQuotaUsageForWindow() {
        return [];
      },
    } as any;
    await expect(
      assertGatewayAllowedForUser({
        store: mockStore,
        user: {userId: 'u_test', subscriptionTier: 'plus', ageVerifiedForAi: true, aiConsentGranted: true, timezone: 'UTC'},
        isAdmin: false,
      })
    ).resolves.toBeUndefined();
  });
});

describe('Pre-Checkout Coupon Validation & 100% Free Coupon Activation', () => {
  it('validates coupons before payment, enforces plan restrictions, activates 100% coupons without Paystack, and blocks quote reuse', async () => {
    const {getDb} = await import('../server/db.ts');
    const {
      validateCouponForUser,
      createPaymentQuotation,
      initializePaystackOrder,
    } = await import('../server/billing.ts');
    const {resolveUserEntitlement} = await import('../server/entitlements.ts');
    const {generateId} = await import('../server/security.ts');
    type TestUserRow = import('../server/entitlements.ts').UserRow;

    const db = getDb();
    const userId = generateId('usr');
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO users (id, email, normalized_email, display_name, role, created_at, updated_at)
      VALUES (?, ?, ?, 'Coupon Tester', 'customer', ?, ?)
    `).run(userId, `cpn-${userId}@example.com`, `cpn-${userId}@example.com`, nowIso, nowIso);

    db.prepare(`
      INSERT INTO exchange_rates (id, base_currency, target_currency, rate, provider, fetched_at, is_override, status)
      VALUES (?, 'USD', 'GHS', 15.0, 'test_seed', ?, 0, 'active')
    `).run(generateId('fx'), nowIso);

    const save25Id = generateId('cpn');
    db.prepare(`
      INSERT INTO coupons (
        id, code, discount_type, discount_value, plan_restriction,
        first_payment_only, max_redemptions, redemption_count, per_user_limit, is_active, created_at
      ) VALUES (?, 'SAVE25_TEST', 'percent', 25, NULL, 0, 10, 0, 2, 1, ?)
    `).run(save25Id, nowIso);

    const proOnlyId = generateId('cpn');
    db.prepare(`
      INSERT INTO coupons (
        id, code, discount_type, discount_value, plan_restriction,
        first_payment_only, max_redemptions, redemption_count, per_user_limit, is_active, created_at
      ) VALUES (?, 'PROONLY_TEST', 'percent', 40, 'pro', 0, 10, 0, 1, 1, ?)
    `).run(proOnlyId, nowIso);

    const free100Id = generateId('cpn');
    db.prepare(`
      INSERT INTO coupons (
        id, code, discount_type, discount_value, plan_restriction,
        first_payment_only, max_redemptions, redemption_count, per_user_limit, is_active, created_at
      ) VALUES (?, 'FREE100_TEST', 'percent', 100, NULL, 0, 5, 0, 1, 1, ?)
    `).run(free100Id, nowIso);

    // 1. Pre-payment preview calculation
    const preview = validateCouponForUser({
      userId,
      couponCode: 'save25_test',
      planCode: 'pro',
      billingInterval: 'monthly',
    });
    expect(preview.code).toBe('SAVE25_TEST');
    expect(preview.usdBaseCents).toBe(1000);
    expect(preview.usdDiscountCents).toBe(250);
    expect(preview.finalUsdCents).toBe(750);

    // 2. Plan restriction enforcement
    expect(() =>
      validateCouponForUser({
        userId,
        couponCode: 'PROONLY_TEST',
        planCode: 'plus',
        billingInterval: 'monthly',
      })
    ).toThrow(/restricted to the pro plan/i);

    // 3. 100% coupon quotation + direct activation even with Paystack secret unset
    const freeQuote = await createPaymentQuotation({
      userId,
      planCode: 'pro',
      billingInterval: 'monthly',
      couponCode: 'FREE100_TEST',
    });
    expect(freeQuote.usdBaseCents).toBe(1000);
    expect(freeQuote.usdDiscountCents).toBe(1000);
    expect(freeQuote.finalUsdCents).toBe(0);
    expect(freeQuote.payableGhs).toBe(0);
    expect(freeQuote.paystackPesewas).toBe(0);

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as TestUserRow;
    const prevSecret = process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    try {
      const idempKey = `idemp_${generateId('k')}`;
      const result = await initializePaystackOrder({
        user: userRow,
        quotationId: freeQuote.quotationId,
        idempotencyKey: idempKey,
        callbackUrl: 'http://127.0.0.1:3000/billing?verify=1',
      });
      expect(result.freeWithCoupon).toBe(true);
      expect(result.status).toBe('verified');
      expect(result.payableGhs).toBe(0);
      expect(result.paystackPesewas).toBe(0);
      expect(result.authorizationUrl).toBeNull();

      // Idempotent retry preserves freeWithCoupon
      const retryResult = await initializePaystackOrder({
        user: userRow,
        quotationId: freeQuote.quotationId,
        idempotencyKey: idempKey,
        callbackUrl: 'http://127.0.0.1:3000/billing?verify=1',
      });
      expect(retryResult.freeWithCoupon).toBe(true);
      expect(retryResult.orderId).toBe(result.orderId);

      // Reusing same converted quotationId with a fresh idempotencyKey fails
      await expect(
        initializePaystackOrder({
          user: userRow,
          quotationId: freeQuote.quotationId,
          idempotencyKey: `idemp_${generateId('k')}`,
          callbackUrl: 'http://127.0.0.1:3000/billing?verify=1',
        })
      ).rejects.toThrow(/already been used/i);

      // Subscription is immediately active on Pro and coupon redemption_count incremented
      const updatedUser = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as unknown as TestUserRow;
      const entitlement = resolveUserEntitlement(updatedUser);
      expect(entitlement.planCode).toBe('pro');
      expect(entitlement.accessState).toBe('active_subscription');
      expect(entitlement.hasProductivityAccess).toBe(true);

      const couponAfter = db
        .prepare('SELECT redemption_count FROM coupons WHERE id = ?')
        .get(free100Id) as {redemption_count: number};
      expect(couponAfter.redemption_count).toBe(1);
    } finally {
      if (prevSecret !== undefined) {
        process.env.PAYSTACK_SECRET_KEY = prevSecret;
      }
    }
  });
});

