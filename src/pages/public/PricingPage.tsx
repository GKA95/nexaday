import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {Check} from 'lucide-react';
import type {ExchangeRateInfo, PlanDefinition} from '../../../shared/types';
import {InteractiveCard, StaggerGroup, StaggerItem} from '../../components/MotionPrimitives';
import {PublicLayout} from '../../components/PublicLayout';
import {apiFetch} from '../../lib/api';

interface PricingPlanPayload extends PlanDefinition {
  monthlyGhs: number | null;
  annualGhs: number | null;
}

export const PricingPage: React.FC = () => {
  const [annual, setAnnual] = useState(false);
  const [plans, setPlans] = useState<PricingPlanPayload[]>([]);
  const [rate, setRate] = useState<ExchangeRateInfo | null>(null);

  useEffect(() => {
    apiFetch<{plans: PricingPlanPayload[]; exchangeRate: ExchangeRateInfo | null}>(
      '/api/public/pricing'
    )
      .then((d) => {
        setPlans(d.plans);
        setRate(d.exchangeRate);
      })
      .catch(() => {});
  }, []);

  return (
    <PublicLayout>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
        <div className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-extrabold text-[#101828] dark:text-white">
            Transparent Pricing Built on USD Base Plans
          </h1>
          <p className="mt-3 text-slate-600 dark:text-slate-300">
            Start with a 7-day completely free trial—no card or Mobile Money required. Paid Plus or
            Pro subscriptions are converted automatically to GHS at checkout via Paystack.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setAnnual(false)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] ${
                !annual
                  ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => setAnnual(true)}
              className={`px-4 py-2 rounded-lg text-xs font-semibold min-h-[38px] ${
                annual
                  ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Annual Billing (12 Months for 10)
            </button>
          </div>

          {rate && (
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Live Reference Rate: USD 1 = GHS {rate.rate.toFixed(4)} ({rate.provider})
            </div>
          )}
        </div>

        <StaggerGroup className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {plans.map((plan) => {
            const usd =
              plan.code === 'trial'
                ? 0
                : annual
                  ? plan.usdAnnualCents / 100
                  : plan.usdMonthlyCents / 100;
            const ghs =
              plan.code === 'trial' ? 0 : annual ? plan.annualGhs : plan.monthlyGhs;
            return (
              <StaggerItem key={plan.id}>
                <InteractiveCard className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 flex flex-col justify-between">
                  <div>
                    <h2 className="text-xl font-bold text-[#101828] dark:text-white">{plan.name}</h2>
                    <div className="mt-4">
                      <div className="text-3xl font-extrabold tabular-nums">USD {usd}</div>
                      {ghs !== null && ghs > 0 && (
                        <div className="text-sm text-slate-500 dark:text-slate-400 tabular-nums mt-1">
                          Estimated Ghana Checkout: GHS {ghs.toFixed(2)}
                        </div>
                      )}
                    </div>
                    <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      <div>Projects: {plan.projectLimit}</div>
                      <div>Goals: {plan.goalLimit}</div>
                      <div>Habits: {plan.habitLimit}</div>
                      <div>AI Credits: {plan.aiCreditsAllocation}</div>
                      <div>Storage: {plan.storageLimitMb} MB</div>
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

                  <Link
                    to="/auth?mode=trial"
                    className="mt-8 w-full min-h-[44px] rounded-xl bg-[#2563EB] text-white font-semibold text-sm flex items-center justify-center hover:bg-blue-700"
                  >
                    Start 7-Day Free Trial
                  </Link>
                </InteractiveCard>
              </StaggerItem>
            );
          })}
        </StaggerGroup>
      </div>
    </PublicLayout>
  );
};
