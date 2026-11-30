import React, {useState} from 'react';
import {Link, Navigate, useLocation} from 'react-router-dom';
import {AnimatePresence, motion} from 'motion/react';
import {
  BarChart3,
  Bell,
  Calendar,
  CheckSquare,
  Clock,
  CreditCard,
  FileText,
  FolderKanban,
  HelpCircle,
  Home,
  LayoutTemplate,
  Lightbulb,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Target,
  Timer,
  WifiOff,
  X,
} from 'lucide-react';
import {useOnlineStatus, useServiceWorkerState} from '../lib/pwa';
import {useAppStore} from '../store/useAppStore';
import {AlarmManager} from './AlarmManager';
import {BrandLogo} from './BrandLogo';
import {FocusLockOverlay} from './FocusLockOverlay';
import {GlobalProgressBar, triggerNavigationProgress} from './GlobalProgressBar';
import {NEXA_EASE, PageTransition} from './MotionPrimitives';
import {PWAInstallButton} from './PWAInstallButton';
import {QuickAddModal, type QuickAddKind} from './QuickAddModal';

export const AppShell: React.FC<{children: React.ReactNode}> = ({children}) => {
  const {
    authLoading,
    authenticated,
    user,
    entitlement,
    isDark,
    toggleTheme,
    syncing,
    pendingSyncCount,
    lastSyncAt,
    refreshWorkspaceData,
    toastMessage,
    clearToast,
  } = useAppStore();

  const isOnline = useOnlineStatus();
  const swReady = useServiceWorkerState();

  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddKind, setQuickAddKind] = useState<QuickAddKind>('idea');

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1220]">
        <div className="text-sm font-medium text-slate-500 dark:text-slate-400">
          Loading NexaDay workspace...
        </div>
      </div>
    );
  }

  if (!authenticated || !user || !entitlement) {
    return <Navigate to="/auth" replace />;
  }

  // Strict application lock when 7-day free trial or paid subscription expires
  if (!entitlement.hasProductivityAccess) {
    return <Navigate to="/upgrade" replace />;
  }

  if (!user.onboardingCompleted && location.pathname !== '/onboarding') {
    return <Navigate to="/onboarding" replace />;
  }

  const trialDaysLeft = Math.max(0, Math.ceil(entitlement.trialRemainingHours / 24));

  const primaryDesktopNav = [
    {to: '/app', label: 'Home', icon: Home},
    {to: '/app/tasks', label: 'Tasks', icon: CheckSquare},
    {to: '/app/ideas', label: 'Idea Vault', icon: Lightbulb},
    {to: '/app/planner', label: 'Daily Planner', icon: Clock},
    {to: '/app/calendar', label: 'Calendar', icon: Calendar},
    {to: '/app/projects', label: 'Projects', icon: FolderKanban},
    {to: '/app/goals', label: 'Goals', icon: Target},
    {to: '/app/habits', label: 'Habits', icon: Repeat},
    {to: '/app/focus', label: 'Focus Mode', icon: Timer},
    {to: '/app/notes', label: 'Notes & Journal', icon: FileText},
    {to: '/app/analytics', label: 'Analytics', icon: BarChart3},
    {to: '/app/ai', label: 'NexaDay AI', icon: Sparkles},
    {to: '/app/templates', label: 'Templates', icon: LayoutTemplate},
    {to: '/app/search', label: 'Global Search', icon: Search},
  ];

  const mobileBottomTabs = [
    {to: '/app', label: 'Home', icon: Home},
    {to: '/app/tasks', label: 'Tasks', icon: CheckSquare},
    {to: '/app/ideas', label: 'Ideas', icon: Lightbulb},
    {to: '/app/calendar', label: 'Calendar', icon: Calendar},
  ];

  const isAdmin = user.role !== 'customer';

  const moreDrawerLinks = [
    {to: '/app/planner', label: 'Daily Planner', icon: Clock},
    {to: '/app/projects', label: 'Projects', icon: FolderKanban},
    {to: '/app/goals', label: 'Goals', icon: Target},
    {to: '/app/habits', label: 'Habits', icon: Repeat},
    {to: '/app/focus', label: 'Focus Mode', icon: Timer},
    {to: '/app/notes', label: 'Notes & Journal', icon: FileText},
    {to: '/app/analytics', label: 'Analytics', icon: BarChart3},
    {to: '/app/ai', label: 'NexaDay AI', icon: Sparkles},
    {to: '/app/templates', label: 'Templates', icon: LayoutTemplate},
    {to: '/app/search', label: 'Global Search', icon: Search},
    {to: '/app/notifications', label: 'Notifications', icon: Bell},
    {to: '/billing', label: isAdmin ? 'Switch Free Plan' : 'Billing & Plan', icon: CreditCard},
    {to: '/app/settings', label: 'Settings & Backups', icon: Settings},
    {to: '/support', label: 'Support Center', icon: HelpCircle},
    ...(isAdmin ? [{to: '/management', label: 'Admin Console', icon: ShieldCheck}] : []),
  ];

  const websiteInfoLinks = [
    {to: '/features', label: 'Features Overview'},
    {to: '/pricing', label: 'Pricing & FX Calculator'},
    {to: '/blog', label: 'Product Guides'},
    {to: '/about', label: 'About NexaDay'},
    {to: '/contact', label: 'Contact Us'},
    {to: '/privacy', label: 'Privacy Policy'},
    {to: '/terms', label: 'Terms of Service'},
    {to: '/cancellation-policy', label: 'Refund Policy'},
  ];

  const openQuickAdd = (kind: QuickAddKind) => {
    setQuickAddKind(kind);
    setQuickAddOpen(true);
  };

  const preloadRoute = (path: string) => {
    if (path === '/app') void import('../pages/app/DashboardPage');
    else if (path.startsWith('/app/tasks')) void import('../pages/app/TasksPage');
    else if (path.startsWith('/app/ideas')) void import('../pages/app/IdeasPage');
    else if (path.startsWith('/app/planner') || path.startsWith('/app/calendar'))
      void import('../pages/app/PlannerCalendarPages');
    else if (
      path.startsWith('/app/projects') ||
      path.startsWith('/app/goals') ||
      path.startsWith('/app/habits')
    )
      void import('../pages/app/ProjectsGoalsHabitsPages');
    else if (path.startsWith('/app/focus') || path.startsWith('/app/notes'))
      void import('../pages/app/FocusNotesPages');
    else if (path.startsWith('/app/analytics') || path.startsWith('/app/ai'))
      void import('../pages/app/AnalyticsAiPages');
  };

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] dark:bg-[#0B1220] text-[#101828] dark:text-slate-100">
      <GlobalProgressBar />
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828]">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <Link to="/app" className="shrink-0">
            <BrandLogo heightClass="h-7" />
          </Link>
        </div>

        <div className="px-4 pt-3 pb-2">
          <button
            type="button"
            onClick={() => openQuickAdd('idea')}
            className="w-full min-h-[42px] rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
          >
            <Lightbulb className="w-4 h-4" />
            <span>Capture Idea</span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5">
          {primaryDesktopNav.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/app'
                ? location.pathname === '/app'
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                onPointerEnter={() => preloadRoute(item.to)}
                onClick={() => triggerNavigationProgress()}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-blue-50 text-[#2563EB] dark:bg-blue-950/60 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Trial / Plan Status Footer */}
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          {isAdmin ? (
            <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/70 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between font-semibold text-[#101828] dark:text-white">
                <span>{entitlement.planName}</span>
                <span className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400">
                  Admin Free
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <Link
                  to="/upgrade"
                  className="font-medium text-[#2563EB] dark:text-blue-400 hover:underline"
                >
                  Switch Plan
                </Link>
                <Link
                  to="/management"
                  className="font-medium text-slate-600 dark:text-slate-300 hover:underline"
                >
                  Admin Console
                </Link>
              </div>
            </div>
          ) : entitlement.isTrial ? (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[#101828] dark:text-white">
                <span>7-Day Free Trial</span>
                <span className="tabular-nums text-[#2563EB] dark:text-blue-400">
                  {trialDaysLeft}d left
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {entitlement.aiCreditsBalance} AI credits remaining
              </p>
              <Link
                to="/upgrade"
                className="mt-2.5 block text-center py-2 rounded-lg bg-[#101828] dark:bg-[#2563EB] text-white text-xs font-medium hover:opacity-90"
              >
                Upgrade to Plus or Pro
              </Link>
            </div>
          ) : (
            <Link
              to="/billing"
              className="block rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 text-xs"
            >
              <div className="font-semibold text-[#101828] dark:text-white">
                {entitlement.planName}
              </div>
              <div className="mt-0.5 text-slate-500 dark:text-slate-400 tabular-nums">
                {entitlement.aiCreditsBalance} AI credits available
              </div>
            </Link>
          )}

          <div className="flex items-center justify-between gap-2 px-1">
            <Link
              to="/app/settings"
              className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#101828] dark:hover:text-white min-h-[36px]"
            >
              <Settings className="w-4 h-4" />
              <span className="truncate max-w-[120px]">{user.displayName}</span>
            </Link>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Compact Top Bar (Mobile + Desktop utility bar) */}
        <header className="sticky top-0 z-30 h-14 bg-white/90 dark:bg-[#101828]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link to="/app" className="lg:hidden shrink-0">
              <BrandLogo heightClass="h-6" />
            </Link>
            <span className="hidden lg:inline text-sm font-semibold text-[#101828] dark:text-white truncate">
              {primaryDesktopNav.find((n) =>
                n.to === '/app'
                  ? location.pathname === '/app'
                  : location.pathname.startsWith(n.to)
              )?.label || 'Workspace'}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <div
              role="status"
              aria-live="polite"
              title={
                !isOnline
                  ? pendingSyncCount > 0
                    ? `Offline mode — ${pendingSyncCount} ${pendingSyncCount === 1 ? 'change' : 'changes'} queued in IndexedDB for Background Sync`
                    : 'Offline mode — changes are saved locally on this device and will sync automatically when reconnected'
                  : syncing
                    ? 'Syncing workspace with cloud...'
                    : pendingSyncCount > 0
                      ? `${pendingSyncCount} ${pendingSyncCount === 1 ? 'change' : 'changes'} pending background sync`
                      : `Online${swReady ? ' · Offline cache ready' : ''}${lastSyncAt ? ` · Last synced ${new Date(lastSyncAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}` : ''}`
              }
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium select-none transition-colors ${
                !isOnline
                  ? 'bg-amber-50/90 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200 border border-amber-200/80 dark:border-amber-900/60'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {!isOnline ? (
                <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              ) : (
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    syncing || pendingSyncCount > 0 ? 'bg-[#2563EB] animate-pulse' : 'bg-[#16A34A]'
                  }`}
                />
              )}
              <span className={!isOnline ? 'inline whitespace-nowrap' : 'hidden sm:inline whitespace-nowrap'}>
                {!isOnline
                  ? pendingSyncCount > 0
                    ? `Offline · ${pendingSyncCount} queued`
                    : 'Offline · Saved'
                  : syncing
                    ? 'Syncing'
                    : pendingSyncCount > 0
                      ? `Syncing (${pendingSyncCount})`
                      : 'Synced'}
              </span>
            </div>

            <PWAInstallButton
              variant="compact"
              className="!py-1.5 !px-2 sm:!px-3 !min-h-[38px] text-xs"
            />

            <button
              type="button"
              onClick={toggleTheme}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              title={isDark ? 'Light theme' : 'Dark theme'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>

            <Link
              to="/app/search"
              className="hidden sm:flex lg:hidden min-w-[40px] min-h-[40px] items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Global Search"
            >
              <Search className="w-4 h-4" />
            </Link>
            <button
              type="button"
              onClick={() => refreshWorkspaceData()}
              disabled={!isOnline}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              title={isOnline ? 'Sync workspace' : 'Sync unavailable while offline'}
              aria-label="Sync workspace"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin text-[#2563EB]' : ''}`} />
            </button>
            <Link
              to="/app/notifications"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
            </Link>
            <button
              type="button"
              onClick={() => openQuickAdd('task')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#101828] dark:bg-[#2563EB] text-white text-xs font-medium whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Quick Add</span>
            </button>
          </div>
        </header>

        {/* Subtle Offline Reassurance Strip */}
        {!isOnline && (
          <div
            role="status"
            aria-live="polite"
            className="bg-amber-50/80 dark:bg-amber-950/25 border-b border-amber-200/70 dark:border-amber-900/50 px-4 sm:px-6 py-1.5 flex items-center justify-center gap-2 text-xs text-amber-900 dark:text-amber-200"
          >
            <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              Working offline — your changes are saved locally on this device and will sync automatically when reconnected.
            </span>
          </div>
        )}

        {/* Trial countdown strip on mobile */}
        {!isAdmin && entitlement.isTrial && (
          <div className="lg:hidden bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200/70 dark:border-blue-900/60 px-4 py-2 flex items-center justify-between text-xs">
            <span className="font-medium text-blue-900 dark:text-blue-200 tabular-nums">
              Free Trial: {trialDaysLeft}d left · {entitlement.aiCreditsBalance} AI credits
            </span>
            <Link to="/upgrade" className="font-semibold text-[#2563EB] dark:text-blue-400">
              Upgrade
            </Link>
          </div>
        )}

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-7xl w-full mx-auto min-w-0">
          <PageTransition key={location.pathname}>{children}</PageTransition>
        </main>
      </div>

      {/* Mobile Floating Quick-Add Action (positioned above bottom nav without covering tabs) */}
      <button
        type="button"
        onClick={() => openQuickAdd('idea')}
        className="lg:hidden fixed right-4 bottom-20 z-40 w-12 h-12 rounded-2xl bg-[#2563EB] text-white shadow-lg flex items-center justify-center active:scale-95 transition-transform"
        aria-label="Quick capture idea or task"
      >
        <Plus className="w-6 h-6" />
      </button>

      {/* Mobile 5-Tab Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#101828]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {mobileBottomTabs.map((tab) => {
            const Icon = tab.icon;
            const active =
              tab.to === '/app'
                ? location.pathname === '/app'
                : location.pathname.startsWith(tab.to);
            return (
              <Link
                key={tab.to}
                to={tab.to}
                onTouchStart={() => preloadRoute(tab.to)}
                onPointerEnter={() => preloadRoute(tab.to)}
                onClick={() => triggerNavigationProgress()}
                className={`flex flex-col items-center justify-center min-h-[44px] text-[11px] font-semibold active:scale-95 transition-all ${
                  active
                    ? 'text-[#2563EB] dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="mt-0.5">{tab.label}</span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className="flex flex-col items-center justify-center min-h-[44px] text-[11px] font-semibold text-slate-500 dark:text-slate-400 active:scale-95 transition-all"
          >
            <Menu className="w-5 h-5" />
            <span className="mt-0.5">More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Bottom Sheet Drawer */}
      <AnimatePresence>
        {moreOpen && (
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.18}}
            className="lg:hidden fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMoreOpen(false);
            }}
          >
            <motion.div
              initial={{y: 48, opacity: 0.85}}
              animate={{y: 0, opacity: 1}}
              exit={{y: 48, opacity: 0}}
              transition={{duration: 0.24, ease: NEXA_EASE}}
              className="w-full max-h-[86vh] overflow-y-auto rounded-t-3xl bg-white dark:bg-[#101828] border-t border-slate-200 dark:border-slate-800 p-5 pb-8 space-y-5"
            >
              <div>
                <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3" />
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-base font-semibold block">All NexaDay Features</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate block">
                      Signed in as {user.displayName} · {entitlement.planName}
                      {isAdmin ? ' (Admin Free)' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={toggleTheme}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
                      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
                    >
                      {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMoreOpen(false)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500"
                      aria-label="Close features menu"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Mobile Actions */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    openQuickAdd('idea');
                  }}
                  className="min-h-[44px] rounded-xl bg-[#2563EB] text-white text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <Lightbulb className="w-4 h-4" />
                  <span>Capture Idea</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    openQuickAdd('task');
                  }}
                  className="min-h-[44px] rounded-xl bg-[#101828] dark:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Task</span>
                </button>
                {!isAdmin && entitlement.isTrial && (
                  <Link
                    to="/upgrade"
                    onClick={() => setMoreOpen(false)}
                    className="col-span-2 min-h-[42px] rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400 text-xs font-semibold flex items-center justify-center gap-2"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>Upgrade to Plus or Pro ({trialDaysLeft}d trial left)</span>
                  </Link>
                )}
              </div>

              {/* All Workspace Modules */}
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Workspace Modules
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {moreDrawerLinks.map((item) => {
                    const Icon = item.icon;
                    const active = location.pathname.startsWith(item.to);
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => {
                          triggerNavigationProgress();
                          setMoreOpen(false);
                        }}
                        className={`flex items-center gap-2.5 px-3.5 py-3 rounded-xl border text-sm font-medium min-h-[48px] ${
                          active
                            ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/40 text-[#2563EB] dark:text-blue-400'
                            : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <Icon className="w-4 h-4 text-[#2563EB] shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* Website Info, Pricing, Guides & Legal */}
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Website Info & Resources
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {websiteInfoLinks.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMoreOpen(false)}
                      className="px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 truncate"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>

              <PWAInstallButton variant="primary" className="w-full" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <QuickAddModal
        open={quickAddOpen}
        initialKind={quickAddKind}
        onClose={() => setQuickAddOpen(false)}
      />

      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{opacity: 0, y: -12, scale: 0.96}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: -12, scale: 0.96}}
            transition={{duration: 0.2, ease: NEXA_EASE}}
            className="fixed top-16 right-4 z-50 flex items-center gap-3 rounded-xl bg-[#101828] dark:bg-slate-800 text-white px-4 py-3 text-sm font-medium shadow-xl border border-slate-700 max-w-[calc(100vw-2rem)]"
          >
            <span>{toastMessage}</span>
            <button
              type="button"
              onClick={clearToast}
              className="text-slate-400 hover:text-white shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AlarmManager />
      <FocusLockOverlay />
    </div>
  );
};
