import React, {useEffect, useState} from 'react';
import {Link, Navigate, useNavigate} from 'react-router-dom';
import {
  Check,
  Download,
  HelpCircle,
  Lock,
  LogOut,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {EntitlementSummary, ExchangeRateInfo, PlanCode, PlanDefinition} from '../../../shared/types';
import {BrandLogo} from '../../components/BrandLogo';
import {PageTransition} from '../../components/MotionPrimitives';
import {apiFetch} from '../../lib/api';
import {type ClientUser, useAppStore} from '../../store/useAppStore';

interface LockedQuotation {
  quotationId: string;
  planCode: 'plus' | 'pro';
  planName: string;
  billingInterval: 'monthly' | 'annual';
  usdBaseCents: number;
  usdDiscountCents: number;
  finalUsdCents: number;
  couponCode: string | null;
  appliedRate: number;
  rateSource: string;
  rateTimestamp: string;
  payableGhs: number;
  paystackPesewas: number;
  currency: 'GHS';
  expiresAt: string;
  validityMinutes: number;
}

const FALLBACK_UPGRADE_PLANS: PlanDefinition[] = [
  {
    id: 'plan_plus_v1',
    code: 'plus',
    name: 'NexaDay Plus',
    version: 1,
    usdMonthlyCents: 500,
    usdAnnualCents: 5000,
    projectLimit: 25,
    goalLimit: 20,
    habitLimit: 30,
    storageLimitMb: 50,
    aiCreditsAllocation: 100,
    trialDurationHours: 0,
    features: [
      'Unlimited text tasks, ideas, notes & journal entries',
      '25 active projects · 20 active goals · 30 active habits',
      'Full daily planner, calendar & Google Calendar sync',
      '100 monthly AI credits · 50 MB cloud storage',
    ],
    isActive: true,
  },
  {
    id: 'plan_pro_v1',
    code: 'pro',
    name: 'NexaDay Pro',
    version: 1,
    usdMonthlyCents: 1000,
    usdAnnualCents: 10000,
    projectLimit: 100,
    goalLimit: 100,
    habitLimit: 100,
    storageLimitMb: 100,
    aiCreditsAllocation: 300,
    trialDurationHours: 0,
    features: [
      'All NexaDay Plus features included',
      '100 active projects · 100 active goals · 100 active habits',
      '300 monthly AI credits for advanced roadmaps & idea development',
      '100 MB cloud storage · Priority support',
    ],
    isActive: true,
  },
];

export const UpgradePage: React.FC = () => {
  const {
    authenticated,
    authLoading,
    user,
    entitlement,
    isDark,
    toggleTheme,
    setSessionFromAuth,
    showToast,
    logout,
  } = useAppStore();
  const navigate = useNavigate();

  const [annual, setAnnual] = useState(false);
  const [plans, setPlans] = useState<PlanDefinition[]>(FALLBACK_UPGRADE_PLANS);
  const [rate, setRate] = useState<ExchangeRateInfo | null>(null);
  const [paystackConfigured, setPaystackConfigured] = useState(false);
  const [couponCode, setCouponCode] = useState('');
  const [quote, setQuote] = useState<LockedQuotation | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [activatingFree, setActivatingFree] = useState<PlanCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authenticated) return;
    apiFetch<{
      plans: PlanDefinition[];
      exchangeRate: ExchangeRateInfo | null;
      paystackConfigured: boolean;
    }>('/api/billing/status')
      .then((d) => {
        setPlans(d.plans);
        setRate(d.exchangeRate);
        setPaystackConfigured(d.paystackConfigured);
      })
      .catch(() => {});
  }, [authenticated]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1220] text-sm">
        Loading subscription status...
      </div>
    );
  }

  if (!authenticated || !user || !entitlement) {
    return <Navigate to="/auth" replace />;
  }

  const isAdmin = user.role !== 'customer';
  const isExpired = !entitlement.hasProductivityAccess;

  const activateAdminFreePlan = async (planCode: PlanCode) => {
    setActivatingFree(planCode);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        user: ClientUser;
        entitlement: EntitlementSummary;
      }>('/api/admin/active-plan', {
        method: 'POST',
        body: JSON.stringify({planCode}),
      });
      await setSessionFromAuth(res.user, res.entitlement);
      showToast(`Activated free ${res.entitlement.planName} access`);
      navigate('/app');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch free admin plan.');
    } finally {
      setActivatingFree(null);
    }
  };

  const requestQuote = async (planCode: 'plus' | 'pro') => {
    setLoadingQuote(true);
    setError(null);
    try {
      const res = await apiFetch<{quotation: LockedQuotation}>('/api/billing/quote', {
        method: 'POST',
        body: JSON.stringify({
          planCode,
          billingInterval: annual ? 'annual' : 'monthly',
          couponCode: couponCode.trim() || undefined,
        }),
      });
      setQuote(res.quotation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not calculate quotation.');
    } finally {
      setLoadingQuote(false);
    }
  };

  const startPaystackCheckout = async () => {
    if (!quote) return;
    setCheckingOut(true);
    setError(null);
    try {
      const idempotencyKey = `chk_${quote.quotationId}_${Date.now()}`;
      const res = await apiFetch<{authorizationUrl: string | null}>('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({
          quotationId: quote.quotationId,
          idempotencyKey,
        }),
      });
      if (res.authorizationUrl) {
        window.location.href = res.authorizationUrl;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start Paystack checkout.');
    } finally {
      setCheckingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1220] text-[#101828] dark:text-slate-100 px-4 py-8">
      <PageTransition className="max-w-5xl mx-auto space-y-8">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BrandLogo heightClass="h-8" />
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs font-medium">
            <button
              type="button"
              onClick={toggleTheme}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
            {!isExpired && (
              <Link
                to="/app"
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] flex items-center"
              >
                Back to Workspace
              </Link>
            )}
            <Link
              to="/billing"
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] flex items-center"
            >
              Billing History
            </Link>
            <a
              href="/api/account/export"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Data</span>
            </a>
            <Link
              to="/support"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Support</span>
            </Link>
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 min-h-[40px]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>

        {/* Status Banner */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 shrink-0">
              {isAdmin ? <Sparkles className="w-6 h-6 text-[#2563EB]" /> : <Lock className="w-6 h-6" />}
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-[#101828] dark:text-white">
                {isAdmin
                  ? 'Admin Free Access — All Plans Unlocked'
                  : isExpired
                    ? 'Your Free Trial Has Ended'
                    : 'Upgrade Your NexaDay Plan'}
              </h1>
              <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300">
                {isAdmin
                  ? `You are signed in as ${user.role}. Activate Trial, Plus, or Pro anytime at zero cost—currently active: ${entitlement.planName}.`
                  : isExpired
                    ? 'Choose NexaDay Plus or Pro to continue organizing your day, developing your ideas and achieving your goals. All of your existing records are safely preserved.'
                    : `You currently have ${Math.ceil(entitlement.trialRemainingHours / 24)} day(s) remaining on your trial. Upgrading now unlocks Plus or Pro features immediately while preserving your remaining trial time before the paid billing period begins.`}
              </p>
            </div>
          </div>
        </div>

        {isAdmin && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {code: 'trial' as PlanCode, name: '7-Day Free Trial', desc: 'Starter workflow view'},
              {code: 'plus' as PlanCode, name: 'NexaDay Plus', desc: 'Unlimited goals, projects & AI'},
              {code: 'pro' as PlanCode, name: 'NexaDay Pro', desc: 'All features, templates & max AI'},
            ].map((item) => {
              const active = entitlement.planCode === item.code;
              return (
                <div
                  key={item.code}
                  className={`rounded-2xl border p-5 flex flex-col justify-between bg-white dark:bg-[#101828] ${
                    active ? 'border-[#2563EB] ring-1 ring-[#2563EB]' : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-base">{item.name}</span>
                      <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        Free (Admin)
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.desc}</p>
                  </div>
                  <button
                    type="button"
                    disabled={activatingFree !== null}
                    onClick={() => activateAdminFreePlan(item.code)}
                    className={`mt-4 w-full min-h-[42px] rounded-xl text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#16A34A] text-white'
                        : 'bg-[#2563EB] hover:bg-blue-700 text-white'
                    }`}
                  >
                    {activatingFree === item.code
                      ? 'Activating...'
                      : active
                        ? 'Active · Open Workspace'
                        : `Activate Free (${item.name})`}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Controls: Billing cycle + Coupon */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800 self-start">
            <button
              type="button"
              onClick={() => {
                setAnnual(false);
                setQuote(null);
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] ${
                !annual ? 'bg-white dark:bg-[#101828]' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => {
                setAnnual(true);
                setQuote(null);
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] ${
                annual ? 'bg-white dark:bg-[#101828]' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Annual (Save 2 Months)
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              placeholder="Coupon code (optional)"
              className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] px-3.5 text-sm"
            />
          </div>
        </div>

        {rate && (
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Latest Approved Rate: USD 1 = GHS {rate.rate.toFixed(4)} · Provider: {rate.provider} ·
            Updated {new Date(rate.fetchedAt).toLocaleString()}
          </p>
        )}

        {/* Plan Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {plans.map((plan) => {
            const usdCents = annual ? plan.usdAnnualCents : plan.usdMonthlyCents;
            const usd = usdCents / 100;
            const estGhs = rate ? ((usdCents * rate.rate) / 100).toFixed(2) : null;
            return (
              <div
                key={plan.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl font-bold">{plan.name}</h2>
                    <span className="text-xs text-slate-500">
                      {annual ? 'Annual' : 'Monthly'}
                    </span>
                  </div>
                  <div className="mt-4 flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold tabular-nums">USD {usd}</span>
                    {estGhs && (
                      <span className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                        (≈ GHS {estGhs})
                      </span>
                    )}
                  </div>
                  <ul className="mt-5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={loadingQuote || activatingFree !== null}
                  onClick={() =>
                    isAdmin
                      ? activateAdminFreePlan(plan.code as 'plus' | 'pro')
                      : requestQuote(plan.code as 'plus' | 'pro')
                  }
                  className="mt-6 w-full min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold"
                >
                  {isAdmin
                    ? activatingFree === plan.code
                      ? 'Activating...'
                      : `Activate Free (${plan.name})`
                    : loadingQuote
                      ? 'Locking GHS Rate...'
                      : `Select ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>

        {/* Locked Payment Quotation Summary */}
        {quote && (
          <div className="rounded-2xl border-2 border-[#2563EB] bg-white dark:bg-[#101828] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold">Locked Payment Quotation</h3>
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                Valid until {new Date(quote.expiresAt).toLocaleTimeString()} ({quote.validityMinutes} min lock)
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm bg-slate-50 dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-xs text-slate-500">Selected Plan</div>
                <div className="font-semibold">
                  {quote.planName} ({quote.billingInterval})
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">USD Base / Final</div>
                <div className="font-semibold tabular-nums">
                  USD {(quote.finalUsdCents / 100).toFixed(2)}
                  {quote.usdDiscountCents > 0 && ` (-$${(quote.usdDiscountCents / 100).toFixed(2)})`}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Locked USD/GHS Rate</div>
                <div className="font-semibold tabular-nums">1 USD = {quote.appliedRate.toFixed(4)} GHS</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Actual Payable Amount</div>
                <div className="text-lg font-extrabold text-[#2563EB] tabular-nums">
                  GHS {quote.payableGhs.toFixed(2)}
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
              <span>
                Payment currency is Ghanaian Cedis (GHS) via Paystack (MTN Mobile Money, Telecel
                Cash, ATMoney, Visa, Mastercard). No silent renewals.
              </span>
            </p>

            {!paystackConfigured && (
              <div className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 rounded-xl">
                Paystack checkout is currently unavailable while payment credentials are being configured by the administrator.
              </div>
            )}

            <button
              type="button"
              disabled={checkingOut}
              onClick={startPaystackCheckout}
              className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-[#16A34A] hover:bg-green-700 disabled:opacity-60 text-white text-sm font-semibold"
            >
              {checkingOut
                ? 'Initializing Paystack...'
                : `Pay GHS ${quote.payableGhs.toFixed(2)} Securely via Paystack`}
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-4 text-sm text-[#DC2626]">
            {error}
          </div>
        )}
      </PageTransition>
    </div>
  );
};
