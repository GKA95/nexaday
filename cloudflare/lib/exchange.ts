import type {ExchangeRateInfo} from '../../shared/types.ts';
import type {D1Database} from '../types.ts';
import {getSystemSetting, writeAuditLog} from './db.ts';
import {generateId} from './security.ts';

const EXCHANGE_RATE_ENDPOINT = 'https://open.er-api.com/v6/latest/USD';
const EXCHANGE_RATE_PROVIDER = 'ExchangeRate-API (open.er-api.com)';

interface ExchangeApiResponse {
  result: string;
  base_code?: string;
  time_last_update_utc?: string;
  time_next_update_utc?: string;
  rates?: Record<string, number>;
}

interface ExchangeRateRow {
  id: string;
  base_currency: string;
  target_currency: string;
  rate: number;
  provider: string;
  fetched_at: string;
  next_update_at: string | null;
  is_override: number;
  override_reason: string | null;
  override_expires_at: string | null;
  status: string;
}

async function getCurrentActiveRateRow(db: D1Database): Promise<ExchangeRateRow | null> {
  const nowIso = new Date().toISOString();
  const override = await db
    .prepare(
      `SELECT * FROM exchange_rates
       WHERE base_currency = 'USD' AND target_currency = 'GHS'
         AND is_override = 1 AND status = 'active'
         AND (override_expires_at IS NULL OR override_expires_at > ?)
       ORDER BY fetched_at DESC LIMIT 1`
    )
    .bind(nowIso)
    .first<ExchangeRateRow>();
  if (override) return override;

  return db
    .prepare(
      `SELECT * FROM exchange_rates
       WHERE base_currency = 'USD' AND target_currency = 'GHS'
         AND is_override = 0 AND status = 'active'
       ORDER BY fetched_at DESC LIMIT 1`
    )
    .bind()
    .first<ExchangeRateRow>();
}

function formatRateRow(row: ExchangeRateRow, maxAgeHours: number): ExchangeRateInfo {
  const ageHours = Math.max(
    0,
    (Date.now() - new Date(row.fetched_at).getTime()) / (1000 * 60 * 60)
  );
  const overrideExpired =
    row.is_override === 1 &&
    row.override_expires_at !== null &&
    Date.now() > new Date(row.override_expires_at).getTime();

  const isStale = ageHours > maxAgeHours || overrideExpired;
  return {
    id: row.id,
    baseCurrency: 'USD',
    targetCurrency: 'GHS',
    rate: row.rate,
    provider: row.provider,
    fetchedAt: row.fetched_at,
    nextUpdateAt: row.next_update_at,
    isOverride: row.is_override === 1,
    overrideReason: row.override_reason,
    overrideExpiresAt: row.override_expires_at,
    ageHours: Number(ageHours.toFixed(2)),
    isStale,
    isAvailable: !isStale && row.rate > 0,
  };
}

export async function refreshUsdToGhsRate(
  db: D1Database,
  force = false
): Promise<ExchangeRateInfo | null> {
  const maxAgeHours = await getSystemSetting<number>(db, 'max_exchange_rate_age_hours', 48);

  if (!force) {
    const existing = await getCurrentActiveRateRow(db);
    if (existing) {
      const ageHours = (Date.now() - new Date(existing.fetched_at).getTime()) / (1000 * 60 * 60);
      const nextUpdatePassed = existing.next_update_at
        ? Date.now() >= new Date(existing.next_update_at).getTime()
        : ageHours >= 20;
      if (ageHours < maxAgeHours && !nextUpdatePassed) {
        return formatRateRow(existing, maxAgeHours);
      }
    }
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(EXCHANGE_RATE_ENDPOINT, {
      signal: controller.signal,
      headers: {Accept: 'application/json'},
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from exchange rate provider`);
    }

    const data = (await res.json()) as ExchangeApiResponse;
    if (data.result !== 'success' || data.base_code !== 'USD' || !data.rates) {
      throw new Error('Invalid response structure from exchange rate provider');
    }

    const ghsRate = data.rates.GHS;
    if (typeof ghsRate !== 'number' || !Number.isFinite(ghsRate) || ghsRate <= 0) {
      throw new Error('Invalid GHS exchange rate received');
    }

    const id = generateId('fx');
    const fetchedAt = new Date().toISOString();
    const nextUpdateAt = data.time_next_update_utc
      ? new Date(data.time_next_update_utc).toISOString()
      : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await db
      .prepare(
        `INSERT INTO exchange_rates (
           id, base_currency, target_currency, rate, provider,
           fetched_at, next_update_at, is_override, status
         ) VALUES (?, 'USD', 'GHS', ?, ?, ?, ?, 0, 'active')`
      )
      .bind(id, ghsRate, EXCHANGE_RATE_PROVIDER, fetchedAt, nextUpdateAt)
      .run();

    return {
      id,
      baseCurrency: 'USD',
      targetCurrency: 'GHS',
      rate: ghsRate,
      provider: EXCHANGE_RATE_PROVIDER,
      fetchedAt,
      nextUpdateAt,
      isOverride: false,
      ageHours: 0,
      isStale: false,
      isAvailable: true,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown exchange rate error';
    await db
      .prepare(
        `INSERT INTO exchange_rate_failures (id, provider, error_message, occurred_at)
         VALUES (?, ?, ?, ?)`
      )
      .bind(generateId('fxerr'), EXCHANGE_RATE_PROVIDER, message, new Date().toISOString())
      .run();

    const fallback = await getCurrentActiveRateRow(db);
    return fallback ? formatRateRow(fallback, maxAgeHours) : null;
  }
}

export async function getLatestApprovedExchangeRate(
  db: D1Database
): Promise<ExchangeRateInfo | null> {
  const maxAgeHours = await getSystemSetting<number>(db, 'max_exchange_rate_age_hours', 48);
  const row = await getCurrentActiveRateRow(db);
  if (!row) {
    return refreshUsdToGhsRate(db, true);
  }
  const formatted = formatRateRow(row, maxAgeHours);
  if (formatted.isStale) {
    const refreshed = await refreshUsdToGhsRate(db, true);
    if (refreshed) return refreshed;
  }
  return formatted;
}

export async function setEmergencyExchangeRateOverride(
  db: D1Database,
  params: {
    adminUserId: string;
    rate: number;
    source: string;
    reason: string;
    validHours: number;
  }
): Promise<ExchangeRateInfo> {
  if (!Number.isFinite(params.rate) || params.rate <= 0) {
    throw new Error('Exchange rate must be a positive number');
  }
  if (!params.reason.trim() || !params.source.trim()) {
    throw new Error('Emergency override requires an independent source and reason');
  }

  const id = generateId('fxovr');
  const now = new Date();
  const fetchedAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + Math.max(1, Math.min(72, params.validHours)) * 3600 * 1000
  ).toISOString();

  await db
    .prepare(
      `INSERT INTO exchange_rates (
         id, base_currency, target_currency, rate, provider,
         fetched_at, next_update_at, is_override, override_reason,
         override_by_admin_id, override_expires_at, status
       ) VALUES (?, 'USD', 'GHS', ?, ?, ?, ?, 1, ?, ?, ?, 'active')`
    )
    .bind(
      id,
      params.rate,
      `Admin Emergency Override (${params.source.trim()})`,
      fetchedAt,
      expiresAt,
      params.reason.trim(),
      params.adminUserId,
      expiresAt
    )
    .run();

  await writeAuditLog(
    db,
    params.adminUserId,
    'EXCHANGE_RATE_OVERRIDE_CREATED',
    'exchange_rates',
    id,
    params.reason.trim(),
    {rate: params.rate, source: params.source.trim(), expiresAt}
  );

  return {
    id,
    baseCurrency: 'USD',
    targetCurrency: 'GHS',
    rate: params.rate,
    provider: `Admin Emergency Override (${params.source.trim()})`,
    fetchedAt,
    nextUpdateAt: expiresAt,
    isOverride: true,
    overrideReason: params.reason.trim(),
    overrideExpiresAt: expiresAt,
    ageHours: 0,
    isStale: false,
    isAvailable: true,
  };
}
