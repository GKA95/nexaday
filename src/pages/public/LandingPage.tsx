import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {AnimatePresence, motion} from 'motion/react';
import {
  ArrowRight,
  BarChart3,
  Calendar,
  Check,
  ChevronDown,
  FolderKanban,
  Lightbulb,
  Lock,
  Repeat,
  ShieldCheck,
  Smartphone,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type {ExchangeRateInfo, PlanDefinition} from '../../../shared/types';
import {
  InteractiveCard,
  NEXA_EASE,
  RevealSection,
  StaggerGroup,
  StaggerItem,
} from '../../components/MotionPrimitives';
import {PublicLayout} from '../../components/PublicLayout';
import {PWAInstallButton} from '../../components/PWAInstallButton';
import {apiFetch} from '../../lib/api';
import {PUBLIC_FAQ_ITEMS} from '../../lib/seoConfig';
import {useAppStore} from '../../store/useAppStore';

interface PricingPlanPayload extends PlanDefinition {
  monthlyGhs: number | null;
  annualGhs: number | null;
}

export const LandingPage: React.FC = () => {
  const authenticated = useAppStore((s) => s.authenticated);
  const [annual, setAnnual] = useState(false);
  const [plans, setPlans] = useState<PricingPlanPayload[]>([]);
  const [rate, setRate] = useState<ExchangeRateInfo | null>(null);
  const [cmsHero, setCmsHero] = useState<{title: string; body_html: string} | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [previewStage, setPreviewStage] = useState<number>(0);

  useEffect(() => {
    apiFetch<{plans: PricingPlanPayload[]; exchangeRate: ExchangeRateInfo | null}>(
      '/api/public/pricing'
    )
      .then((d) => {
        setPlans(d.plans);
        setRate(d.exchangeRate);
      })
      .catch(() => {});

    apiFetch<{sections: Array<{key: string; title: string; body_html: string}>}>(
      '/api/public/cms'
    )
      .then((d) => {
        const hero = d.sections.find((s) => s.key === 'hero');
        if (hero) setCmsHero(hero);
      })
      .catch(() => {});
  }, []);

  const workflowStages = [
    {
      step: '01. Capture Idea',
      title: 'Solar Cold-Storage Hub for Rural Farms',
      meta: 'Captured offline in 3 seconds · Energy and Renewable Energy',
      detail:
        'Off-grid pay-as-you-cool refrigeration pods near regional farm markets to reduce post-harvest spoilage.',
    },
    {
      step: '02. Research & Validate',
      title: 'Feasibility & Cost Evaluation',
      meta: 'Stage: Validating · Feasibility 4/5 · Impact 5/5',
      detail:
        'Structured validation questions, target audience mapping, required resources, and local market assumptions.',
    },
    {
      step: '03. Convert to Project',
      title: 'Project: Pilot Cold-Pod Blueprint',
      meta: '4 Milestones · 100% Real Task Progress',
      detail:
        'Convert validated ideas into tracked projects with milestones, deliverables, and linked research notes.',
    },
    {
      step: '04. Schedule & Execute',
      title: 'Daily Time Blocks & Focus Timer',
      meta: '09:00 AM Deep Work · 25m Pomodoro · Analytics Updated',
      detail:
        'Schedule priority tasks onto your daily timeline, run focus sessions, and track habit consistency.',
    },
  ];

  const faqs = PUBLIC_FAQ_ITEMS;

  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="relative overflow-hidden pt-12 pb-16 sm:pt-20 sm:pb-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <motion.div
              initial={{opacity: 0, y: 12}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.32, ease: NEXA_EASE}}
              className="lg:col-span-6 space-y-6"
            >
              <p className="text-sm font-semibold text-[#2563EB] dark:text-blue-400">
                NexaDay by NexaFlow Technologies
              </p>
              <h1 className="text-4xl sm:text-5xl lg:text-[3.25rem] font-extrabold tracking-tight text-[#101828] dark:text-white leading-[1.1] text-balance">
                {cmsHero?.title || 'Plan your day. Capture your ideas. Make things happen.'}
              </h1>
              <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                {cmsHero?.body_html ||
                  'One calm, offline-ready workspace combining an instant Idea Vault, daily task planning, projects, goals, habits, focus sessions, and privacy-first intelligence.'}
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                <Link
                  to={authenticated ? '/app' : '/auth?mode=trial'}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold text-sm sm:text-base transition-colors min-h-[48px]"
                >
                  <span>{authenticated ? 'Open Workspace' : 'Start Your 7-Day Free Trial'}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <a
                  href="#workflow"
                  className="inline-flex items-center justify-center px-6 py-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-[#101828] dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 font-medium text-sm sm:text-base transition-colors min-h-[48px]"
                >
                  Explore NexaDay
                </a>
                <PWAInstallButton variant="outline" />
              </div>

              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                No credit card required. No upfront payment. Paid Plus or Pro subscription required
                only after your 7-day trial ends.
              </p>
            </motion.div>

            {/* Interactive Product Preview (Clearly Labeled Illustrative Preview) */}
            <motion.div
              initial={{opacity: 0, y: 16}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.36, delay: 0.08, ease: NEXA_EASE}}
              className="lg:col-span-6"
            >
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] shadow-sm overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-[#101828] dark:text-white">
                    Signature Workflow · Illustrative Interactive Preview
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    Step {previewStage + 1} of 4
                  </span>
                </div>

                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {workflowStages.map((st, idx) => (
                      <button
                        key={st.step}
                        type="button"
                        onClick={() => setPreviewStage(idx)}
                        className={`px-3 py-2.5 rounded-xl text-left text-xs font-medium transition-colors min-h-[44px] ${
                          previewStage === idx
                            ? 'bg-[#101828] text-white dark:bg-[#2563EB]'
                            : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                        }`}
                      >
                        {st.step}
                      </button>
                    ))}
                  </div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={previewStage}
                      initial={{opacity: 0, y: 6}}
                      animate={{opacity: 1, y: 0}}
                      exit={{opacity: 0, y: -6}}
                      transition={{duration: 0.2, ease: NEXA_EASE}}
                      className="rounded-xl bg-[#F8FAFC] dark:bg-[#0B1220] border border-slate-200 dark:border-slate-800 p-5 space-y-2.5"
                    >
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {workflowStages[previewStage].meta}
                      </div>
                      <h2 className="text-lg font-bold text-[#101828] dark:text-white">
                        {workflowStages[previewStage].title}
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {workflowStages[previewStage].detail}
                      </p>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Core Capabilities */}
      <section
        id="workflow"
        className="py-16 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828]"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <RevealSection className="max-w-2xl">
            <h2 className="text-2xl sm:text-3xl font-bold text-[#101828] dark:text-white text-balance">
              Everything required to move from spontaneous thought to measurable execution.
            </h2>
            <p className="mt-3 text-slate-600 dark:text-slate-300 text-sm sm:text-base">
              Built mobile-first so you can capture ideas on the move, plan your mornings on desktop,
              and stay productive even on unstable internet connections.
            </p>
          </RevealSection>

          <StaggerGroup className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[
              {
                icon: Lightbulb,
                title: '01. NexaDay Idea Vault',
                desc: 'Capture spontaneous ideas in under three seconds—text or voice, online or offline—with auto-saved drafts, evaluation scores, and one-click conversion into projects or tasks.',
              },
              {
                icon: Calendar,
                title: '02. Smart Daily Planner & Calendar',
                desc: 'Time-block your available working hours, detect schedule conflicts locally, manage recurring tasks, and export to .ICS or Google Calendar.',
              },
              {
                icon: FolderKanban,
                title: '03. Projects, Goals & Habit Streaks',
                desc: 'Track milestones and deliverables calculated strictly from real task completions, set quarterly goals, and monitor custom weekday habit streaks.',
              },
              {
                icon: WifiOff,
                title: '04. Offline-First Progressive Web App',
                desc: 'Install directly onto Android, iPhone, or Desktop from your browser. IndexedDB keeps your workspace fast and operational even offline.',
              },
              {
                icon: Sparkles,
                title: '05. Privacy-Guarded Multi-LLM Assistance',
                desc: 'Deterministic rule-based daily insights run locally with zero credits. Optional multi-provider planning routes across Groq, Gemini, Cloudflare AI, and OpenRouter free tiers with strict privacy guardrails.',
              },
              {
                icon: BarChart3,
                title: '06. Real Productivity Analytics',
                desc: 'Measure actual task completion rates, estimated vs. actual hours, focus sessions, and idea implementation velocity—never fabricated scores.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <StaggerItem key={item.title}>
                  <InteractiveCard className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 p-6 bg-[#F8FAFC] dark:bg-[#0B1220] hover:border-[#2563EB]/50 transition-colors">
                    <Icon className="w-6 h-6 text-[#2563EB] dark:text-blue-400" />
                    <h3 className="mt-4 text-lg font-semibold text-[#101828] dark:text-white">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                      {item.desc}
                    </p>
                  </InteractiveCard>
                </StaggerItem>
              );
            })}
          </StaggerGroup>

          {/* Answer-First Comparison Matrix for Search & AI Discovery */}
          <RevealSection className="mt-12 rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1220] overflow-hidden">
            <div className="p-6 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-xl font-bold text-[#101828] dark:text-white">
                Why choose NexaDay (Nexa) for your daily work over separate apps?
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 max-w-3xl">
                Most people juggle four separate tools—a to-do list, a calendar, a notes app, and a habit tracker. NexaDay connects your ideas, daily tasks, schedule, focus sessions, and goals inside one offline-ready system.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-6 font-semibold">Daily Work Need</th>
                    <th className="py-3 px-6 font-semibold text-[#2563EB]">NexaDay (Nexa)</th>
                    <th className="py-3 px-6 font-semibold">Standard To-Do / Notes Apps</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-[#101828] dark:text-white">
                      Tasks, Alarms & Time Blocking
                    </td>
                    <td className="py-3.5 px-6">
                      Exact AM/PM task scheduling, local device alerts, subtasks, and hourly calendar blocks in one window
                    </td>
                    <td className="py-3.5 px-6 text-slate-500 dark:text-slate-400">
                      Split across separate checklist and calendar apps
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-[#101828] dark:text-white">
                      Idea Capture to Project Execution
                    </td>
                    <td className="py-3.5 px-6">
                      Voice harmonics & 3-second Idea Vault with 1-click conversion into tracked Projects, Tasks, and Goals
                    </td>
                    <td className="py-3.5 px-6 text-slate-500 dark:text-slate-400">
                      Raw notes stay buried with no execution links
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-[#101828] dark:text-white">
                      Deep Focus & Distraction Lock
                    </td>
                    <td className="py-3.5 px-6">
                      Built-in Pomodoro timer with optional full-screen Focus Lock and habit streak tracking
                    </td>
                    <td className="py-3.5 px-6 text-slate-500 dark:text-slate-400">
                      Requires separate timer and habit tracker apps
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3.5 px-6 font-medium text-[#101828] dark:text-white">
                      Offline Mobile Speed (Android & iOS)
                    </td>
                    <td className="py-3.5 px-6">
                      Installable PWA with IndexedDB local saves and automatic cloud sync on reconnect
                    </td>
                    <td className="py-3.5 px-6 text-slate-500 dark:text-slate-400">
                      Often slow or unusable without continuous internet
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </RevealSection>
        </div>
      </section>

      {/* Live USD -> GHS Pricing Preview */}
      <section className="py-16 border-t border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#101828] dark:text-white">
                Simple USD Plans with Automatic GHS Checkout Conversion
              </h2>
              <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300">
                Start with a full 7-day free trial. Annual billing gives 12 months for the price of 10.
              </p>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/80 dark:bg-slate-800 self-start">
              <button
                type="button"
                onClick={() => setAnnual(false)}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                  !annual
                    ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setAnnual(true)}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                  annual
                    ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Annual (Save 2 Months)
              </button>
            </div>
          </div>

          {rate && (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Current Reference Rate: USD 1 = GHS {rate.rate.toFixed(4)} · Source: {rate.provider} ·
              Updated {new Date(rate.fetchedAt).toLocaleString()}
            </p>
          )}

          <StaggerGroup className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
            {plans.map((plan) => {
              const usdPrice =
                plan.code === 'trial'
                  ? 0
                  : annual
                    ? plan.usdAnnualCents / 100
                    : plan.usdMonthlyCents / 100;
              const ghsPrice =
                plan.code === 'trial'
                  ? 0
                  : annual
                    ? plan.annualGhs
                    : plan.monthlyGhs;
              const isPro = plan.code === 'pro';

              return (
                <StaggerItem key={plan.id}>
                  <InteractiveCard
                    className={`h-full rounded-2xl p-6 flex flex-col justify-between border ${
                      isPro
                        ? 'border-[#2563EB] bg-white dark:bg-[#101828] shadow-sm'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828]'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <h3 className="text-lg font-bold text-[#101828] dark:text-white">
                          {plan.name}
                        </h3>
                        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                          {plan.code === 'trial' ? '168 hours' : annual ? 'Per year' : 'Per month'}
                        </span>
                      </div>

                      <div className="mt-4 flex items-baseline gap-2">
                        <span className="text-3xl font-extrabold text-[#101828] dark:text-white tabular-nums">
                          USD {usdPrice}
                        </span>
                        {ghsPrice !== null && ghsPrice > 0 && (
                          <span className="text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                            (≈ GHS {ghsPrice.toFixed(2)})
                          </span>
                        )}
                      </div>

                      <ul className="mt-6 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                        {plan.features.map((f) => (
                          <li key={f} className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <Link
                      to="/auth?mode=trial"
                      className={`mt-8 w-full min-h-[44px] rounded-xl flex items-center justify-center text-sm font-semibold transition-colors ${
                        plan.code === 'trial'
                          ? 'bg-[#101828] dark:bg-slate-800 text-white hover:opacity-90'
                          : 'bg-[#2563EB] text-white hover:bg-blue-700'
                      }`}
                    >
                      {plan.code === 'trial' ? 'Start Free Trial' : 'Start with 7-Day Free Trial'}
                    </Link>
                  </InteractiveCard>
                </StaggerItem>
              );
            })}
          </StaggerGroup>
        </div>
      </section>

      {/* Privacy & PWA Install Guarantee */}
      <section className="py-14 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828]">
        <RevealSection className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="flex items-start gap-4">
            <ShieldCheck className="w-6 h-6 text-[#16A34A] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-[#101828] dark:text-white">
                Zero Ads. Zero Data Selling.
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                Your private ideas, notes, and journals belong strictly to you and are never shared
                with advertisers or transmitted to unpaid external AI tiers.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-4">
            <Lock className="w-6 h-6 text-[#2563EB] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-[#101828] dark:text-white">
                Verified Paystack Ghana Checkout
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                Pay securely in GHS using MTN Mobile Money, Telecel Cash, ATMoney, Visa, or
                Mastercard after your trial—with full downloadable receipts.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-4">
            <Smartphone className="w-6 h-6 text-[#7C3AED] shrink-0 mt-0.5" />
            <div>
              <h3 className="font-semibold text-[#101828] dark:text-white">
                Install Directly From Browser
              </h3>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                No APK sideloading or app store delays. Add NexaDay to your home screen on Android,
                iOS Safari, or Desktop in seconds.
              </p>
            </div>
          </div>
        </RevealSection>
      </section>

      {/* FAQ */}
      <section className="py-16 border-t border-slate-200 dark:border-slate-800">
        <RevealSection className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-2xl sm:text-3xl font-bold text-[#101828] dark:text-white text-center">
            Frequently Asked Questions
          </h2>
          <div className="mt-8 space-y-3">
            {faqs.map((item, i) => (
              <div
                key={item.q}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left text-sm sm:text-base font-semibold text-[#101828] dark:text-white min-h-[52px]"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                      openFaq === i ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {openFaq === i && (
                    <motion.div
                      initial={{opacity: 0, height: 0}}
                      animate={{opacity: 1, height: 'auto'}}
                      exit={{opacity: 0, height: 0}}
                      transition={{duration: 0.22, ease: NEXA_EASE}}
                      className="overflow-hidden"
                    >
                      <div className="px-5 pb-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {item.a}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ))}
          </div>
        </RevealSection>
      </section>
    </PublicLayout>
  );
};
