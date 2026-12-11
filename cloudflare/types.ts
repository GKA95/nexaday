import type {EntitlementSummary, UserRole} from '../shared/types.ts';

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{results: T[]; success: boolean}>;
  run(): Promise<{success: boolean; meta?: {changes?: number}}>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<Array<{results: T[]; success: boolean}>>;
}

export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export interface AiBinding {
  run(
    model: string,
    inputs: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<unknown>;
}

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: AiBinding;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
  GEMINI_MODEL?: string;
  AI_MODE?: string;
  AI_PRIMARY_PROVIDER?: string;
  AI_SECONDARY_PROVIDER?: string;
  AI_BACKUP_PROVIDER?: string;
  AI_ADDITIONAL_BACKUP_PROVIDER?: string;
  AI_FREE_ONLY?: string;
  AI_PAID_FALLBACK_ENABLED?: string;
  AI_MONTHLY_PAID_BUDGET_USD?: string;
  AI_MAX_REQUEST_ATTEMPTS?: string;
  AI_REQUEST_TIMEOUT?: string;
  AI_DEFAULT_MAX_OUTPUT_TOKENS?: string;
  PAYSTACK_SECRET_KEY?: string;
  PAYSTACK_PUBLIC_KEY?: string;
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_SECRET_ID?: string;
  ADMIN_PASSCODE?: string;
  APP_URL?: string;
  MAX_EXCHANGE_RATE_AGE_HOURS?: string;
  QUOTATION_VALIDITY_MINUTES?: string;
  TRIAL_DURATION_HOURS?: string;
}

export interface UserRow {
  id: string;
  email: string;
  normalized_email: string;
  google_sub: string | null;
  password_hash?: string | null;
  display_name: string;
  avatar_url: string | null;
  role: UserRole;
  occupation: string;
  objectives: string;
  working_hours_start: string;
  working_hours_end: string;
  timezone: string;
  theme: string;
  onboarding_completed: number;
  is_suspended: number;
  age_verified_for_ai: number;
  ai_consent_granted: number;
  referral_code: string | null;
  referred_by_user_id: string | null;
  preferences_json: string;
  created_at: string;
  updated_at: string;
}

export interface RequestContext {
  request: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
  user?: UserRow;
  sessionId?: string;
  entitlement?: EntitlementSummary;
}
