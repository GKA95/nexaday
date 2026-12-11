import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Link, Navigate, useNavigate, useSearchParams} from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Download,
  HelpCircle,
  Lock,
  LogOut,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag,
  X,
} from 'lucide-react';
import type {EntitlementSummary, PlanCode, PlanDefinition} from '../../../shared/types';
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

interface AppliedCouponState {
  code: string;
  discountType: 'percent' | 'fixed_usd_cents';
  discountValue: number;
  planRestriction: string | null;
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

function computeCouponPreviewCents(
  usdBaseCents: number,
  planCode: string,
  coupon: AppliedCouponState | null
): {discountCents: number; finalCents: number; applies: boolean} {
  if (!coupon) {
    return {discountCents: 0, finalCents: usdBaseCents, applies: false};
  }
  if (coupon.planRestriction && coupon.planRestriction !== planCode) {
    return {discountCents: 0, finalCents: usdBaseCents, applies: false};
  }
  const raw =
    coupon.discountType === 'percent'
      ? Math.round((usdBaseCents * coupon.discountValue) / 100)
      : coupon.discountValue;
  const discountCents = Math.min(usdBaseCents, Math.max(0, raw));
  return {
    discountCents,
    finalCents: Math.max(0, usdBaseCents - discountCents),
    applies: discountCents > 0,
  };
}

export const UpgradePage: React.FC = () => {
  const {
    authenticated,
    authLoading,
    user,
    entitlement,
    isDark,
    toggleTheme,
    setSessionFromAuth,
    bootstrapAuth,
    showToast,
    logout,
  } = useAppStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialPlanParam = searchParams.get('plan');
  const initialSelectedPlan: 'plus' | 'pro' | null =
    initialPlanParam === 'plus' || initialPlanParam === 'pro' ? initialPlanParam : null;
  const initialAnnual = searchParams.get('interval') === 'annual';
  const initialCoupon = (searchParams.get('coupon') || '').trim().toUpperCase();

  const [annual, setAnnual] = useState(initialAnnual);
  const [selectedPlan, setSelectedPlan] = useState<'plus' | 'pro' | null>(initialSelectedPlan);
  const [plans, setPlans] = useState<PlanDefinition[]>(FALLBACK_UPGRADE_PLANS);
  const [paystackConfigured, setPaystackConfigured] = useState(false);

  const [couponInput, setCouponInput] = useState(initialCoupon);
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponState | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  const [quote, setQuote] = useState<LockedQuotation | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [activatingFree, setActivatingFree] = useState<PlanCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quoteSeqRef = useRef(0);
  const checkoutPanelRef = useRef<HTMLDivElement | null>(null);
  const initialAutoHandledRef = useRef(false);

  useEffect(() => {
    if (!authenticated) return;
    apiFetch<{
      plans: PlanDefinition[];
      paystackConfigured: boolean;
    }>('/api/billing/status')
      .then((d) => {
        setPlans(d.plans);
        setPaystackConfigured(d.paystackConfigured);
      })
      .catch(() => {});
  }, [authenticated]);

  const requestQuote = useCallback(
    async (
      planCode: 'plus' | 'pro',
      intervalAnnual: boolean,
      activeCouponCode?: string | null,
      scrollToSummary = false
    ) => {
      const seq = ++quoteSeqRef.current;
      setSelectedPlan(planCode);
      setLoadingQuote(true);
      setError(null);
      try {
        const res = await apiFetch<{quotation: LockedQuotation}>('/api/billing/quote', {
          method: 'POST',
          body: JSON.stringify({
            planCode,
            billingInterval: intervalAnnual ? 'annual' : 'monthly',
            couponCode: activeCouponCode?.trim() || undefined,
          }),
        });
        if (seq !== quoteSeqRef.current) return;
        setQuote(res.quotation);
        if (scrollToSummary) {
          window.setTimeout(() => {
            checkoutPanelRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
          }, 50);
        }
      } catch (err) {
        if (seq !== quoteSeqRef.current) return;
        setQuote(null);
        setError(err instanceof Error ? err.message : 'Could not calculate payment total.');
      } finally {
        if (seq === quoteSeqRef.current) {
          setLoadingQuote(false);
        }
      }
    },
    []
  );

  const applyCouponCode = useCallback(
    async (rawCode?: string) => {
      const code = (rawCode ?? couponInput).trim().toUpperCase();
      setCouponError(null);
      setError(null);
      if (!code) {
        setAppliedCoupon(null);
        if (selectedPlan) {
          await requestQuote(selectedPlan, annual, null);
        }
        return;
      }

      setValidatingCoupon(true);
      try {
        const res = await apiFetch<{
          valid: boolean;
          coupon: AppliedCouponState;
        }>('/api/billing/validate-coupon', {
          method: 'POST',
          body: JSON.stringify({
            couponCode: code,
            planCode: selectedPlan ?? undefined,
            billingInterval: annual ? 'annual' : 'monthly',
          }),
        });
        setCouponInput(res.coupon.code);
        setAppliedCoupon(res.coupon);
        if (selectedPlan) {
          await requestQuote(selectedPlan, annual, res.coupon.code);
        }
      } catch (err) {
        setAppliedCoupon(null);
        const msg = err instanceof Error ? err.message : 'Coupon code is invalid or inactive.';
        setCouponError(msg);
        if (selectedPlan) {
          await requestQuote(selectedPlan, annual, null);
        }
      } finally {
        setValidatingCoupon(false);
      }
    },
    [annual, couponInput, requestQuote, selectedPlan]
  );

  const removeCoupon = async () => {
    setCouponInput('');
    setAppliedCoupon(null);
    setCouponError(null);
    setError(null);
    if (selectedPlan) {
      await requestQuote(selectedPlan, annual, null);
    }
  };

  useEffect(() => {
    if (!authenticated || !user || initialAutoHandledRef.current) return;
    if (user.role !== 'customer') return;
    initialAutoHandledRef.current = true;

    const runInitial = async () => {
      let validCode: string | null = null;
      if (initialCoupon) {
        setValidatingCoupon(true);
        try {
          const res = await apiFetch<{valid: boolean; coupon: AppliedCouponState}>(
            '/api/billing/validate-coupon',
            {
              method: 'POST',
              body: JSON.stringify({
                couponCode: initialCoupon,
                planCode: initialSelectedPlan ?? undefined,
                billingInterval: initialAnnual ? 'annual' : 'monthly',
              }),
            }
          );
          setAppliedCoupon(res.coupon);
          validCode = res.coupon.code;
        } catch (err) {
          setCouponError(err instanceof Error ? err.message : 'Coupon code is invalid.');
        } finally {
          setValidatingCoupon(false);
        }
      }
      if (initialSelectedPlan) {
        await requestQuote(initialSelectedPlan, initialAnnual, validCode, false);
      }
    };

    void runInitial();
  }, [authenticated, initialAnnual, initialCoupon, initialSelectedPlan, requestQuote, user]);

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

  const handleIntervalSwitch = async (nextAnnual: boolean) => {
    if (nextAnnual === annual) return;
    setAnnual(nextAnnual);
    if (selectedPlan && !isAdmin) {
      await requestQuote(selectedPlan, nextAnnual, appliedCoupon?.code ?? null);
    } else {
      setQuote(null);
    }
  };

  const startPaystackCheckout = async () => {
    if (!quote) return;
    setCheckingOut(true);
    setError(null);
    try {
      const idempotencyKey = `chk_${quote.quotationId}_${Date.now()}`;
      const res = await apiFetch<{
        authorizationUrl: string | null;
        freeWithCoupon?: boolean;
        reference?: string;
      }>('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({
          quotationId: quote.quotationId,
          idempotencyKey,
        }),
      });
      if (res.freeWithCoupon) {
        await bootstrapAuth({silent: true});
        showToast(`${quote.planName} activated with coupon!`);
        navigate(`/billing?coupon_activated=${encodeURIComponent(res.reference || quote.quotationId)}`);
        return;
      }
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
                    : selectedPlan
                      ? `Complete Your NexaDay ${selectedPlan === 'pro' ? 'Pro' : 'Plus'} Purchase`
                      : 'Choose or Upgrade Your NexaDay Plan'}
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

        {/* Controls: Billing cycle + Apply Coupon */}
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800 self-start">
            <button
              type="button"
              onClick={() => void handleIntervalSwitch(false)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] ${
                !annual ? 'bg-white dark:bg-[#101828]' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => void handleIntervalSwitch(true)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] ${
                annual ? 'bg-white dark:bg-[#101828]' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Annual (Save 2 Months)
            </button>
          </div>

          {!isAdmin && (
            <div className="w-full md:w-auto space-y-1.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void applyCouponCode();
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1 md:w-56">
                  <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => {
                      setCouponInput(e.target.value.toUpperCase());
                      if (couponError) setCouponError(null);
                    }}
                    placeholder="Enter coupon code"
                    aria-label="Coupon code"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] pl-9 pr-3 text-sm uppercase"
                  />
                </div>
                <button
                  type="submit"
                  disabled={validatingCoupon || !couponInput.trim()}
                  className="min-h-[42px] px-4 rounded-xl bg-[#101828] dark:bg-[#2563EB] hover:opacity-90 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  {validatingCoupon ? 'Applying...' : 'Apply Coupon'}
                </button>
                {appliedCoupon && (
                  <button
                    type="button"
                    onClick={() => void removeCoupon()}
                    aria-label="Remove coupon"
                    className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </form>
              {appliedCoupon && (
                <div className="flex items-center gap-1.5 text-xs font-medium text-[#16A34A]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Coupon <strong>{appliedCoupon.code}</strong> applied (
                    {appliedCoupon.discountType === 'percent'
                      ? `${appliedCoupon.discountValue}% off`
                      : `$${(appliedCoupon.discountValue / 100).toFixed(2)} off`}
                    {appliedCoupon.planRestriction
                      ? ` · ${appliedCoupon.planRestriction.toUpperCase()} plan`
                      : ''}
                    )
                  </span>
                </div>
              )}
              {couponError && (
                <p className="text-xs font-medium text-[#DC2626]">{couponError}</p>
              )}
            </div>
          )}
        </div>

        {/* Plan Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {plans.map((plan) => {
            const usdCents = annual ? plan.usdAnnualCents : plan.usdMonthlyCents;
            const usd = usdCents / 100;
            const preview = computeCouponPreviewCents(usdCents, plan.code, appliedCoupon);
            const isSelected = selectedPlan === plan.code;

            return (
              <div
                key={plan.id}
                className={`rounded-2xl border bg-white dark:bg-[#101828] p-6 flex flex-col justify-between transition-colors ${
                  isSelected
                    ? 'border-[#2563EB] ring-1 ring-[#2563EB]'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl font-bold">{plan.name}</h2>
                    <span className="text-xs text-slate-500">
                      {annual ? 'Annual' : 'Monthly'}
                    </span>
                  </div>
                  <div className="mt-4 flex flex-wrap items-baseline gap-2.5">
                    {preview.applies ? (
                      <>
                        <span className="text-lg font-semibold text-slate-400 line-through tabular-nums">
                          USD {usd.toFixed(2)}
                        </span>
                        <span className="text-3xl font-extrabold text-[#16A34A] tabular-nums">
                          USD {(preview.finalCents / 100).toFixed(2)}
                        </span>
                        <span className="text-xs font-semibold text-[#16A34A]">
                          Save USD {(preview.discountCents / 100).toFixed(2)} ({appliedCoupon?.code})
                        </span>
                      </>
                    ) : (
                      <span className="text-3xl font-extrabold tabular-nums">USD {usd}</span>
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
                  disabled={loadingQuote || validatingCoupon || activatingFree !== null}
                  onClick={async () => {
                    if (isAdmin) {
                      await activateAdminFreePlan(plan.code as 'plus' | 'pro');
                      return;
                    }
                    let couponToUse = appliedCoupon?.code ?? null;
                    const trimmedInput = couponInput.trim().toUpperCase();
                    if (trimmedInput && trimmedInput !== couponToUse) {
                      setValidatingCoupon(true);
                      setCouponError(null);
                      try {
                        const res = await apiFetch<{valid: boolean; coupon: AppliedCouponState}>(
                          '/api/billing/validate-coupon',
                          {
                            method: 'POST',
                            body: JSON.stringify({
                              couponCode: trimmedInput,
                              planCode: plan.code,
                              billingInterval: annual ? 'annual' : 'monthly',
                            }),
                          }
                        );
                        setCouponInput(res.coupon.code);
                        setAppliedCoupon(res.coupon);
                        couponToUse = res.coupon.code;
                      } catch (err) {
                        setAppliedCoupon(null);
                        setCouponError(
                          err instanceof Error ? err.message : 'Coupon code is invalid or inactive.'
                        );
                        setValidatingCoupon(false);
                        return;
                      } finally {
                        setValidatingCoupon(false);
                      }
                    }
                    await requestQuote(
                      plan.code as 'plus' | 'pro',
                      annual,
                      couponToUse,
                      true
                    );
                  }}
                  className="mt-6 w-full min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold"
                >
                  {isAdmin
                    ? activatingFree === plan.code
                      ? 'Activating...'
                      : `Activate Free (${plan.name})`
                    : loadingQuote && selectedPlan === plan.code
                      ? 'Preparing Checkout...'
                      : isSelected && quote
                        ? `Selected · ${plan.name}`
                        : `Select & Pay for ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>

        {/* Payment Summary Before Paying */}
        {quote && (
          <div
            ref={checkoutPanelRef}
            className="rounded-2xl border-2 border-[#2563EB] bg-white dark:bg-[#101828] p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold">Payment Summary</h3>
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                Price locked for {quote.validityMinutes} minutes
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
                <div className="text-xs text-slate-500">Plan Subtotal</div>
                <div className="font-semibold tabular-nums">
                  USD {(quote.usdBaseCents / 100).toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">
                  {quote.couponCode ? `Coupon (${quote.couponCode})` : 'Coupon Discount'}
                </div>
                <div
                  className={`font-semibold tabular-nums ${
                    quote.usdDiscountCents > 0 ? 'text-[#16A34A]' : 'text-slate-500'
                  }`}
                >
                  {quote.usdDiscountCents > 0
                    ? `-USD ${(quote.usdDiscountCents / 100).toFixed(2)} (Total USD ${(quote.finalUsdCents / 100).toFixed(2)})`
                    : 'None applied'}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Amount to Pay</div>
                <div className="text-lg font-extrabold text-[#2563EB] tabular-nums">
                  {quote.finalUsdCents === 0
                    ? 'GHS 0.00 (Free)'
                    : `GHS ${quote.payableGhs.toFixed(2)}`}
                </div>
              </div>
            </div>

            {quote.finalUsdCents > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
                <span>
                  Checkout is processed securely in GHS via Paystack (MTN Mobile Money, Telecel
                  Cash, ATMoney, Visa, Mastercard). No silent renewals.
                </span>
              </p>
            )}

            {quote.finalUsdCents > 0 && !paystackConfigured && (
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
                ? quote.finalUsdCents === 0
                  ? 'Activating Subscription...'
                  : 'Initializing Paystack...'
                : quote.finalUsdCents === 0
                  ? `Activate ${quote.planName} Free with Coupon`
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
