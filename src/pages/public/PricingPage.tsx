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

const DEFAULT_PLANS: PricingPlanPayload[] = [
  {
    id: 'plan_trial_v1',
    code: 'trial',
    name: '7-Day Free Trial',
    version: 1,
    usdMonthlyCents: 0,
    usdAnnualCents: 0,
    projectLimit: 5,
    goalLimit: 5,
    habitLimit: 10,
    storageLimitMb: 10,
    aiCreditsAllocation: 10,
    trialDurationHours: 168,
    features: [
      'Unlimited text tasks & spontaneous ideas',
      'Notes & private daily journal',
      '5 active projects · 5 active goals · 10 active habits',
      'Smart daily planner, calendar & focus timer',
      'Offline workspace & cloud sync',
      '10 total AI credits (generic assistance)',
      '10 MB cloud account storage',
    ],
    isActive: true,
    monthlyGhs: 0,
    annualGhs: 0,
  },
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
      'Advanced productivity analytics & dashboard layouts',
      'Offline sync & automatic cloud backup',
      '100 monthly AI credits (daily planning, task & idea frameworks)',
      '50 MB cloud account storage · Standard support',
    ],
    isActive: true,
    monthlyGhs: null,
    annualGhs: null,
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
      '300 monthly AI credits for advanced frameworks & roadmaps',
      'Advanced research, business validation & productivity coaching templates',
      'Comprehensive productivity reports & priority templates',
      '100 MB cloud account storage · Priority customer support',
    ],
    isActive: true,
    monthlyGhs: null,
    annualGhs: null,
  },
];

export const PricingPage: React.FC = () => {
  const [annual, setAnnual] = useState(false);
  const [plans, setPlans] = useState<PricingPlanPayload[]>(DEFAULT_PLANS);
  const [rate, setRate] = useState<ExchangeRateInfo | null>(null);
  const [rateNotice, setRateNotice] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{plans: PricingPlanPayload[]; exchangeRate: ExchangeRateInfo | null}>(
      '/api/public/pricing'
    )
      .then((d) => {
        if (Array.isArray(d.plans) && d.plans.length > 0) {
          setPlans(d.plans);
        }
        setRate(d.exchangeRate);
        setRateNotice(null);
      })
      .catch(() => {
        setRateNotice('Live GHS exchange rate unavailable right now — showing USD base pricing.');
      });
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

          {rate ? (
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Live Reference Rate: USD 1 = GHS {rate.rate.toFixed(4)} ({rate.provider})
            </div>
          ) : rateNotice ? (
            <div className="text-xs text-amber-600 dark:text-amber-400">{rateNotice}</div>
          ) : null}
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
            const popular = plan.code === 'plus';
            return (
              <StaggerItem key={plan.id}>
                <InteractiveCard
                  className={`h-full rounded-2xl border bg-white dark:bg-[#101828] p-6 flex flex-col justify-between ${
                    popular
                      ? 'border-[#2563EB] ring-1 ring-[#2563EB]/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-xl font-bold text-[#101828] dark:text-white">
                        {plan.name}
                      </h2>
                      {popular && (
                        <span className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400">
                          Most Popular
                        </span>
                      )}
                    </div>
                    <div className="mt-4">
                      <div className="text-3xl font-extrabold tabular-nums">
                        USD {usd}
                        <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
                          {plan.code === 'trial' ? ' / 7 days' : annual ? ' / year' : ' / month'}
                        </span>
                      </div>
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
