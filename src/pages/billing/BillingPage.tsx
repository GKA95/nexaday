import React, {useEffect, useState} from 'react';
import {Link, Navigate, useSearchParams} from 'react-router-dom';
import {CheckCircle2, Download, Moon, Printer, Sun} from 'lucide-react';
import type {EntitlementSummary, PlanCode} from '../../../shared/types';
import {BrandLogo} from '../../components/BrandLogo';
import {PageTransition} from '../../components/MotionPrimitives';
import {apiFetch} from '../../lib/api';
import {type ClientUser, useAppStore} from '../../store/useAppStore';

interface OrderRow {
  id: string;
  payment_reference: string;
  plan_code: string;
  billing_interval: string;
  usd_base_cents?: number;
  usd_discount_cents?: number;
  final_usd_cents: number;
  applied_rate: number;
  payable_ghs: number;
  currency: string;
  channel: string | null;
  status: string;
  verified_at: string | null;
  subscription_start_at: string | null;
  subscription_end_at: string | null;
  created_at: string;
}

export const BillingPage: React.FC = () => {
  const {
    authenticated,
    authLoading,
    user,
    entitlement,
    isDark,
    toggleTheme,
    setSessionFromAuth,
    showToast,
    bootstrapAuth,
  } = useAppStore();
  const [searchParams] = useSearchParams();
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [switchingPlan, setSwitchingPlan] = useState(false);

  const loadBilling = async () => {
    const res = await apiFetch<{
      orders: OrderRow[];
      entitlement: EntitlementSummary;
    }>('/api/billing/status');
    setOrders(res.orders);
  };

  useEffect(() => {
    if (!authenticated) return;
    const reference = searchParams.get('reference') || searchParams.get('trxref');
    const couponActivated = searchParams.get('coupon_activated');
    if (reference) {
      apiFetch<{ok: boolean}>(`/api/billing/verify/${encodeURIComponent(reference)}`)
        .then(async () => {
          setVerifyMsg(`Payment reference ${reference} verified and subscription activated.`);
          await bootstrapAuth({silent: true});
          await loadBilling();
        })
        .catch((err) => {
          setVerifyMsg(err instanceof Error ? err.message : 'Unable to verify payment.');
        });
    } else if (couponActivated) {
      setVerifyMsg(
        `Coupon applied and subscription activated (Reference: ${couponActivated}).`
      );
      bootstrapAuth({silent: true}).catch(() => {});
      loadBilling().catch(() => {});
    } else {
      loadBilling().catch(() => {});
    }
  }, [authenticated]);

  if (authLoading) return null;
  if (!authenticated || !user || !entitlement) return <Navigate to="/auth" replace />;

  const isAdmin = user.role !== 'customer';

  const handleAdminPlanSwitch = async (planCode: PlanCode) => {
    setSwitchingPlan(true);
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
    } finally {
      setSwitchingPlan(false);
    }
  };

  const handleCancelRenewal = async () => {
    setCancelling(true);
    try {
      await apiFetch('/api/billing/cancel', {method: 'POST'});
      await bootstrapAuth();
      await loadBilling();
    } finally {
      setCancelling(false);
    }
  };

  const downloadReceipt = (order: OrderRow) => {
    const receiptText = [
      'NEXADAY OFFICIAL PAYMENT RECEIPT',
      'NexaFlow Technologies',
      '-----------------------------------------',
      `Receipt Reference: ${order.payment_reference}`,
      `Customer Email: ${user.email}`,
      `Plan: NexaDay ${order.plan_code.toUpperCase()} (${order.billing_interval})`,
      ...(order.usd_discount_cents && order.usd_discount_cents > 0
        ? [
            `USD Subtotal: USD ${(((order.usd_base_cents ?? order.final_usd_cents + order.usd_discount_cents)) / 100).toFixed(2)}`,
            `Coupon Discount: -USD ${(order.usd_discount_cents / 100).toFixed(2)}`,
          ]
        : []),
      `USD Final Amount: USD ${(order.final_usd_cents / 100).toFixed(2)}`,
      `Amount Paid: ${order.currency} ${order.payable_ghs.toFixed(2)}`,
      `Channel: ${order.channel || 'Paystack'}`,
      `Status: ${order.status.toUpperCase()}`,
      `Verified At: ${order.verified_at || order.created_at}`,
      `Coverage Period: ${order.subscription_start_at?.slice(0, 10) || '-'} to ${order.subscription_end_at?.slice(0, 10) || '-'}`,
    ].join('\n');

    const blob = new Blob([receiptText], {type: 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexaday-receipt-${order.payment_reference}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1220] text-[#101828] dark:text-slate-100 px-4 py-8">
      <PageTransition className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <BrandLogo heightClass="h-8" />
          <div className="flex items-center gap-2 sm:gap-3 text-xs font-medium">
            <button
              type="button"
              onClick={toggleTheme}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
            {entitlement.hasProductivityAccess ? (
              <Link
                to="/app"
                className="px-4 py-2 rounded-xl bg-[#101828] dark:bg-[#2563EB] text-white min-h-[40px] flex items-center"
              >
                Back to Workspace
              </Link>
            ) : (
              <Link
                to="/upgrade"
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white min-h-[40px] flex items-center"
              >
                Upgrade to Unlock
              </Link>
            )}
          </div>
        </div>

        {verifyMsg && (
          <div className="rounded-xl border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 p-4 text-sm text-green-800 dark:text-green-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{verifyMsg}</span>
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold">Billing & Subscription</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Manage your NexaDay plan, AI credit balance, and payment receipts.
              </p>
            </div>
            <Link
              to="/upgrade"
              className="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              {entitlement.isTrial ? 'Upgrade Plan' : 'Renew / Change Plan'}
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-2">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Current Plan</div>
              <div className="mt-1 font-bold">{entitlement.planName}</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Status</div>
              <div className="mt-1 font-bold capitalize">
                {entitlement.accessState.replace(/_/g, ' ')}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">AI Credit Balance</div>
              <div className="mt-1 font-bold tabular-nums">
                {entitlement.aiCreditsBalance} / {entitlement.aiCreditsMonthlyAllowance}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500">Period End</div>
              <div className="mt-1 font-bold tabular-nums">
                {(entitlement.subscriptionEndAt || entitlement.trialEndAt || '-').slice(0, 10)}
              </div>
            </div>
          </div>

          {isAdmin && (
            <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs">
                <div className="font-bold text-[#2563EB] dark:text-blue-400">
                  Admin Free Plan Access
                </div>
                <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                  Switch active plan freely anytime without payment.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['trial', 'plus', 'pro'] as PlanCode[]).map((code) => (
                  <button
                    key={code}
                    type="button"
                    disabled={switchingPlan}
                    onClick={() => handleAdminPlanSwitch(code)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold capitalize min-h-[38px] ${
                      entitlement.planCode === code
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isAdmin && entitlement.accessState === 'active_subscription' && (
            <div className="pt-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelRenewal}
                className="text-xs font-semibold text-red-600 hover:underline"
              >
                {cancelling ? 'Scheduling cancellation...' : 'Cancel Subscription at Period End'}
              </button>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold">Payment History & Receipts</h2>
            <a
              href="/api/account/export"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB]"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Account JSON</span>
            </a>
          </div>

          {orders.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No payment orders have been created yet. Your 7-day free trial requires zero payment.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Plan</th>
                    <th className="py-2 pr-4 text-right">USD</th>
                    <th className="py-2 pr-4 text-right">Rate</th>
                    <th className="py-2 pr-4 text-right">GHS Paid</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2">Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr
                      key={o.id}
                      className="border-b border-slate-100 dark:border-slate-800/70"
                    >
                      <td className="py-3 pr-4 font-mono text-xs">{o.payment_reference}</td>
                      <td className="py-3 pr-4 capitalize">
                        {o.plan_code} ({o.billing_interval})
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums">
                        ${(o.final_usd_cents / 100).toFixed(2)}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums">
                        {o.applied_rate.toFixed(4)}
                      </td>
                      <td className="py-3 pr-4 text-right font-semibold tabular-nums">
                        GHS {o.payable_ghs.toFixed(2)}
                      </td>
                      <td className="py-3 pr-4 capitalize">{o.status}</td>
                      <td className="py-3">
                        <button
                          type="button"
                          onClick={() => downloadReceipt(o)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </PageTransition>
    </div>
  );
};
