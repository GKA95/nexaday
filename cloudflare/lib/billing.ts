import crypto from 'node:crypto';
import {
  calculateGhsFromUsdCents,
  type BillingInterval,
  type PlanCode,
} from '../../shared/types.ts';
import type {D1Database, D1PreparedStatement, Env, UserRow} from '../types.ts';
import {getSystemSetting, trackAnalyticsEvent, writeAuditLog} from './db.ts';
import {getPlanByCode, resolveUserEntitlement} from './entitlements.ts';
import {getLatestApprovedExchangeRate} from './exchange.ts';
import {generateId, sha256Hex} from './security.ts';

export interface ValidatedCouponPreview {
  id: string;
  code: string;
  discountType: 'percent' | 'fixed_usd_cents';
  discountValue: number;
  planRestriction: string | null;
  usdBaseCents?: number;
  usdDiscountCents?: number;
  finalUsdCents?: number;
}

export async function validateCouponForUser(
  db: D1Database,
  params: {
    userId: string;
    couponCode: string;
    planCode?: Exclude<PlanCode, 'trial'>;
    billingInterval?: Exclude<BillingInterval, 'trial'>;
  }
): Promise<ValidatedCouponPreview> {
  const code = params.couponCode.trim().toUpperCase();
  if (!code) {
    throw new Error('Please enter a coupon code.');
  }

  const coupon = await db
    .prepare('SELECT * FROM coupons WHERE code = ? AND is_active = 1')
    .bind(code)
    .first<{
      id: string;
      code: string;
      discount_type: 'percent' | 'fixed_usd_cents';
      discount_value: number;
      plan_restriction: string | null;
      first_payment_only: number;
      max_redemptions: number | null;
      redemption_count: number;
      per_user_limit: number;
      expires_at: string | null;
    }>();

  if (!coupon) {
    throw new Error('Coupon code is invalid or inactive.');
  }
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() <= Date.now()) {
    throw new Error('This coupon code has expired.');
  }
  if (
    coupon.max_redemptions !== null &&
    coupon.redemption_count >= coupon.max_redemptions
  ) {
    throw new Error('This coupon has reached its maximum redemption limit.');
  }
  if (params.planCode && coupon.plan_restriction && coupon.plan_restriction !== params.planCode) {
    throw new Error(`Coupon is restricted to the ${coupon.plan_restriction} plan.`);
  }
  if (coupon.first_payment_only === 1) {
    const priorPaid = await db
      .prepare("SELECT COUNT(*) as cnt FROM payment_orders WHERE user_id = ? AND status = 'verified'")
      .bind(params.userId)
      .first<{cnt: number}>();
    if ((priorPaid?.cnt ?? 0) > 0) {
      throw new Error('This coupon is valid on first payment only.');
    }
  }
  const userUses = await db
    .prepare(
      `SELECT COUNT(*) as cnt FROM payment_quotations q
       JOIN payment_orders o ON o.quotation_id = q.id
       WHERE q.user_id = ? AND q.coupon_code = ? AND o.status = 'verified'`
    )
    .bind(params.userId, code)
    .first<{cnt: number}>();
  if ((userUses?.cnt ?? 0) >= coupon.per_user_limit) {
    throw new Error('You have already used this coupon code.');
  }

  let usdBaseCents: number | undefined;
  let usdDiscountCents: number | undefined;
  let finalUsdCents: number | undefined;

  if (params.planCode) {
    const plan = await getPlanByCode(db, params.planCode);
    if (plan && plan.isActive) {
      const interval = params.billingInterval || 'monthly';
      usdBaseCents = interval === 'annual' ? plan.usdAnnualCents : plan.usdMonthlyCents;
      const rawDiscount =
        coupon.discount_type === 'percent'
          ? Math.round((usdBaseCents * coupon.discount_value) / 100)
          : coupon.discount_value;
      usdDiscountCents = Math.min(usdBaseCents, Math.max(0, rawDiscount));
      finalUsdCents = Math.max(0, usdBaseCents - usdDiscountCents);
    }
  }

  return {
    id: coupon.id,
    code: coupon.code,
    discountType: coupon.discount_type,
    discountValue: coupon.discount_value,
    planRestriction: coupon.plan_restriction,
    usdBaseCents,
    usdDiscountCents,
    finalUsdCents,
  };
}

export async function createPaymentQuotation(
  db: D1Database,
  params: {
    userId: string;
    planCode: Exclude<PlanCode, 'trial'>;
    billingInterval: Exclude<BillingInterval, 'trial'>;
    couponCode?: string;
  }
) {
  const plan = await getPlanByCode(db, params.planCode);
  if (!plan || !plan.isActive) {
    throw new Error('Selected subscription plan is not available.');
  }

  const rateInfo = await getLatestApprovedExchangeRate(db);
  if (!rateInfo || !rateInfo.isAvailable) {
    throw new Error(
      'Exchange rate service is temporarily unavailable or stale. Checkout is paused until a verified USD/GHS rate is available.'
    );
  }

  const usdBaseCents =
    params.billingInterval === 'annual' ? plan.usdAnnualCents : plan.usdMonthlyCents;

  let usdDiscountCents = 0;
  let appliedCouponCode: string | null = null;

  if (params.couponCode && params.couponCode.trim()) {
    const validated = await validateCouponForUser(db, {
      userId: params.userId,
      couponCode: params.couponCode,
      planCode: params.planCode,
      billingInterval: params.billingInterval,
    });
    usdDiscountCents = validated.usdDiscountCents ?? 0;
    appliedCouponCode = validated.code;
  }

  const converted = calculateGhsFromUsdCents(usdBaseCents, rateInfo.rate, usdDiscountCents);
  const validityMinutes = await getSystemSetting<number>(db, 'quotation_validity_minutes', 15);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + validityMinutes * 60 * 1000).toISOString();
  const id = generateId('quote');

  await db
    .prepare(
      `INSERT INTO payment_quotations (
         id, user_id, plan_id, plan_code, plan_version, billing_interval,
         usd_base_cents, coupon_code, usd_discount_cents, final_usd_cents,
         exchange_rate_id, applied_rate, rate_source, rate_timestamp,
         payable_ghs, paystack_pesewas, currency, status, expires_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'GHS', 'open', ?, ?)`
    )
    .bind(
      id,
      params.userId,
      plan.id,
      plan.code,
      plan.version,
      params.billingInterval,
      converted.usdBaseCents,
      appliedCouponCode,
      converted.usdDiscountCents,
      converted.finalUsdCents,
      rateInfo.id,
      rateInfo.rate,
      rateInfo.provider,
      rateInfo.fetchedAt,
      converted.payableGhs,
      converted.paystackPesewas,
      expiresAt,
      now.toISOString()
    )
    .run();

  return {
    quotationId: id,
    planCode: plan.code,
    planName: plan.name,
    billingInterval: params.billingInterval,
    usdBaseCents: converted.usdBaseCents,
    usdDiscountCents: converted.usdDiscountCents,
    finalUsdCents: converted.finalUsdCents,
    couponCode: appliedCouponCode,
    appliedRate: rateInfo.rate,
    rateSource: rateInfo.provider,
    rateTimestamp: rateInfo.fetchedAt,
    payableGhs: converted.payableGhs,
    paystackPesewas: converted.paystackPesewas,
    currency: 'GHS' as const,
    expiresAt,
    validityMinutes,
  };
}

export async function initializePaystackOrder(
  db: D1Database,
  env: Env,
  params: {
    user: UserRow;
    quotationId: string;
    idempotencyKey: string;
    callbackUrl: string;
  }
) {
  const existingOrder = await db
    .prepare('SELECT * FROM payment_orders WHERE idempotency_key = ? AND user_id = ?')
    .bind(params.idempotencyKey, params.user.id)
    .first<{
      id: string;
      payment_reference: string;
      payable_ghs: number;
      paystack_pesewas: number;
      status: string;
      paystack_access_code: string | null;
    }>();

  if (existingOrder) {
    return {
      orderId: existingOrder.id,
      reference: existingOrder.payment_reference,
      payableGhs: existingOrder.payable_ghs,
      paystackPesewas: existingOrder.paystack_pesewas,
      status: existingOrder.status,
      freeWithCoupon:
        existingOrder.status === 'verified' && existingOrder.paystack_pesewas === 0,
      accessCode: existingOrder.paystack_access_code,
      authorizationUrl: null,
      paystackConfigured: Boolean(env.PAYSTACK_SECRET_KEY),
    };
  }

  const quote = await db
    .prepare('SELECT * FROM payment_quotations WHERE id = ? AND user_id = ?')
    .bind(params.quotationId, params.user.id)
    .first<{
      id: string;
      plan_code: Exclude<PlanCode, 'trial'>;
      billing_interval: Exclude<BillingInterval, 'trial'>;
      usd_base_cents: number;
      usd_discount_cents: number;
      final_usd_cents: number;
      applied_rate: number;
      rate_source: string;
      payable_ghs: number;
      paystack_pesewas: number;
      status: string;
      expires_at: string;
    }>();

  if (!quote) {
    throw new Error('Payment quotation not found.');
  }
  if (quote.status !== 'open') {
    throw new Error('This payment quotation has already been used. Please select your plan again.');
  }
  if (new Date(quote.expires_at).getTime() <= Date.now()) {
    throw new Error('Payment quotation has expired. Please refresh your quote to continue.');
  }

  const orderId = generateId('ord');
  const reference = `NXD-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const nowIso = new Date().toISOString();

  // If a 100% coupon reduces payable amount to 0, activate subscription directly without Paystack
  if (quote.final_usd_cents <= 0 || quote.paystack_pesewas <= 0) {
    await db.batch([
      db
        .prepare(
          `INSERT INTO payment_orders (
             id, quotation_id, user_id, idempotency_key, payment_reference,
             plan_code, billing_interval, usd_base_cents, usd_discount_cents,
             final_usd_cents, applied_rate, rate_source, payable_ghs,
             paystack_pesewas, currency, status, paystack_access_code,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, 0, 'GHS', 'pending', NULL, ?, ?)`
        )
        .bind(
          orderId,
          quote.id,
          params.user.id,
          params.idempotencyKey,
          reference,
          quote.plan_code,
          quote.billing_interval,
          quote.usd_base_cents,
          quote.usd_discount_cents,
          quote.applied_rate,
          quote.rate_source,
          nowIso,
          nowIso
        ),
      db.prepare("UPDATE payment_quotations SET status = 'converted' WHERE id = ?").bind(quote.id),
    ]);
    await activatePaidSubscriptionForOrder(db, env, orderId, 'coupon_100', 0);

    return {
      orderId,
      reference,
      payableGhs: 0,
      paystackPesewas: 0,
      status: 'verified',
      freeWithCoupon: true,
      accessCode: null,
      authorizationUrl: null,
      paystackConfigured: true,
    };
  }

  const secretKey = env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    throw new Error(
      'PAYSTACK_NOT_CONFIGURED: Paystack secret key is not yet configured on the server. Add PAYSTACK_SECRET_KEY in Cloudflare secrets to enable GHS checkout.'
    );
  }

  const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.user.email,
      amount: quote.paystack_pesewas,
      currency: 'GHS',
      reference,
      callback_url: params.callbackUrl,
      channels: ['mobile_money', 'card', 'bank'],
      metadata: {
        orderId,
        quotationId: quote.id,
        userId: params.user.id,
        planCode: quote.plan_code,
        billingInterval: quote.billing_interval,
        usdFinalCents: quote.final_usd_cents,
        appliedRate: quote.applied_rate,
      },
    }),
  });

  const paystackJson = (await paystackRes.json()) as {
    status?: boolean;
    message?: string;
    data?: {authorization_url?: string; access_code?: string; reference?: string};
  };

  if (!paystackRes.ok || !paystackJson.status || !paystackJson.data?.authorization_url) {
    throw new Error(paystackJson.message || 'Unable to initialize Paystack transaction.');
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO payment_orders (
           id, quotation_id, user_id, idempotency_key, payment_reference,
           plan_code, billing_interval, usd_base_cents, usd_discount_cents,
           final_usd_cents, applied_rate, rate_source, payable_ghs,
           paystack_pesewas, currency, status, paystack_access_code,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'GHS', 'pending', ?, ?, ?)`
      )
      .bind(
        orderId,
        quote.id,
        params.user.id,
        params.idempotencyKey,
        reference,
        quote.plan_code,
        quote.billing_interval,
        quote.usd_base_cents,
        quote.usd_discount_cents,
        quote.final_usd_cents,
        quote.applied_rate,
        quote.rate_source,
        quote.payable_ghs,
        quote.paystack_pesewas,
        paystackJson.data.access_code || null,
        nowIso,
        nowIso
      ),
    db.prepare("UPDATE payment_quotations SET status = 'converted' WHERE id = ?").bind(quote.id),
  ]);

  await trackAnalyticsEvent(db, 'checkout_initiated', params.user.id, {
    planCode: quote.plan_code,
    billingInterval: quote.billing_interval,
    finalUsdCents: quote.final_usd_cents,
  });

  return {
    orderId,
    reference,
    payableGhs: quote.payable_ghs,
    paystackPesewas: quote.paystack_pesewas,
    status: 'pending',
    accessCode: paystackJson.data.access_code || null,
    authorizationUrl: paystackJson.data.authorization_url,
    paystackConfigured: true,
  };
}

export async function verifyPaystackReference(
  db: D1Database,
  env: Env,
  reference: string,
  expectedUserId?: string
) {
  const order = await db
    .prepare('SELECT * FROM payment_orders WHERE payment_reference = ?')
    .bind(reference)
    .first<{
      id: string;
      quotation_id: string;
      user_id: string;
      plan_code: Exclude<PlanCode, 'trial'>;
      billing_interval: Exclude<BillingInterval, 'trial'>;
      final_usd_cents: number;
      paystack_pesewas: number;
      currency: string;
      status: string;
    }>();

  if (!order) {
    throw new Error('Payment order not found.');
  }
  if (expectedUserId && order.user_id !== expectedUserId) {
    throw new Error('Unauthorized access to payment order.');
  }
  if (order.status === 'verified') {
    return {alreadyVerified: true, orderId: order.id};
  }

  const secretKey = env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    throw new Error('Paystack secret key is not configured.');
  }

  const verifyRes = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {headers: {Authorization: `Bearer ${secretKey}`}}
  );
  const verifyJson = (await verifyRes.json()) as {
    status?: boolean;
    data?: {
      status?: string;
      amount?: number;
      currency?: string;
      channel?: string;
      fees?: number;
    };
  };

  if (
    !verifyRes.ok ||
    !verifyJson.status ||
    !verifyJson.data ||
    verifyJson.data.status !== 'success'
  ) {
    await db
      .prepare("UPDATE payment_orders SET status = 'failed', updated_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), order.id)
      .run();
    throw new Error('Payment verification failed or transaction was not completed.');
  }

  if (
    verifyJson.data.amount !== order.paystack_pesewas ||
    verifyJson.data.currency !== 'GHS'
  ) {
    throw new Error('Verified payment amount or currency does not match expected order.');
  }

  await activatePaidSubscriptionForOrder(
    db,
    env,
    order.id,
    verifyJson.data.channel || 'paystack',
    verifyJson.data.fees || 0
  );

  return {alreadyVerified: false, orderId: order.id};
}

export async function activatePaidSubscriptionForOrder(
  db: D1Database,
  env: Env,
  orderId: string,
  channel: string,
  providerFeePesewas: number
): Promise<void> {
  const now = new Date();
  const nowIso = now.toISOString();

  const order = await db
    .prepare('SELECT * FROM payment_orders WHERE id = ?')
    .bind(orderId)
    .first<{
      id: string;
      quotation_id: string;
      user_id: string;
      plan_code: Exclude<PlanCode, 'trial'>;
      billing_interval: Exclude<BillingInterval, 'trial'>;
      final_usd_cents: number;
      status: string;
    }>();

  if (!order || order.status === 'verified') {
    return;
  }

  // Atomic guard: claim transition from pending/failed -> verified before creating subscription
  const claim = await db
    .prepare(
      `UPDATE payment_orders
       SET status = 'verified', channel = ?, provider_fee_pesewas = ?, verified_at = ?, updated_at = ?
       WHERE id = ? AND status != 'verified'`
    )
    .bind(channel, providerFeePesewas, nowIso, nowIso, order.id)
    .run();

  if ((claim.meta?.changes ?? 0) === 0) {
    return;
  }

  const user = await db
    .prepare('SELECT * FROM users WHERE id = ?')
    .bind(order.user_id)
    .first<UserRow>();
  if (!user) return;

  const ent = await resolveUserEntitlement(db, user, env);
  const plan = (await getPlanByCode(db, order.plan_code))!;

  const periodDays = order.billing_interval === 'annual' ? 365 : 30;
  let baseEndMs = now.getTime();
  if (ent.accessState === 'trial_active' && ent.trialEndAt) {
    const trialEndMs = new Date(ent.trialEndAt).getTime();
    if (trialEndMs > baseEndMs) {
      baseEndMs = trialEndMs;
    }
  } else if (
    ent.accessState === 'active_subscription' &&
    ent.subscriptionEndAt &&
    new Date(ent.subscriptionEndAt).getTime() > baseEndMs
  ) {
    baseEndMs = new Date(ent.subscriptionEndAt).getTime();
  }

  const subEndIso = new Date(baseEndMs + periodDays * 24 * 3600 * 1000).toISOString();
  const monthlyCreditsExpiry = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString();

  const quote = await db
    .prepare('SELECT coupon_code FROM payment_quotations WHERE id = ?')
    .bind(order.quotation_id)
    .first<{coupon_code: string | null}>();

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO subscriptions (
           id, user_id, plan_id, plan_code, plan_version, billing_interval,
           status, contracted_usd_cents, start_at, end_at, cancel_at_period_end,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'active_subscription', ?, ?, ?, 0, ?, ?)`
      )
      .bind(
        generateId('sub'),
        order.user_id,
        plan.id,
        plan.code,
        plan.version,
        order.billing_interval,
        order.final_usd_cents,
        nowIso,
        subEndIso,
        nowIso,
        nowIso
      ),
    db
      .prepare(
        'UPDATE payment_orders SET subscription_start_at = ?, subscription_end_at = ?, updated_at = ? WHERE id = ?'
      )
      .bind(nowIso, subEndIso, nowIso, order.id),
    db
      .prepare('UPDATE trial_identities SET converted_at = ? WHERE user_id = ? AND converted_at IS NULL')
      .bind(nowIso, order.user_id),
    db
      .prepare(
        `INSERT INTO ai_credit_ledger (
           id, user_id, bucket, delta, status, operation_id, operation_type, expires_at, created_at
         ) VALUES (?, ?, 'subscription', ?, 'committed', ?, 'monthly_plan_allocation', ?, ?)`
      )
      .bind(
        generateId('cred'),
        order.user_id,
        plan.aiCreditsAllocation,
        `sub_grant_${order.id}`,
        monthlyCreditsExpiry,
        nowIso
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO notifications (id, user_id, type, title, body, action_url, dedupe_key, created_at)
         VALUES (?, ?, 'billing', ?, ?, '/billing', ?, ?)`
      )
      .bind(
        generateId('ntf'),
        order.user_id,
        `${plan.name} Activated`,
        `Your ${plan.name} (${order.billing_interval}) subscription is active through ${subEndIso.slice(0, 10)}.`,
        `order_verified_${order.id}`,
        nowIso
      ),
  ];

  if (quote?.coupon_code) {
    statements.push(
      db
        .prepare('UPDATE coupons SET redemption_count = redemption_count + 1 WHERE code = ?')
        .bind(quote.coupon_code)
    );
  }

  await db.batch(statements);
  await trackAnalyticsEvent(db, 'payment_verified', order.user_id, {
    planCode: order.plan_code,
    billingInterval: order.billing_interval,
    finalUsdCents: order.final_usd_cents,
  });
}

export async function processPaystackWebhook(
  db: D1Database,
  env: Env,
  rawBody: Uint8Array,
  signatureHeader: string | null
) {
  const secretKey = env.PAYSTACK_SECRET_KEY;
  if (!secretKey || !signatureHeader) {
    throw new Error('Missing Paystack webhook verification credentials.');
  }

  const computedSig = crypto
    .createHmac('sha512', secretKey)
    .update(rawBody)
    .digest('hex');

  const a = Buffer.from(computedSig);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Invalid Paystack webhook signature.');
  }

  const payloadStr = new TextDecoder().decode(rawBody);
  const payloadHash = sha256Hex(payloadStr);

  const existing = await db
    .prepare('SELECT id FROM webhook_events WHERE payload_hash = ?')
    .bind(payloadHash)
    .first<{id: string}>();
  if (existing) {
    return {duplicate: true};
  }

  const event = JSON.parse(payloadStr) as {
    event: string;
    data?: {reference?: string; amount?: number; currency?: string; channel?: string; fees?: number};
  };

  await db
    .prepare(
      `INSERT INTO webhook_events (id, provider, event_type, reference, payload_hash, processed_at)
       VALUES (?, 'paystack', ?, ?, ?, ?)`
    )
    .bind(
      generateId('wh'),
      event.event,
      event.data?.reference || 'none',
      payloadHash,
      new Date().toISOString()
    )
    .run();

  if (event.event === 'charge.success' && event.data?.reference) {
    const order = await db
      .prepare('SELECT * FROM payment_orders WHERE payment_reference = ?')
      .bind(event.data.reference)
      .first<{id: string; paystack_pesewas: number; currency: string}>();

    if (
      order &&
      event.data.amount === order.paystack_pesewas &&
      event.data.currency === 'GHS'
    ) {
      await activatePaidSubscriptionForOrder(
        db,
        env,
        order.id,
        event.data.channel || 'paystack',
        event.data.fees || 0
      );
    }
  }

  return {duplicate: false, event: event.event};
}

export async function refundPaidOrderAdmin(
  db: D1Database,
  params: {
    adminUserId: string;
    orderId: string;
    reason: string;
  }
): Promise<void> {
  const order = await db
    .prepare('SELECT * FROM payment_orders WHERE id = ?')
    .bind(params.orderId)
    .first<{id: string; user_id: string; status: string; payment_reference: string}>();
  if (!order || order.status !== 'verified') {
    throw new Error('Only verified paid orders can be marked refunded.');
  }

  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE payment_orders SET status = 'refunded', refund_status = 'refunded', updated_at = ?
         WHERE id = ?`
      )
      .bind(nowIso, order.id),
    db
      .prepare(
        `UPDATE subscriptions SET status = 'refunded', end_at = ?, updated_at = ?
         WHERE user_id = ? AND status = 'active_subscription'`
      )
      .bind(nowIso, nowIso, order.user_id),
  ]);

  await writeAuditLog(
    db,
    params.adminUserId,
    'ORDER_REFUNDED',
    'payment_orders',
    order.id,
    params.reason,
    {reference: order.payment_reference}
  );
}
