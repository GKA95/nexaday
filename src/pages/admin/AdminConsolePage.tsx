import React, {useEffect, useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {
  Activity,
  Bot,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  HelpCircle,
  KeyRound,
  Lock,
  Moon,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {CouponRecord, EntitlementSummary, PlanCode} from '../../../shared/types';
import {BrandLogo} from '../../components/BrandLogo';
import {PageTransition} from '../../components/MotionPrimitives';
import {apiFetch, setMemoryAuthToken} from '../../lib/api';
import {type ClientUser, useAppStore} from '../../store/useAppStore';
import {DiagnosticsPanel} from '../public/DiagnosticsPage';

type AdminTab =
  | 'overview'
  | 'users'
  | 'plans'
  | 'fx'
  | 'orders'
  | 'ai'
  | 'coupons'
  | 'cms'
  | 'support'
  | 'diagnostics'
  | 'security'
  | 'audit';

interface BootstrapStatus {
  hasSuperAdmin: boolean;
  hasEnvPasscode: boolean;
  mfaEnabled?: boolean;
}

export const AdminConsolePage: React.FC = () => {
  const navigate = useNavigate();
  const {isDark, toggleTheme, entitlement, setSessionFromAuth, showToast, logout} = useAppStore();

  const [statusLoading, setStatusLoading] = useState(true);
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus>({
    hasSuperAdmin: true,
    hasEnvPasscode: false,
    mfaEnabled: false,
  });
  const [adminUser, setAdminUser] = useState<ClientUser | null>(null);

  // First-run bootstrap state (no MFA/TOTP)
  const [setupEmail, setSetupEmail] = useState('');
  const [setupName, setSetupName] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [bootstrapSuccess, setBootstrapSuccess] = useState(false);

  // Login state (password or synced ADMIN_PASSCODE secret, no TOTP)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [selectedPlan, setSelectedPlan] = useState<PlanCode>('pro');
  const [loginSubmitting, setLoginSubmitting] = useState(false);
  const [switchingPlan, setSwitchingPlan] = useState(false);
  const [showLoginSecret, setShowLoginSecret] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Security & secret management state
  const [securityStatus, setSecurityStatus] = useState<{
    adminEmail: string;
    role: string;
    hasEnvPasscode: boolean;
    hasDbSecret: boolean;
    mfaEnabled: boolean;
  } | null>(null);
  const [currentSecret, setCurrentSecret] = useState('');
  const [nextAdminEmail, setNextAdminEmail] = useState('');
  const [nextAdminSecret, setNextAdminSecret] = useState('');
  const [confirmAdminSecret, setConfirmAdminSecret] = useState('');
  const [copiedPortalUrl, setCopiedPortalUrl] = useState(false);

  // Dashboard tabs & data
  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<Record<string, any> | null>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [fxData, setFxData] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [aiSettings, setAiSettings] = useState<any>(null);
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [cmsData, setCmsData] = useState<any>(null);
  const [tickets, setTickets] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Emergency FX override form
  const [overrideRate, setOverrideRate] = useState('');
  const [overrideSource, setOverrideSource] = useState('Bank of Ghana Reference');
  const [overrideReason, setOverrideReason] = useState('');

  // New coupon form & management state
  const [couponCode, setCouponCode] = useState('');
  const [couponType, setCouponType] = useState<'percent' | 'fixed_usd_cents'>('percent');
  const [couponVal, setCouponVal] = useState(20);
  const [couponPlanRestriction, setCouponPlanRestriction] = useState<'all' | 'plus' | 'pro'>('all');
  const [couponMaxRedemptions, setCouponMaxRedemptions] = useState('');
  const [couponPerUserLimit, setCouponPerUserLimit] = useState('1');
  const [couponExpiresAt, setCouponExpiresAt] = useState('');
  const [couponFirstPaymentOnly, setCouponFirstPaymentOnly] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusyId, setCouponBusyId] = useState<string | null>(null);
  const [editingCouponId, setEditingCouponId] = useState<string | null>(null);
  const [confirmDeleteCouponId, setConfirmDeleteCouponId] = useState<string | null>(null);
  const [editCouponForm, setEditCouponForm] = useState<{
    code: string;
    discountType: 'percent' | 'fixed_usd_cents';
    discountValue: number;
    planRestriction: 'all' | 'plus' | 'pro';
    maxRedemptions: string;
    perUserLimit: string;
    expiresAt: string;
    firstPaymentOnly: boolean;
    isActive: boolean;
  }>({
    code: '',
    discountType: 'percent',
    discountValue: 10,
    planRestriction: 'all',
    maxRedemptions: '',
    perUserLimit: '1',
    expiresAt: '',
    firstPaymentOnly: false,
    isActive: true,
  });

  const checkBootstrap = async () => {
    setStatusLoading(true);
    try {
      const [st, me] = await Promise.all([
        apiFetch<BootstrapStatus>('/api/admin/bootstrap-status'),
        apiFetch<{
          authenticated: boolean;
          user: ClientUser | null;
          entitlement: EntitlementSummary | null;
        }>('/api/auth/me').catch(() => ({authenticated: false, user: null, entitlement: null})),
      ]);
      setBootstrapStatus(st);
      if (
        me.authenticated &&
        me.user &&
        me.entitlement &&
        ['super_admin', 'billing_admin', 'content_admin', 'support_admin'].includes(me.user.role)
      ) {
        setAdminUser(me.user);
        setSelectedPlan(me.entitlement.planCode);
        await setSessionFromAuth(me.user, me.entitlement);
      }
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    checkBootstrap();
  }, []);

  const loadTab = async (targetTab: AdminTab) => {
    setFeedback(null);
    if (targetTab === 'overview') {
      setOverview(await apiFetch('/api/admin/overview'));
    } else if (targetTab === 'users') {
      const d = await apiFetch<{users: any[]}>('/api/admin/users');
      setUsers(d.users);
    } else if (targetTab === 'plans') {
      const d = await apiFetch<{plans: any[]}>('/api/admin/plans');
      setPlans(d.plans);
    } else if (targetTab === 'fx') {
      setFxData(await apiFetch('/api/admin/exchange-rate'));
    } else if (targetTab === 'orders') {
      const d = await apiFetch<{orders: any[]}>('/api/admin/orders');
      setOrders(d.orders);
    } else if (targetTab === 'ai') {
      setAiSettings(await apiFetch('/api/admin/ai-settings'));
    } else if (targetTab === 'coupons') {
      const d = await apiFetch<{coupons: any[]}>('/api/admin/coupons');
      setCoupons(d.coupons);
    } else if (targetTab === 'cms') {
      setCmsData(await apiFetch('/api/admin/cms'));
    } else if (targetTab === 'support') {
      const d = await apiFetch<{tickets: any[]}>('/api/admin/support');
      setTickets(d.tickets);
    } else if (targetTab === 'security') {
      const st = await apiFetch<{
        adminEmail: string;
        role: string;
        hasEnvPasscode: boolean;
        hasDbSecret: boolean;
        mfaEnabled: boolean;
      }>('/api/admin/security-status');
      setSecurityStatus(st);
      setNextAdminEmail(st.adminEmail);
    } else if (targetTab === 'audit') {
      const d = await apiFetch<{logs: any[]}>('/api/admin/audit-logs');
      setAuditLogs(d.logs);
    }
  };

  useEffect(() => {
    if (adminUser) {
      loadTab(tab).catch(() => {});
    }
  }, [adminUser, tab]);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      await apiFetch<{ok: boolean}>('/api/admin/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          email: setupEmail,
          displayName: setupName,
          password: setupPassword,
        }),
      });
      setBootstrapSuccess(true);
      setLoginEmail(setupEmail);
      setLoginPassword(setupPassword);
      setBootstrapStatus({
        hasSuperAdmin: true,
        hasEnvPasscode: bootstrapStatus.hasEnvPasscode,
        mfaEnabled: false,
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Bootstrap failed.');
    }
  };

  const performAdminLogin = async (openWorkspaceImmediately: boolean) => {
    setAuthError(null);
    setLoginSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        token: string;
        user: ClientUser;
        entitlement: EntitlementSummary;
      }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          email: loginEmail.trim() || undefined,
          password: loginPassword,
          selectedPlan,
        }),
      });
      setMemoryAuthToken(res.token);
      setAdminUser(res.user);
      await setSessionFromAuth(res.user, res.entitlement, res.token);
      showToast(`Signed in with free ${res.entitlement.planName} access`);
      if (openWorkspaceImmediately) {
        navigate('/app');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoginSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    await performAdminLogin(true);
  };

  const handleSwitchAdminPlan = async (planCode: PlanCode) => {
    setSwitchingPlan(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        user: ClientUser;
        entitlement: EntitlementSummary;
      }>('/api/admin/active-plan', {
        method: 'POST',
        body: JSON.stringify({planCode}),
      });
      setAdminUser(res.user);
      setSelectedPlan(res.entitlement.planCode);
      await setSessionFromAuth(res.user, res.entitlement);
      setFeedback(`Free admin access switched to ${res.entitlement.planName}.`);
      showToast(`Switched to free ${res.entitlement.planName}`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not switch admin plan.');
    } finally {
      setSwitchingPlan(false);
    }
  };

  if (statusLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1220] text-slate-600 dark:text-slate-300 text-sm">
        Checking management console state...
      </div>
    );
  }

  const adminPlanOptions: Array<{code: PlanCode; label: string; subtitle: string}> = [
    {code: 'pro', label: 'NexaDay Pro', subtitle: 'All features & templates'},
    {code: 'plus', label: 'NexaDay Plus', subtitle: 'Core productivity & AI'},
    {code: 'trial', label: 'Trial Tier', subtitle: 'Starter plan view'},
  ];

  if (!adminUser) {
    const showBootstrapForm = !bootstrapStatus.hasSuperAdmin && !bootstrapStatus.hasEnvPasscode;

    return (
      <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1220] text-[#101828] dark:text-slate-100 flex items-center justify-center px-4 py-8">
        <PageTransition className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 sm:p-7 space-y-5 shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <BrandLogo heightClass="h-7" />
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                Admin Portal
              </span>
              <button
                type="button"
                onClick={toggleTheme}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {showBootstrapForm ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div>
                <h1 className="text-lg font-bold">Initial Super Admin Setup</h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  First-run setup (MFA/TOTP disabled). Alternatively, configure{' '}
                  <code>ADMIN_PASSCODE</code> in Cloudflare Secrets to sign in directly anytime.
                </p>
              </div>
              <input
                type="email"
                value={setupEmail}
                onChange={(e) => setSetupEmail(e.target.value)}
                placeholder="Admin Email"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
                required
              />
              <input
                type="text"
                value={setupName}
                onChange={(e) => setSetupName(e.target.value)}
                placeholder="Full Name"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
                required
              />
              <input
                type="password"
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                placeholder="Admin Secret / Passphrase (8+ chars)"
                minLength={8}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
                required
              />
              {authError && <p className="text-xs text-red-500">{authError}</p>}
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
              >
                Create Super Admin Account
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h1 className="text-lg font-bold flex items-center gap-2">
                  <KeyRound className="w-5 h-5 text-[#2563EB] dark:text-blue-400" />
                  <span>Super Admin Sign In</span>
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {bootstrapStatus.hasEnvPasscode
                    ? 'ADMIN_PASSCODE secret synced. Pick any plan below for immediate free admin access.'
                    : 'Sign in with your administrator email and secret/password for immediate free plan access.'}
                </p>
              </div>

              {bootstrapSuccess && (
                <div className="rounded-xl border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/40 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                  Super Admin account created. Sign in below to launch your plan or console.
                </div>
              )}

              {!bootstrapStatus.hasEnvPasscode && bootstrapStatus.hasSuperAdmin && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong>ADMIN_PASSCODE</strong> is not currently detected in this runtime&apos;s
                  secrets. Sign in with the admin password saved in this database, or add{' '}
                  <code>ADMIN_PASSCODE</code> under Cloudflare Worker → <strong>Settings → Variables
                  and Secrets</strong> (Type: <strong>Secret</strong>) to sync your login secret anytime.
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Admin Email {bootstrapStatus.hasEnvPasscode ? '(optional when using synced secret)' : ''}
                </label>
                <input
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="admin@nexaday.app"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
                  required={!bootstrapStatus.hasEnvPasscode}
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Admin Secret / Password
                </label>
                <div className="relative">
                  <input
                    type={showLoginSecret ? 'text' : 'password'}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter ADMIN_PASSCODE or admin password"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-3.5 pr-11 text-sm"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginSecret((v) => !v)}
                    aria-label={showLoginSecret ? 'Hide secret' : 'Show secret'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#101828] dark:hover:text-white"
                  >
                    {showLoginSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Choose Free Plan Access
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                    100% Free for Admin
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {adminPlanOptions.map((opt) => {
                    const active = selectedPlan === opt.code;
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        onClick={() => setSelectedPlan(opt.code)}
                        className={`rounded-xl border p-2.5 text-left transition-colors ${
                          active
                            ? 'border-[#2563EB] bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-400'
                        }`}
                      >
                        <div className="text-xs font-bold truncate">{opt.label}</div>
                        <div className="text-[10px] opacity-75 truncate mt-0.5">{opt.subtitle}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {authError && <p className="text-xs text-red-500">{authError}</p>}

              <div className="space-y-2 pt-1">
                <button
                  type="submit"
                  disabled={loginSubmitting}
                  className="w-full min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {loginSubmitting
                      ? 'Signing In...'
                      : `Sign In & Launch ${
                          adminPlanOptions.find((o) => o.code === selectedPlan)?.label || 'Workspace'
                        }`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={loginSubmitting}
                  onClick={() => performAdminLogin(false)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                >
                  Sign In to Management Console Instead
                </button>
              </div>
            </form>
          )}
        </PageTransition>
      </div>
    );
  }

  const navItems: Array<{id: AdminTab; label: string; icon: React.ElementType}> = [
    {id: 'overview', label: 'Business Overview', icon: Activity},
    {id: 'users', label: 'Users & Trials', icon: Users},
    {id: 'plans', label: 'USD Plans', icon: Tag},
    {id: 'fx', label: 'USD/GHS Rate', icon: RefreshCw},
    {id: 'orders', label: 'Orders & Refunds', icon: CreditCard},
    {id: 'ai', label: 'AI Governance', icon: Bot},
    {id: 'coupons', label: 'Coupons', icon: Tag},
    {id: 'cms', label: 'CMS Content', icon: FileText},
    {id: 'support', label: 'Support Desk', icon: HelpCircle},
    {id: 'security', label: 'Admin Secret & Access', icon: Lock},
    {id: 'diagnostics', label: 'OAuth Diagnostics', icon: ShieldCheck},
    {id: 'audit', label: 'Audit Logs', icon: ShieldAlert},
  ];

  const activeAdminPlan = entitlement?.planCode || selectedPlan;

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1220] text-[#101828] dark:text-slate-100">
      <header className="sticky top-0 z-30 h-14 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#101828]/95 backdrop-blur-md px-3 sm:px-6 flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Link to="/" className="shrink-0">
            <BrandLogo heightClass="h-6" />
          </Link>
          <span className="hidden md:inline text-xs font-bold text-[#2563EB] truncate">
            Private Management Console
          </span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-3 text-xs shrink-0">
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold min-h-[38px] whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>Open Workspace</span>
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <span className="hidden lg:inline text-slate-500 truncate max-w-[200px]">
            {adminUser.email} · {adminUser.role}
          </span>
          <button
            type="button"
            onClick={async () => {
              await logout();
              setAdminUser(null);
            }}
            className="px-2.5 py-2 min-h-[38px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 font-semibold whitespace-nowrap"
          >
            Sign Out
          </button>
        </div>
      </header>

      <PageTransition className="max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-5 min-w-0">
        {/* Free Admin Plan Switcher Banner */}
        <div className="rounded-2xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-[#2563EB] dark:text-blue-400">
              Admin Free Plan Access Unlocked
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Switch between Trial, Plus, and Pro anytime with zero Paystack charges. Active:{' '}
              <strong>{entitlement?.planName || 'NexaDay Pro'}</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {adminPlanOptions.map((opt) => {
              const active = activeAdminPlan === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  disabled={switchingPlan}
                  onClick={() => handleSwitchAdminPlan(opt.code)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold min-h-[38px] transition-colors ${
                    active
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#2563EB]'
                  }`}
                >
                  {active && <Check className="w-3.5 h-3.5" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 min-w-0">
          <aside className="lg:col-span-3 flex lg:flex-col overflow-x-auto lg:overflow-x-visible gap-2 pb-1 lg:pb-0 lg:space-y-1">
            {navItems.map((n) => {
              const Icon = n.icon;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setTab(n.id)}
                  className={`shrink-0 lg:w-full flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-left whitespace-nowrap ${
                    tab === n.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{n.label}</span>
                </button>
              );
            })}
          </aside>

          <main className="lg:col-span-9 space-y-5 min-w-0">
          {feedback && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
              {feedback}
            </div>
          )}

          {/* OVERVIEW */}
          {tab === 'overview' && overview && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-xs text-slate-500">Customer Accounts</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    {overview.metrics.totalUsers}
                  </div>
                  <div className="mt-1 text-xs text-slate-400 tabular-nums">
                    {overview.metrics.activeTrials} active trials · {overview.metrics.expiredTrials} expired
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-xs text-slate-500">USD Recurring (MRR / ARR)</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    ${overview.metrics.mrrUsdDollars.toFixed(2)}
                  </div>
                  <div className="mt-1 text-xs text-slate-400 tabular-nums">
                    ARR ${overview.metrics.arrUsdDollars.toFixed(2)} · {overview.metrics.activeSubscriptions} paid
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-xs text-slate-500">GHS Collected (Paystack)</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    GHS {overview.metrics.grossCollectedGhs.toFixed(2)}
                  </div>
                  <div className="mt-1 text-xs text-slate-400 tabular-nums">
                    Net GHS {overview.metrics.netCollectedGhs.toFixed(2)} (after fees/refunds)
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
                  <div className="text-xs text-slate-500">AI Requests & Conversion</div>
                  <div className="mt-1 text-2xl font-bold tabular-nums">
                    {overview.metrics.trialConversionRatePct}%
                  </div>
                  <div className="mt-1 text-xs text-slate-400 tabular-nums">
                    {overview.metrics.aiRequestsCount} AI calls · {overview.metrics.aiTokensConsumed} tokens
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 text-xs space-y-1">
                <div className="font-bold">Infrastructure & FX Status</div>
                <div className="text-slate-500">{overview.infrastructure.runtime}</div>
                <div className="text-slate-500">{overview.infrastructure.freeTierNote}</div>
                {overview.exchangeRate && (
                  <div className="text-slate-600 dark:text-slate-300 tabular-nums pt-1">
                    Active FX Rate: 1 USD = {overview.exchangeRate.rate} GHS ({overview.exchangeRate.provider})
                  </div>
                )}
              </div>
            </div>
          )}

          {/* USERS & TRIALS */}
          {tab === 'users' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 overflow-x-auto">
              <h2 className="text-base font-bold mb-3">Registered Accounts & Trials (Metadata Only)</h2>
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">Account</th>
                    <th className="py-2 pr-3">Role / State</th>
                    <th className="py-2 pr-3">Trial End</th>
                    <th className="py-2 pr-3">Subscription</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold">{u.display_name}</div>
                        <div className="text-slate-400">{u.email}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        {u.role} {u.is_suspended ? '· Suspended' : ''}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {u.trial_end_at ? String(u.trial_end_at).slice(0, 16) : '—'}
                      </td>
                      <td className="py-2.5 pr-3">
                        {u.sub_plan ? `${u.sub_plan} (${u.sub_status})` : 'None'}
                      </td>
                      <td className="py-2.5 space-x-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/users/${u.id}/extend-trial`, {
                              method: 'POST',
                              body: JSON.stringify({hours: 48, reason: 'Admin support extension'}),
                            });
                            setFeedback(`Extended trial for ${u.email} by 48 hours.`);
                            loadTab('users');
                          }}
                          className="text-[#2563EB] font-semibold"
                        >
                          +48h Trial
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch(`/api/admin/users/${u.id}/suspend`, {
                              method: 'POST',
                              body: JSON.stringify({suspend: !u.is_suspended}),
                            });
                            loadTab('users');
                          }}
                          className="text-red-600 font-semibold"
                        >
                          {u.is_suspended ? 'Restore' : 'Suspend'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* PLANS (USD ONLY) */}
          {tab === 'plans' && (
            <div className="space-y-4">
              <div className="text-xs text-slate-500">
                Base pricing is strictly denominated in integer USD cents. Checkout GHS totals update dynamically from the live USD/GHS rate.
              </div>
              {plans.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 flex flex-wrap items-center justify-between gap-4"
                >
                  <div>
                    <div className="font-bold text-base">{p.name} ({p.code})</div>
                    <div className="text-xs text-slate-500 tabular-nums mt-1">
                      Monthly: ${(p.usdMonthlyCents / 100).toFixed(2)} ({p.usdMonthlyCents} cents) · Annual: $
                      {(p.usdAnnualCents / 100).toFixed(2)} · AI Credits: {p.aiCreditsAllocation}/mo
                    </div>
                  </div>
                  {p.code !== 'trial' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const nextMonthly = window.prompt(
                          `Enter new monthly USD cents for ${p.name} (current ${p.usdMonthlyCents}):`,
                          String(p.usdMonthlyCents)
                        );
                        if (!nextMonthly) return;
                        await apiFetch(`/api/admin/plans/${p.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({usdMonthlyCents: Number(nextMonthly)}),
                        });
                        setFeedback(`Updated USD pricing for ${p.name}.`);
                        loadTab('plans');
                      }}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                    >
                      Edit USD Pricing
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* EXCHANGE RATE */}
          {tab === 'fx' && fxData && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">Current Approved USD → GHS Rate</div>
                  <div className="text-2xl font-bold tabular-nums mt-1">
                    {fxData.current
                      ? `1 USD = ${fxData.current.rate} GHS`
                      : 'No approved exchange rate available'}
                  </div>
                  {fxData.current && (
                    <div className="text-xs text-slate-400 mt-1 tabular-nums">
                      Provider: {fxData.current.provider} · Age: {fxData.current.ageHours}h (max{' '}
                      {fxData.maxAgeHours}h) · Quote TTL: {fxData.quotationValidityMinutes}m
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/api/admin/exchange-rate/refresh', {method: 'POST'});
                    setFeedback('Refreshed live USD/GHS rate from open.er-api.com');
                    loadTab('fx');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold flex items-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Fetch Live Rate Now</span>
                </button>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3">
                <h3 className="text-sm font-bold">Audited Emergency FX Override (Outage Only)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="number"
                    step="0.0001"
                    value={overrideRate}
                    onChange={(e) => setOverrideRate(e.target.value)}
                    placeholder="Rate (e.g. 15.25)"
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
                  />
                  <input
                    type="text"
                    value={overrideSource}
                    onChange={(e) => setOverrideSource(e.target.value)}
                    placeholder="Source citation"
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
                  />
                  <input
                    type="text"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Reason for override"
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/api/admin/exchange-rate/override', {
                      method: 'POST',
                      body: JSON.stringify({
                        rate: Number(overrideRate),
                        source: overrideSource,
                        reason: overrideReason,
                        validHours: 24,
                      }),
                    });
                    setFeedback('Emergency FX override recorded in audit log.');
                    loadTab('fx');
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold"
                >
                  Apply 24h Emergency Override
                </button>
              </div>
            </div>
          )}

          {/* ORDERS & REFUNDS */}
          {tab === 'orders' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 overflow-x-auto">
              <h2 className="text-base font-bold mb-3">Payment Orders & Paystack Ledger</h2>
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 pr-3">Reference</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">USD → GHS</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="py-2.5 pr-3 font-mono">{o.payment_reference}</td>
                      <td className="py-2.5 pr-3">{o.user_email}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        ${(o.final_usd_cents / 100).toFixed(2)} → GHS {Number(o.payable_ghs).toFixed(2)} (@{o.applied_rate})
                      </td>
                      <td className="py-2.5 pr-3 capitalize">{o.status}</td>
                      <td className="py-2.5">
                        {o.status === 'verified' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/admin/orders/${o.id}/refund`, {
                                method: 'POST',
                                body: JSON.stringify({reason: 'Admin refund reversal'}),
                              });
                              setFeedback(`Order ${o.payment_reference} marked refunded.`);
                              loadTab('orders');
                            }}
                            className="text-red-600 font-semibold"
                          >
                            Mark Refunded
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* AI GOVERNANCE */}
          {tab === 'ai' && aiSettings && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4 text-xs">
              <h2 className="text-base font-bold">AI Operations & Safety Controls</h2>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch('/api/admin/ai-settings', {
                      method: 'PATCH',
                      body: JSON.stringify({
                        ai_emergency_shutdown: !aiSettings.ai_emergency_shutdown,
                      }),
                    });
                    loadTab('ai');
                  }}
                  className={`px-4 py-2.5 rounded-xl font-semibold ${
                    aiSettings.ai_emergency_shutdown
                      ? 'bg-emerald-600 text-white'
                      : 'bg-red-600 text-white'
                  }`}
                >
                  {aiSettings.ai_emergency_shutdown
                    ? 'Lift Emergency AI Shutdown'
                    : 'Trigger Emergency AI Kill Switch'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div>
                  <div className="font-semibold mb-1">Active AI Mode</div>
                  <select
                    value={aiSettings.ai_mode}
                    onChange={async (e) => {
                      await apiFetch('/api/admin/ai-settings', {
                        method: 'PATCH',
                        body: JSON.stringify({ai_mode: e.target.value}),
                      });
                      loadTab('ai');
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                  >
                    <option value="offline_only">Mode A — Offline Rule-Based Only</option>
                    <option value="free_gemini_generic">Mode B — Free Gemini Generic Planning</option>
                  </select>
                </div>
                <div>
                  <div className="font-semibold mb-1">Permitted Free-Tier Model</div>
                  <select
                    value={aiSettings.ai_model}
                    onChange={async (e) => {
                      await apiFetch('/api/admin/ai-settings', {
                        method: 'PATCH',
                        body: JSON.stringify({ai_model: e.target.value}),
                      });
                      loadTab('ai');
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                  >
                    <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                    <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* COUPONS */}
          {tab === 'coupons' && (
            <div className="space-y-4">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setCouponError(null);
                  setCouponBusyId('create');
                  try {
                    await apiFetch('/api/admin/coupons', {
                      method: 'POST',
                      body: JSON.stringify({
                        code: couponCode.trim().toUpperCase(),
                        discountType: couponType,
                        discountValue: Number(couponVal),
                        planRestriction:
                          couponPlanRestriction === 'all' ? null : couponPlanRestriction,
                        firstPaymentOnly: couponFirstPaymentOnly,
                        maxRedemptions: couponMaxRedemptions.trim()
                          ? Number(couponMaxRedemptions)
                          : null,
                        perUserLimit: Math.max(1, Number(couponPerUserLimit) || 1),
                        expiresAt: couponExpiresAt ? `${couponExpiresAt}T23:59:59.000Z` : null,
                      }),
                    });
                    setCouponCode('');
                    setCouponMaxRedemptions('');
                    setCouponPerUserLimit('1');
                    setCouponExpiresAt('');
                    setCouponFirstPaymentOnly(false);
                    setCouponPlanRestriction('all');
                    await loadTab('coupons');
                    setFeedback('Coupon created and active immediately.');
                  } catch (err) {
                    setCouponError(
                      err instanceof Error ? err.message : 'Could not create coupon.'
                    );
                  } finally {
                    setCouponBusyId(null);
                  }
                }}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">Create Promo Coupon (USD Base)</h2>
                  <span className="text-[11px] text-slate-400">
                    Discounts apply before live USD → GHS checkout conversion
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      Coupon Code
                    </span>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={32}
                      value={couponCode}
                      onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                      placeholder="LAUNCH20"
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 uppercase font-mono"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      Discount Type
                    </span>
                    <select
                      value={couponType}
                      onChange={(e) =>
                        setCouponType(e.target.value as 'percent' | 'fixed_usd_cents')
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    >
                      <option value="percent">% Discount (1–100%)</option>
                      <option value="fixed_usd_cents">Fixed USD Cents (e.g. 200 = $2)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      {couponType === 'percent' ? 'Percent Off (%)' : 'USD Cents Off'}
                    </span>
                    <input
                      type="number"
                      required
                      min={1}
                      max={couponType === 'percent' ? 100 : 100000}
                      value={couponVal}
                      onChange={(e) => setCouponVal(Number(e.target.value))}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      Plan Restriction
                    </span>
                    <select
                      value={couponPlanRestriction}
                      onChange={(e) =>
                        setCouponPlanRestriction(e.target.value as 'all' | 'plus' | 'pro')
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    >
                      <option value="all">All Paid Plans (Plus &amp; Pro)</option>
                      <option value="plus">NexaDay Plus Only</option>
                      <option value="pro">NexaDay Pro Only</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      Max Redemptions (Optional)
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={couponMaxRedemptions}
                      onChange={(e) => setCouponMaxRedemptions(e.target.value)}
                      placeholder="Unlimited"
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      Uses Per Customer
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={couponPerUserLimit}
                      onChange={(e) => setCouponPerUserLimit(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-semibold text-slate-600 dark:text-slate-300 block">
                      Expiry Date (Optional)
                    </span>
                    <input
                      type="date"
                      value={couponExpiresAt}
                      onChange={(e) => setCouponExpiresAt(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>

                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none min-h-[40px]">
                      <input
                        type="checkbox"
                        checked={couponFirstPaymentOnly}
                        onChange={(e) => setCouponFirstPaymentOnly(e.target.checked)}
                        className="w-4 h-4 accent-[#2563EB]"
                      />
                      <span className="font-semibold text-slate-600 dark:text-slate-300">
                        First payment only
                      </span>
                    </label>
                  </div>
                </div>

                {couponError && <p className="text-xs text-red-500 font-medium">{couponError}</p>}

                <div className="pt-1">
                  <button
                    type="submit"
                    disabled={couponBusyId !== null}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold"
                  >
                    {couponBusyId === 'create' ? 'Creating...' : 'Create USD Coupon'}
                  </button>
                </div>
              </form>

              <div className="space-y-3">
                {coupons.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 text-center text-xs text-slate-500">
                    No coupons created yet. Create a promotional code above to get started.
                  </div>
                ) : (
                  coupons.map((c) => {
                    const isExpired =
                      Boolean(c.expires_at) && new Date(c.expires_at!).getTime() <= Date.now();
                    const isLimitReached =
                      c.max_redemptions !== null && c.redemption_count >= c.max_redemptions;
                    const isActive = Boolean(c.is_active) && !isExpired && !isLimitReached;
                    const isEditing = editingCouponId === c.id;
                    const isConfirmingDelete = confirmDeleteCouponId === c.id;

                    return (
                      <div
                        key={c.id}
                        className={`rounded-2xl border bg-white dark:bg-[#101828] p-4 space-y-3 text-xs ${
                          c.is_active
                            ? 'border-slate-200 dark:border-slate-800'
                            : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/30 dark:bg-amber-950/10'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-sm px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
                                {c.code}
                              </span>
                              {!c.is_active ? (
                                <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold">
                                  Stopped
                                </span>
                              ) : isExpired ? (
                                <span className="px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-semibold">
                                  Expired
                                </span>
                              ) : isLimitReached ? (
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                                  Limit Reached
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold">
                                  Active
                                </span>
                              )}
                              <span className="font-semibold text-[#2563EB] dark:text-blue-400">
                                {c.discount_type === 'percent'
                                  ? `${c.discount_value}% OFF`
                                  : `$${(c.discount_value / 100).toFixed(2)} USD OFF`}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400 tabular-nums">
                              <span>
                                Scope:{' '}
                                {c.plan_restriction
                                  ? `${c.plan_restriction.toUpperCase()} only`
                                  : 'All Plans'}
                              </span>
                              <span>
                                Redeemed: {c.redemption_count}
                                {c.max_redemptions !== null ? ` / ${c.max_redemptions}` : 'x'}
                              </span>
                              <span>Per customer: {c.per_user_limit}x</span>
                              {Boolean(c.first_payment_only) && <span>First payment only</span>}
                              {c.expires_at && (
                                <span>Expires: {String(c.expires_at).slice(0, 10)}</span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={couponBusyId !== null}
                              onClick={async () => {
                                setCouponError(null);
                                setCouponBusyId(c.id);
                                try {
                                  const nextActive = !Boolean(c.is_active);
                                  await apiFetch(`/api/admin/coupons/${c.id}`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({isActive: nextActive}),
                                  });
                                  await loadTab('coupons');
                                  setFeedback(
                                    nextActive
                                      ? `Coupon ${c.code} resumed and active.`
                                      : `Coupon ${c.code} stopped.`
                                  );
                                } catch (err) {
                                  setCouponError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to update coupon status.'
                                  );
                                } finally {
                                  setCouponBusyId(null);
                                }
                              }}
                              className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                                isActive || Boolean(c.is_active)
                                  ? 'border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                                  : 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                              }`}
                            >
                              {Boolean(c.is_active) ? (
                                <>
                                  <Pause className="w-3.5 h-3.5" />
                                  <span>Stop</span>
                                </>
                              ) : (
                                <>
                                  <Play className="w-3.5 h-3.5" />
                                  <span>Activate</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={couponBusyId !== null}
                              onClick={() => {
                                if (isEditing) {
                                  setEditingCouponId(null);
                                  return;
                                }
                                setConfirmDeleteCouponId(null);
                                setEditingCouponId(c.id);
                                setEditCouponForm({
                                  code: c.code,
                                  discountType: c.discount_type,
                                  discountValue: c.discount_value,
                                  planRestriction: c.plan_restriction || 'all',
                                  maxRedemptions:
                                    c.max_redemptions !== null ? String(c.max_redemptions) : '',
                                  perUserLimit: String(c.per_user_limit || 1),
                                  expiresAt: c.expires_at ? String(c.expires_at).slice(0, 10) : '',
                                  firstPaymentOnly: Boolean(c.first_payment_only),
                                  isActive: Boolean(c.is_active),
                                });
                              }}
                              className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              {isEditing ? (
                                <>
                                  <X className="w-3.5 h-3.5" />
                                  <span>Close</span>
                                </>
                              ) : (
                                <>
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </>
                              )}
                            </button>

                            {!isConfirmingDelete ? (
                              <button
                                type="button"
                                disabled={couponBusyId !== null}
                                onClick={() => {
                                  setEditingCouponId(null);
                                  setConfirmDeleteCouponId(c.id);
                                }}
                                className="min-h-[36px] px-3 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold inline-flex items-center gap-1.5"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={couponBusyId !== null}
                                  onClick={async () => {
                                    setCouponError(null);
                                    setCouponBusyId(c.id);
                                    try {
                                      await apiFetch(`/api/admin/coupons/${c.id}`, {
                                        method: 'DELETE',
                                      });
                                      setConfirmDeleteCouponId(null);
                                      await loadTab('coupons');
                                      setFeedback(`Coupon ${c.code} deleted.`);
                                    } catch (err) {
                                      setCouponError(
                                        err instanceof Error
                                          ? err.message
                                          : 'Could not delete coupon.'
                                      );
                                    } finally {
                                      setCouponBusyId(null);
                                    }
                                  }}
                                  className="min-h-[36px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCouponId(null)}
                                  className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {isEditing && (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              setCouponError(null);
                              setCouponBusyId(c.id);
                              try {
                                await apiFetch(`/api/admin/coupons/${c.id}`, {
                                  method: 'PATCH',
                                  body: JSON.stringify({
                                    code: editCouponForm.code.trim().toUpperCase(),
                                    discountType: editCouponForm.discountType,
                                    discountValue: Number(editCouponForm.discountValue),
                                    planRestriction:
                                      editCouponForm.planRestriction === 'all'
                                        ? null
                                        : editCouponForm.planRestriction,
                                    firstPaymentOnly: editCouponForm.firstPaymentOnly,
                                    maxRedemptions: editCouponForm.maxRedemptions.trim()
                                      ? Number(editCouponForm.maxRedemptions)
                                      : null,
                                    perUserLimit: Math.max(
                                      1,
                                      Number(editCouponForm.perUserLimit) || 1
                                    ),
                                    expiresAt: editCouponForm.expiresAt
                                      ? `${editCouponForm.expiresAt}T23:59:59.000Z`
                                      : null,
                                    isActive: editCouponForm.isActive,
                                  }),
                                });
                                setEditingCouponId(null);
                                await loadTab('coupons');
                                setFeedback(
                                  `Coupon ${editCouponForm.code.trim().toUpperCase()} updated.`
                                );
                              } catch (err) {
                                setCouponError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to save coupon changes.'
                                );
                              } finally {
                                setCouponBusyId(null);
                              }
                            }}
                            className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <label className="space-y-1">
                                <span className="font-semibold block">Code</span>
                                <input
                                  type="text"
                                  required
                                  minLength={3}
                                  maxLength={32}
                                  value={editCouponForm.code}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      code: e.target.value.toUpperCase(),
                                    }))
                                  }
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 uppercase font-mono"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="font-semibold block">Type</span>
                                <select
                                  value={editCouponForm.discountType}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      discountType: e.target.value as
                                        | 'percent'
                                        | 'fixed_usd_cents',
                                    }))
                                  }
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                                >
                                  <option value="percent">% Discount</option>
                                  <option value="fixed_usd_cents">Fixed USD Cents</option>
                                </select>
                              </label>
                              <label className="space-y-1">
                                <span className="font-semibold block">Value</span>
                                <input
                                  type="number"
                                  required
                                  min={1}
                                  max={
                                    editCouponForm.discountType === 'percent' ? 100 : 100000
                                  }
                                  value={editCouponForm.discountValue}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      discountValue: Number(e.target.value),
                                    }))
                                  }
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="font-semibold block">Plan Scope</span>
                                <select
                                  value={editCouponForm.planRestriction}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      planRestriction: e.target.value as 'all' | 'plus' | 'pro',
                                    }))
                                  }
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                                >
                                  <option value="all">All Paid Plans</option>
                                  <option value="plus">Plus Only</option>
                                  <option value="pro">Pro Only</option>
                                </select>
                              </label>
                              <label className="space-y-1">
                                <span className="font-semibold block">Max Redemptions</span>
                                <input
                                  type="number"
                                  min={1}
                                  value={editCouponForm.maxRedemptions}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      maxRedemptions: e.target.value,
                                    }))
                                  }
                                  placeholder="Unlimited"
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="font-semibold block">Per Customer Limit</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={editCouponForm.perUserLimit}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      perUserLimit: e.target.value,
                                    }))
                                  }
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="font-semibold block">Expires On</span>
                                <input
                                  type="date"
                                  value={editCouponForm.expiresAt}
                                  onChange={(e) =>
                                    setEditCouponForm((f) => ({
                                      ...f,
                                      expiresAt: e.target.value,
                                    }))
                                  }
                                  className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                                />
                              </label>
                              <div className="flex flex-col justify-center gap-2 pt-2">
                                <label className="inline-flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editCouponForm.firstPaymentOnly}
                                    onChange={(e) =>
                                      setEditCouponForm((f) => ({
                                        ...f,
                                        firstPaymentOnly: e.target.checked,
                                      }))
                                    }
                                    className="w-4 h-4 accent-[#2563EB]"
                                  />
                                  <span className="font-semibold">First payment only</span>
                                </label>
                                <label className="inline-flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editCouponForm.isActive}
                                    onChange={(e) =>
                                      setEditCouponForm((f) => ({
                                        ...f,
                                        isActive: e.target.checked,
                                      }))
                                    }
                                    className="w-4 h-4 accent-[#2563EB]"
                                  />
                                  <span className="font-semibold">Coupon active</span>
                                </label>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="submit"
                                disabled={couponBusyId !== null}
                                className="min-h-[38px] px-4 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold"
                              >
                                Save Changes
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCouponId(null)}
                                className="min-h-[38px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* CMS */}
          {tab === 'cms' && cmsData && (
            <div className="space-y-3">
              {(cmsData.sections || []).map((s: any) => (
                <div
                  key={s.key}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] space-y-2 text-xs"
                >
                  <div className="flex justify-between font-bold">
                    <span>
                      {s.key} — {s.title}
                    </span>
                    <span className="text-slate-400">{s.status}</span>
                  </div>
                  <div className="text-slate-500 truncate">{s.body_html}</div>
                </div>
              ))}
            </div>
          )}

          {/* SUPPORT DESK */}
          {tab === 'support' && (
            <div className="space-y-3">
              {tickets.map((t) => (
                <div
                  key={t.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] space-y-2 text-xs"
                >
                  <div className="flex justify-between">
                    <span className="font-bold">{t.subject}</span>
                    <span className="capitalize">{t.status}</span>
                  </div>
                  <div className="text-slate-400">{t.user_email} · {t.category}</div>
                  <button
                    type="button"
                    onClick={async () => {
                      const reply = window.prompt(`Reply to ${t.user_email}:`);
                      if (!reply) return;
                      await apiFetch(`/api/admin/support/${t.id}/reply`, {
                        method: 'POST',
                        body: JSON.stringify({body: reply, status: 'resolved'}),
                      });
                      setFeedback('Reply sent and ticket resolved.');
                      loadTab('support');
                    }}
                    className="text-[#2563EB] font-semibold"
                  >
                    Reply & Resolve
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* AUDIT LOGS */}
          {tab === 'audit' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2 text-xs">
              {auditLogs.map((l) => (
                <div
                  key={l.id}
                  className="py-2 border-b border-slate-100 dark:border-slate-800 flex flex-wrap justify-between gap-2"
                >
                  <span>
                    <strong>{l.action}</strong> · {l.target_type}:{l.target_id} ({l.reason || '—'})
                  </span>
                  <span className="text-slate-400 tabular-nums">{l.created_at}</span>
                </div>
              ))}
            </div>
          )}
          {/* ADMIN SECRET & ACCESS */}
          {tab === 'security' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold">Admin Portal Link & Secret Sync Status</h2>
                    <p className="text-slate-500 mt-0.5">
                      MFA / TOTP is disabled on Super Admin. Changing <code>ADMIN_PASSCODE</code> in Cloudflare Secrets syncs directly to this login anytime.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const portalUrl = `${window.location.origin}/management`;
                      await navigator.clipboard.writeText(portalUrl);
                      setCopiedPortalUrl(true);
                      setTimeout(() => setCopiedPortalUrl(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedPortalUrl ? 'Copied /management' : 'Copy Admin Link'}</span>
                  </button>
                </div>

                {securityStatus && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-slate-500">Environment Secret (ADMIN_PASSCODE)</div>
                      <div className="mt-1 font-bold text-sm">
                        {securityStatus.hasEnvPasscode ? 'Synced & Active' : 'Not Set in Env'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-slate-500">Database Admin Secret</div>
                      <div className="mt-1 font-bold text-sm">
                        {securityStatus.hasDbSecret ? 'Configured (Hashed)' : 'Not Set'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
                      <div className="text-slate-500">TOTP / MFA Status</div>
                      <div className="mt-1 font-bold text-sm text-[#16A34A]">Disabled</div>
                    </div>
                  </div>
                )}
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setFeedback(null);
                  if (nextAdminSecret && nextAdminSecret !== confirmAdminSecret) {
                    setFeedback('New secret and confirmation do not match.');
                    return;
                  }
                  try {
                    const res = await apiFetch<{ok: boolean; email: string}>('/api/admin/credentials', {
                      method: 'POST',
                      body: JSON.stringify({
                        currentSecret,
                        newEmail: nextAdminEmail.trim() || undefined,
                        newSecret: nextAdminSecret || undefined,
                      }),
                    });
                    setCurrentSecret('');
                    setNextAdminSecret('');
                    setConfirmAdminSecret('');
                    setAdminUser((prev) => (prev ? {...prev, email: res.email} : prev));
                    setFeedback('Super Admin credentials updated and synced to login immediately.');
                    loadTab('security');
                  } catch (err) {
                    setFeedback(err instanceof Error ? err.message : 'Unable to update admin secret.');
                  }
                }}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4 text-xs"
              >
                <div>
                  <h3 className="text-sm font-bold">Update Synced Admin Email or Secret</h3>
                  <p className="text-slate-500 mt-0.5">
                    Update your console secret directly here (synced immediately to database login), or update the{' '}
                    <code>ADMIN_PASSCODE</code> variable in Cloudflare Workers → Settings → Variables and Secrets anytime.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold block">Current Secret or ADMIN_PASSCODE</span>
                    <input
                      type="password"
                      required
                      value={currentSecret}
                      onChange={(e) => setCurrentSecret(e.target.value)}
                      placeholder="Current admin secret"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">Super Admin Email</span>
                    <input
                      type="email"
                      value={nextAdminEmail}
                      onChange={(e) => setNextAdminEmail(e.target.value)}
                      placeholder="admin@nexaday.app"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">New Admin Secret (optional, 8+ chars)</span>
                    <input
                      type="password"
                      minLength={8}
                      value={nextAdminSecret}
                      onChange={(e) => setNextAdminSecret(e.target.value)}
                      placeholder="Enter new admin secret"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold block">Confirm New Secret</span>
                    <input
                      type="password"
                      minLength={8}
                      value={confirmAdminSecret}
                      onChange={(e) => setConfirmAdminSecret(e.target.value)}
                      placeholder="Re-enter new admin secret"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold"
                >
                  Save & Sync Admin Credentials
                </button>
              </form>
            </div>
          )}

          {/* OAUTH DIAGNOSTICS */}
          {tab === 'diagnostics' && <DiagnosticsPanel />}
        </main>
        </div>
      </PageTransition>
    </div>
  );
};
