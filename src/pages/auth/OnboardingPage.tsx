import React, {useState} from 'react';
import {Navigate, useNavigate} from 'react-router-dom';
import {CheckCircle2, Moon, Sun} from 'lucide-react';
import {BrandLogo} from '../../components/BrandLogo';
import {PageTransition} from '../../components/MotionPrimitives';
import {PWAInstallButton} from '../../components/PWAInstallButton';
import {apiFetch} from '../../lib/api';
import {useAppStore} from '../../store/useAppStore';

export const OnboardingPage: React.FC = () => {
  const {authenticated, user, entitlement, theme, isDark, toggleTheme, setTheme, bootstrapAuth} =
    useAppStore();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [occupation, setOccupation] = useState(user?.occupation || '');
  const [objectives, setObjectives] = useState(user?.objectives || '');
  const [workingHoursStart, setWorkingHoursStart] = useState(
    user?.workingHoursStart || '08:00'
  );
  const [workingHoursEnd, setWorkingHoursEnd] = useState(user?.workingHoursEnd || '17:00');
  const [timezone, setTimezone] = useState(
    user?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Accra'
  );
  const [saving, setSaving] = useState(false);

  if (!authenticated || !user) return <Navigate to="/auth" replace />;
  if (entitlement && !entitlement.hasProductivityAccess) {
    return <Navigate to="/upgrade" replace />;
  }

  const completeOnboarding = async (skip = false) => {
    setSaving(true);
    try {
      await apiFetch('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify(
          skip
            ? {onboardingCompleted: true}
            : {
                displayName: displayName.trim() || user.displayName,
                occupation: occupation.trim(),
                objectives: objectives.trim(),
                workingHoursStart,
                workingHoursEnd,
                timezone,
                theme,
                onboardingCompleted: true,
              }
        ),
      });
      await bootstrapAuth();
      navigate('/app');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1220] px-4 py-8 sm:py-10 flex items-center justify-center">
      <PageTransition className="max-w-2xl w-full space-y-6">
        <div className="flex items-center justify-between gap-2">
          <BrandLogo heightClass="h-8" />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] text-slate-600 dark:text-slate-300"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => completeOnboarding(true)}
              className="text-sm font-medium text-slate-500 hover:text-[#101828] dark:hover:text-white min-h-[44px] px-3"
            >
              Skip Setup
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 sm:p-8 space-y-6">
          <div>
            <p className="text-xs font-semibold text-[#16A34A]">
              7-Day Free Trial Activated · 168 Hours Unlocked
            </p>
            <h1 className="mt-1 text-2xl font-bold text-[#101828] dark:text-white">
              Welcome to NexaDay! Let’s personalize your workspace.
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Your workspace starts completely clean—no sample tasks or fabricated numbers.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            {[
              'Daily Planning',
              'Task Management',
              'Idea Vault',
              'Projects',
              'Goals & Habits',
              'Analytics',
              'NexaDay AI',
              'Offline PWA',
            ].map((mod) => (
              <div
                key={mod}
                className="flex items-center gap-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2 text-slate-700 dark:text-slate-200"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <span className="truncate">{mod}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Occupation / Role (Optional)
              </label>
              <input
                type="text"
                value={occupation}
                onChange={(e) => setOccupation(e.target.value)}
                placeholder="e.g. Founder, Engineer, Student"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Primary Productivity Objectives (Optional)
              </label>
              <input
                type="text"
                value={objectives}
                onChange={(e) => setObjectives(e.target.value)}
                placeholder="e.g. Launch my SaaS MVP, finish dissertation, stay consistent with habits"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Working Hours
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="time"
                  value={workingHoursStart}
                  onChange={(e) => setWorkingHoursStart(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="time"
                  value={workingHoursEnd}
                  onChange={(e) => setWorkingHoursEnd(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Timezone & Appearance
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                />
                <select
                  value={theme}
                  onChange={(e) => setTheme(e.target.value as 'light' | 'dark' | 'system')}
                  className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                >
                  <option value="system">System</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
            <PWAInstallButton />
            <button
              type="button"
              disabled={saving}
              onClick={() => completeOnboarding(false)}
              className="min-h-[46px] px-6 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold"
            >
              {saving ? 'Entering Workspace...' : 'Enter Empty Workspace'}
            </button>
          </div>
        </div>
      </PageTransition>
    </div>
  );
};
