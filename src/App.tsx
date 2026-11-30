import React, {Suspense, lazy, useEffect} from 'react';
import {MotionConfig} from 'motion/react';
import {BrowserRouter, Route, Routes, useNavigate} from 'react-router-dom';
import {AppShell} from './components/AppShell';
import {SeoHead} from './components/SeoHead';
import {initBackgroundSyncBridge} from './lib/backgroundSync';
import {registerServiceWorker} from './lib/pwa';
import {registerWebMonetizationListener} from './lib/webMonetization';
import {registerNexaDayWebMcpTools} from './lib/webmcp';
import {useAppStore} from './store/useAppStore';

// Public Marketing & Legal Pages
const LandingPage = lazy(() =>
  import('./pages/public/LandingPage').then((m) => ({default: m.LandingPage}))
);
const PricingPage = lazy(() =>
  import('./pages/public/PricingPage').then((m) => ({default: m.PricingPage}))
);
const FeaturesPage = lazy(() =>
  import('./pages/public/ContentPages').then((m) => ({default: m.FeaturesPage}))
);
const BlogPage = lazy(() =>
  import('./pages/public/ContentPages').then((m) => ({default: m.BlogPage}))
);
const AboutPage = lazy(() =>
  import('./pages/public/ContentPages').then((m) => ({default: m.AboutPage}))
);
const ContactPage = lazy(() =>
  import('./pages/public/ContentPages').then((m) => ({default: m.ContactPage}))
);
const LegalPage = lazy(() =>
  import('./pages/public/ContentPages').then((m) => ({default: m.LegalPage}))
);
const NotFoundPage = lazy(() =>
  import('./pages/public/ContentPages').then((m) => ({default: m.NotFoundPage}))
);

// Auth, Onboarding & Billing
const AuthPage = lazy(() =>
  import('./pages/auth/AuthPage').then((m) => ({default: m.AuthPage}))
);
const OnboardingPage = lazy(() =>
  import('./pages/auth/OnboardingPage').then((m) => ({default: m.OnboardingPage}))
);
const UpgradePage = lazy(() =>
  import('./pages/billing/UpgradePage').then((m) => ({default: m.UpgradePage}))
);
const BillingPage = lazy(() =>
  import('./pages/billing/BillingPage').then((m) => ({default: m.BillingPage}))
);

// Authenticated Productivity App Pages
const DashboardPage = lazy(() =>
  import('./pages/app/DashboardPage').then((m) => ({default: m.DashboardPage}))
);
const TasksPage = lazy(() =>
  import('./pages/app/TasksPage').then((m) => ({default: m.TasksPage}))
);
const IdeasPage = lazy(() =>
  import('./pages/app/IdeasPage').then((m) => ({default: m.IdeasPage}))
);
const PlannerPage = lazy(() =>
  import('./pages/app/PlannerCalendarPages').then((m) => ({default: m.PlannerPage}))
);
const CalendarPage = lazy(() =>
  import('./pages/app/PlannerCalendarPages').then((m) => ({default: m.CalendarPage}))
);
const ProjectsPage = lazy(() =>
  import('./pages/app/ProjectsGoalsHabitsPages').then((m) => ({default: m.ProjectsPage}))
);
const GoalsPage = lazy(() =>
  import('./pages/app/ProjectsGoalsHabitsPages').then((m) => ({default: m.GoalsPage}))
);
const HabitsPage = lazy(() =>
  import('./pages/app/ProjectsGoalsHabitsPages').then((m) => ({default: m.HabitsPage}))
);
const FocusPage = lazy(() =>
  import('./pages/app/FocusNotesPages').then((m) => ({default: m.FocusPage}))
);
const NotesJournalPage = lazy(() =>
  import('./pages/app/FocusNotesPages').then((m) => ({default: m.NotesJournalPage}))
);
const AnalyticsPage = lazy(() =>
  import('./pages/app/AnalyticsAiPages').then((m) => ({default: m.AnalyticsPage}))
);
const AiAssistantPage = lazy(() =>
  import('./pages/app/AnalyticsAiPages').then((m) => ({default: m.AiAssistantPage}))
);
const TemplatesPage = lazy(() =>
  import('./pages/app/WorkspaceUtilityPages').then((m) => ({default: m.TemplatesPage}))
);
const NotificationsPage = lazy(() =>
  import('./pages/app/WorkspaceUtilityPages').then((m) => ({default: m.NotificationsPage}))
);
const GlobalSearchPage = lazy(() =>
  import('./pages/app/WorkspaceUtilityPages').then((m) => ({default: m.GlobalSearchPage}))
);
const SupportPage = lazy(() =>
  import('./pages/app/WorkspaceUtilityPages').then((m) => ({default: m.SupportPage}))
);
const SettingsPage = lazy(() =>
  import('./pages/app/WorkspaceUtilityPages').then((m) => ({default: m.SettingsPage}))
);

// Private Super Admin Console & Diagnostics
const AdminConsolePage = lazy(() =>
  import('./pages/admin/AdminConsolePage').then((m) => ({default: m.AdminConsolePage}))
);
const DiagnosticsPage = lazy(() =>
  import('./pages/public/DiagnosticsPage').then((m) => ({default: m.DiagnosticsPage}))
);

const RouteFallback = () => (
  <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[#F8FAFC] dark:bg-[#0B1220] px-4">
    <div className="w-8 h-8 rounded-xl border-2 border-[#2563EB] border-t-transparent animate-spin" />
    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
      Opening workspace...
    </span>
  </div>
);

function prefetchCoreWorkspaceRoutes() {
  const preload = () => {
    void import('./pages/app/DashboardPage');
    void import('./pages/app/TasksPage');
    void import('./pages/app/IdeasPage');
    void import('./pages/app/PlannerCalendarPages');
    void import('./pages/app/ProjectsGoalsHabitsPages');
    void import('./pages/app/FocusNotesPages');
  };
  if (typeof window === 'undefined') return;
  const idleFn = (
    window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: {timeout: number}) => void;
    }
  ).requestIdleCallback;
  if (typeof idleFn === 'function') {
    idleFn(preload, {timeout: 1800});
  } else {
    window.setTimeout(preload, 900);
  }
}

function WebMcpRegistrar() {
  const navigate = useNavigate();
  useEffect(() => registerNexaDayWebMcpTools((path) => navigate(path)), [navigate]);
  return null;
}

export default function App() {
  const bootstrapAuth = useAppStore((s) => s.bootstrapAuth);
  const authenticated = useAppStore((s) => s.authenticated);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);

  useEffect(() => {
    registerServiceWorker();
    bootstrapAuth();
    const stopMonetization = registerWebMonetizationListener();
    const stopBackgroundSync = initBackgroundSyncBridge({
      onPendingCountChange: async () => {
        await useAppStore.getState().refreshPendingSyncCount();
      },
      onOnlineReconnect: async (result) => {
        const state = useAppStore.getState();
        if (state.authenticated && state.entitlement?.hasProductivityAccess) {
          await state.refreshWorkspaceData({silent: true});
          if (result.syncedCount > 0) {
            state.showToast(
              `Synced ${result.syncedCount} offline ${result.syncedCount === 1 ? 'change' : 'changes'} to cloud`
            );
          }
        }
      },
      onSyncResult: async (result) => {
        const state = useAppStore.getState();
        if (state.authenticated && state.entitlement?.hasProductivityAccess && result.syncedCount > 0) {
          await state.refreshWorkspaceData({silent: true});
          state.showToast(
            `Background sync completed (${result.syncedCount} ${result.syncedCount === 1 ? 'change' : 'changes'})`
          );
        }
      },
    });
    return () => {
      stopMonetization();
      stopBackgroundSync();
    };
  }, [bootstrapAuth]);

  useEffect(() => {
    if (authenticated) {
      prefetchCoreWorkspaceRoutes();
    }
  }, [authenticated]);

  useEffect(() => {
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      setTheme('system');
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme, setTheme]);

  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <SeoHead />
        <WebMcpRegistrar />
        <Suspense fallback={<RouteFallback />}>
          <Routes>
          {/* Public Marketing & Legal Routes */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/features" element={<FeaturesPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/blog" element={<BlogPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/privacy" element={<LegalPage kind="privacy" />} />
          <Route path="/terms" element={<LegalPage kind="terms" />} />
          <Route path="/cancellation-policy" element={<LegalPage kind="cancellation" />} />

          {/* Auth, Onboarding & Subscription Checkout */}
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/upgrade" element={<UpgradePage />} />
          <Route path="/billing" element={<BillingPage />} />
          <Route path="/support" element={<SupportPage />} />

          {/* Private Authenticated Productivity Workspace */}
          <Route
            path="/app"
            element={
              <AppShell>
                <DashboardPage />
              </AppShell>
            }
          />
          <Route
            path="/app/tasks"
            element={
              <AppShell>
                <TasksPage />
              </AppShell>
            }
          />
          <Route
            path="/app/ideas"
            element={
              <AppShell>
                <IdeasPage />
              </AppShell>
            }
          />
          <Route
            path="/app/planner"
            element={
              <AppShell>
                <PlannerPage />
              </AppShell>
            }
          />
          <Route
            path="/app/calendar"
            element={
              <AppShell>
                <CalendarPage />
              </AppShell>
            }
          />
          <Route
            path="/app/projects"
            element={
              <AppShell>
                <ProjectsPage />
              </AppShell>
            }
          />
          <Route
            path="/app/goals"
            element={
              <AppShell>
                <GoalsPage />
              </AppShell>
            }
          />
          <Route
            path="/app/habits"
            element={
              <AppShell>
                <HabitsPage />
              </AppShell>
            }
          />
          <Route
            path="/app/focus"
            element={
              <AppShell>
                <FocusPage />
              </AppShell>
            }
          />
          <Route
            path="/app/notes"
            element={
              <AppShell>
                <NotesJournalPage />
              </AppShell>
            }
          />
          <Route
            path="/app/analytics"
            element={
              <AppShell>
                <AnalyticsPage />
              </AppShell>
            }
          />
          <Route
            path="/app/ai"
            element={
              <AppShell>
                <AiAssistantPage />
              </AppShell>
            }
          />
          <Route
            path="/app/templates"
            element={
              <AppShell>
                <TemplatesPage />
              </AppShell>
            }
          />
          <Route
            path="/app/notifications"
            element={
              <AppShell>
                <NotificationsPage />
              </AppShell>
            }
          />
          <Route
            path="/app/search"
            element={
              <AppShell>
                <GlobalSearchPage />
              </AppShell>
            }
          />
          <Route
            path="/app/settings"
            element={
              <AppShell>
                <SettingsPage />
              </AppShell>
            }
          />

          {/* Private Admin Console & OAuth Diagnostics (Never linked publicly) */}
          <Route path="/management" element={<AdminConsolePage />} />
          <Route path="/diagnostics" element={<DiagnosticsPage />} />

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
    </MotionConfig>
  );
}
