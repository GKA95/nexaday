import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Crosshair,
  Flame,
  FolderKanban,
  History,
  Lightbulb,
  Plus,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import type {DailyFocusHistoryItem, DailyFocusRecord} from '../../../shared/types';
import {apiFetch} from '../../lib/api';
import {
  createIdeaOfflineFirst,
  updateHabitOfflineFirst,
  updateTaskOfflineFirst,
} from '../../lib/productivitySync';
import {useAppStore} from '../../store/useAppStore';
import {StaggerGroup, StaggerItem} from '../../components/MotionPrimitives';

interface LocalInsightsPayload {
  mode: 'local_rule_based';
  creditsConsumed: number;
  summary: {
    pendingCount: number;
    overdueCount: number;
    todayEstimatedMinutes: number;
    activeHabitsCount: number;
    unreviewedIdeasCount: number;
  };
  topPriorities: Array<{id: string; title: string; priority: string; dueDate: string | null}>;
  recommendations: string[];
}

export function computeDailyFocusStreak(
  history: DailyFocusHistoryItem[],
  todayStr: string
): number {
  const completedDates = new Set<string>();
  for (const item of history) {
    if (item?.date && item?.text?.trim()) {
      completedDates.add(item.date);
    }
  }
  if (completedDates.size === 0) return 0;

  const baseMs = new Date(`${todayStr}T12:00:00Z`).getTime();
  if (Number.isNaN(baseMs)) return 0;

  const formatOffsetDate = (daysAgo: number) =>
    new Date(baseMs - daysAgo * 86_400_000).toISOString().slice(0, 10);

  let offset = completedDates.has(todayStr) ? 0 : 1;
  if (!completedDates.has(formatOffsetDate(offset))) {
    return 0;
  }

  let streak = 0;
  while (completedDates.has(formatOffsetDate(offset))) {
    streak += 1;
    offset += 1;
  }
  return streak;
}

export const DashboardPage: React.FC = () => {
  const {
    user,
    entitlement,
    tasks,
    ideas,
    projects,
    goals,
    habits,
    calendar,
    focusSessions,
    refreshWorkspaceData,
    setDailyFocus,
    removeDailyFocusHistoryItem,
    showToast,
  } = useAppStore();

  const [quickIdea, setQuickIdea] = useState('');
  const [savingIdea, setSavingIdea] = useState(false);
  const [focusInput, setFocusInput] = useState('');
  const [editingFocus, setEditingFocus] = useState(false);
  const [savingFocus, setSavingFocus] = useState(false);
  const [focusView, setFocusView] = useState<'today' | 'history'>('today');
  const [localInsights, setLocalInsights] = useState<LocalInsightsPayload | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [hiddenWidgets, setHiddenWidgets] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('nexaday_hidden_widgets') || '{}');
    } catch {
      return {};
    }
  });

  useEffect(() => {
    apiFetch<LocalInsightsPayload>('/api/ai/local-insights')
      .then(setLocalInsights)
      .catch(() => {});
  }, [tasks.length, ideas.length]);

  const toggleWidget = (key: string) => {
    const next = {...hiddenWidgets, [key]: !hiddenWidgets[key]};
    setHiddenWidgets(next);
    try {
      localStorage.setItem('nexaday_hidden_widgets', JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const todayStr = new Date().toISOString().slice(0, 10);
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const todayTasks = tasks.filter(
    (t) => (t.dueDate === todayStr || t.isTopPriority) && t.status !== 'archived'
  );
  const completedToday = tasks.filter(
    (t) => t.status === 'completed' && t.completedAt?.startsWith(todayStr)
  ).length;
  const pendingToday = tasks.filter(
    (t) => (t.status === 'pending' || t.status === 'in_progress') && t.dueDate === todayStr
  ).length;
  const overdueTasks = tasks.filter(
    (t) =>
      (t.status === 'pending' || t.status === 'in_progress') &&
      t.dueDate &&
      t.dueDate < todayStr
  );
  const totalTodayDenom = completedToday + pendingToday;
  const completionPct =
    totalTodayDenom > 0 ? Math.round((completedToday / totalTodayDenom) * 100) : 0;

  const top3 = tasks
    .filter((t) => t.isTopPriority && t.status !== 'completed' && t.status !== 'archived')
    .slice(0, 3);

  const todayFocusMins = focusSessions
    .filter((s) => s.mode === 'focus' && s.startedAt.startsWith(todayStr))
    .reduce((sum, s) => sum + s.actualMinutes, 0);

  const pinnedOrRecentIdeas = [...ideas]
    .sort((a, b) => Number(b.isPinned) - Number(a.isPinned))
    .slice(0, 4);

  const todayEvents = calendar.filter((e) => e.startAt.startsWith(todayStr));

  const toggleTaskDone = async (taskId: string, currentStatus: string) => {
    const nextStatus = currentStatus === 'completed' ? 'pending' : 'completed';
    const {queued} = await updateTaskOfflineFirst(taskId, {status: nextStatus});
    showToast(
      queued
        ? nextStatus === 'completed'
          ? 'Task completed offline · queued for sync'
          : 'Task reopened offline · queued for sync'
        : nextStatus === 'completed'
          ? 'Task completed'
          : 'Task reopened'
    );
  };

  const toggleHabitToday = async (habitId: string, completedDates: string[]) => {
    const exists = completedDates.includes(todayStr);
    const next = exists
      ? completedDates.filter((d) => d !== todayStr)
      : [...completedDates, todayStr];
    await updateHabitOfflineFirst(habitId, {completedDates: next});
  };

  const rawDailyFocus = user?.preferences?.dailyFocus as DailyFocusRecord | null | undefined;
  const activeTodayFocus =
    rawDailyFocus && rawDailyFocus.date === todayStr && rawDailyFocus.text?.trim()
      ? rawDailyFocus
      : null;

  const focusHistory = (() => {
    const stored = Array.isArray(user?.preferences?.dailyFocusHistory)
      ? (user.preferences.dailyFocusHistory as DailyFocusHistoryItem[])
      : [];
    const byDate = new Map<string, DailyFocusHistoryItem>();
    for (const item of stored) {
      if (item?.date && item?.text?.trim()) {
        byDate.set(item.date, item);
      }
    }
    if (rawDailyFocus?.completed && rawDailyFocus.text?.trim() && !byDate.has(rawDailyFocus.date)) {
      byDate.set(rawDailyFocus.date, {
        date: rawDailyFocus.date,
        text: rawDailyFocus.text,
        completedAt: rawDailyFocus.updatedAt,
      });
    }
    return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
  })();

  const focusStreak = computeDailyFocusStreak(focusHistory, todayStr);
  const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const formatFocusHistoryDate = (dateStr: string) => {
    if (dateStr === todayStr) return 'Today';
    if (dateStr === yesterdayStr) return 'Yesterday';
    const parsed = new Date(`${dateStr}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return dateStr;
    return parsed.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    });
  };

  const handleSaveFocus = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = focusInput.trim();
    if (!trimmed) return;
    setSavingFocus(true);
    try {
      await setDailyFocus({
        date: todayStr,
        text: trimmed,
        completed:
          activeTodayFocus && activeTodayFocus.text === trimmed
            ? activeTodayFocus.completed
            : false,
        updatedAt: new Date().toISOString(),
      });
      setFocusInput('');
      setEditingFocus(false);
      showToast("Today's focus saved");
    } finally {
      setSavingFocus(false);
    }
  };

  const handleToggleFocusComplete = async () => {
    if (!activeTodayFocus) return;
    const nextCompleted = !activeTodayFocus.completed;
    await setDailyFocus({
      ...activeTodayFocus,
      completed: nextCompleted,
      updatedAt: new Date().toISOString(),
    });
    showToast(nextCompleted ? "Today's focus completed" : "Today's focus reopened");
  };

  const handleClearFocus = async () => {
    await setDailyFocus(null);
    setFocusInput('');
    setEditingFocus(false);
    showToast("Today's focus cleared");
  };

  const handleQuickIdea = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickIdea.trim()) return;
    setSavingIdea(true);
    try {
      const {queued} = await createIdeaOfflineFirst({
        rawText: quickIdea.trim(),
        category: 'Business',
      });
      setQuickIdea('');
      showToast(
        queued
          ? 'Idea saved offline · queued for background sync'
          : 'Idea captured in Idea Vault'
      );
    } finally {
      setSavingIdea(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Greeting Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {new Date().toLocaleDateString(undefined, {
              weekday: 'long',
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#101828] dark:text-white mt-0.5">
            {greeting}, {user?.displayName || 'Builder'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCustomize((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-xs font-medium min-h-[40px] hover:border-slate-300 dark:hover:border-slate-600 transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Customize Widgets</span>
          </button>
          <Link
            to="/app/planner"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium min-h-[40px] transition-colors"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Plan Today</span>
          </Link>
        </div>
      </div>

      {showCustomize && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 flex flex-wrap gap-2">
          {[
            ['stats', 'Daily Metrics'],
            ['todayFocus', "Today's Focus"],
            ['quickIdea', 'Quick Idea Capture'],
            ['top3', 'Top 3 Priorities'],
            ['tasks', "Today's Tasks"],
            ['habits', 'Habits & Goals'],
            ['ideas', 'Recent Ideas'],
            ['insights', 'Rule-Based Recommendations'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleWidget(key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                !hiddenWidgets[key]
                  ? 'bg-blue-50 border-blue-200 text-[#2563EB] dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500'
              }`}
            >
              {hiddenWidgets[key] ? 'Show ' : 'Hide '}
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Real-Record Summary Metrics */}
      {!hiddenWidgets.stats && (
        <StaggerGroup className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4" stagger={0.05}>
          <StaggerItem className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 transition-shadow hover:shadow-md">
            <div className="text-xs text-slate-500 dark:text-slate-400">Today Completion</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{completionPct}%</div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {completedToday} done · {pendingToday} pending
            </div>
          </StaggerItem>

          <StaggerItem className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 transition-shadow hover:shadow-md">
            <div className="text-xs text-slate-500 dark:text-slate-400">Overdue Tasks</div>
            <div
              className={`mt-1 text-2xl font-bold tabular-nums ${
                overdueTasks.length > 0 ? 'text-[#DC2626]' : ''
              }`}
            >
              {overdueTasks.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {overdueTasks.length === 0 ? 'All caught up' : 'Needs rescheduling'}
            </div>
          </StaggerItem>

          <StaggerItem className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 transition-shadow hover:shadow-md">
            <div className="text-xs text-slate-500 dark:text-slate-400">Focus Time Today</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{todayFocusMins} min</div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {projects.filter((p) => p.status === 'active').length} active projects
            </div>
          </StaggerItem>

          <StaggerItem className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 transition-shadow hover:shadow-md">
            <div className="text-xs text-slate-500 dark:text-slate-400">Idea Vault</div>
            <div className="mt-1 text-2xl font-bold tabular-nums">{ideas.length}</div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {entitlement?.aiCreditsBalance ?? 0} AI credits left
            </div>
          </StaggerItem>
        </StaggerGroup>
      )}

      {/* Today's Focus (Single Primary Daily Goal + History) */}
      {!hiddenWidgets.todayFocus && (
        <section
          aria-label="Today's Focus"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 sm:p-5 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
              <h2 className="text-sm font-bold text-[#101828] dark:text-white flex items-center gap-2 whitespace-nowrap">
                <Crosshair className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span>Today’s Focus</span>
              </h2>
              <span className="text-xs text-slate-400 dark:text-slate-500" aria-hidden="true">
                ·
              </span>
              <span
                aria-label={`${focusStreak}-day streak`}
                className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums whitespace-nowrap ${
                  focusStreak > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Flame
                  className={`w-3.5 h-3.5 shrink-0 ${
                    focusStreak > 0
                      ? 'text-amber-500 fill-amber-500/20'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <span>{focusStreak}-day streak</span>
              </span>
              <span className="hidden sm:inline text-xs text-slate-400 dark:text-slate-500" aria-hidden="true">
                ·
              </span>
              <span
                className={`hidden sm:inline text-xs font-medium whitespace-nowrap ${
                  focusView === 'history'
                    ? 'text-slate-500 dark:text-slate-400 tabular-nums'
                    : activeTodayFocus?.completed
                      ? 'text-[#16A34A]'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {focusView === 'history'
                  ? `${focusHistory.length} ${focusHistory.length === 1 ? 'goal' : 'goals'} completed`
                  : activeTodayFocus?.completed
                    ? 'Completed'
                    : 'One primary goal for today'}
              </span>
            </div>

            <div
              role="tablist"
              aria-label="Today's Focus views"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={focusView === 'today'}
                onClick={() => setFocusView('today')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  focusView === 'today'
                    ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#101828] dark:hover:text-white'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={focusView === 'history'}
                onClick={() => setFocusView('history')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                  focusView === 'history'
                    ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-[#101828] dark:hover:text-white'
                }`}
              >
                <History className="w-3.5 h-3.5 shrink-0" />
                <span>History{focusHistory.length > 0 ? ` (${focusHistory.length})` : ''}</span>
              </button>
            </div>
          </div>

          {focusView === 'history' ? (
            focusHistory.length === 0 ? (
              <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No completed focus goals recorded yet. Check off your daily focus to track progress over time.
                </p>
                <button
                  type="button"
                  onClick={() => setFocusView('today')}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#2563EB] hover:bg-blue-50/70 dark:hover:bg-blue-950/30 whitespace-nowrap shrink-0 self-start sm:self-auto transition-colors"
                >
                  Set Today’s Focus
                </button>
              </div>
            ) : (
              <ul
                aria-label="Completed daily focus history"
                className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 max-h-64 overflow-y-auto"
              >
                {focusHistory.map((item) => (
                  <li
                    key={item.date}
                    className="flex items-center justify-between gap-3 py-2.5 min-h-[44px]"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        aria-hidden="true"
                        className="w-5 h-5 rounded-full bg-[#16A34A] text-white flex items-center justify-center shrink-0"
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[#101828] dark:text-white truncate">
                          {item.text}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatFocusHistoryDate(item.date)}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await removeDailyFocusHistoryItem(item.date);
                          showToast('Removed from focus history');
                        }}
                        aria-label={`Remove "${item.text}" from history`}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : !activeTodayFocus || editingFocus ? (
            <form onSubmit={handleSaveFocus} className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={focusInput}
                onChange={(e) => setFocusInput(e.target.value)}
                maxLength={180}
                placeholder="What is the one goal that makes today a win?"
                aria-label="Today's primary goal"
                className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 text-sm text-[#101828] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="submit"
                  disabled={savingFocus || !focusInput.trim()}
                  className="min-h-[42px] px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                >
                  {savingFocus ? 'Saving...' : editingFocus ? 'Save' : 'Set Focus'}
                </button>
                {editingFocus && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFocus(false);
                      setFocusInput('');
                    }}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 whitespace-nowrap shrink-0 transition-colors"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <button
                type="button"
                role="checkbox"
                aria-checked={activeTodayFocus.completed}
                aria-label={
                  activeTodayFocus.completed
                    ? `Mark "${activeTodayFocus.text}" as incomplete`
                    : `Mark "${activeTodayFocus.text}" as completed`
                }
                onClick={handleToggleFocusComplete}
                className="flex items-center gap-3 text-left min-h-[42px] flex-1 min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-xl pr-2"
              >
                <span
                  aria-hidden="true"
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    activeTodayFocus.completed
                      ? 'bg-[#16A34A] border-[#16A34A] text-white scale-100'
                      : 'border-[#2563EB] bg-white dark:bg-slate-900 text-transparent group-hover:bg-blue-50 dark:group-hover:bg-blue-950/40 group-active:scale-95'
                  }`}
                >
                  <Check
                    className={`w-3 h-3 stroke-[3] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                      activeTodayFocus.completed ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
                    }`}
                  />
                </span>
                <span className="relative inline-block max-w-full min-w-0">
                  <span
                    className={`block text-base font-semibold truncate transition-colors duration-200 ${
                      activeTodayFocus.completed
                        ? 'text-slate-400 dark:text-slate-500'
                        : 'text-[#101828] dark:text-white'
                    }`}
                  >
                    {activeTodayFocus.text}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute left-0 right-0 top-1/2 h-[1.5px] -translate-y-1/2 rounded-full bg-slate-400 dark:bg-slate-500 origin-left transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                      activeTodayFocus.completed ? 'scale-x-100' : 'scale-x-0'
                    }`}
                  />
                </span>
              </button>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setFocusInput(activeTodayFocus.text);
                    setEditingFocus(true);
                  }}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 whitespace-nowrap shrink-0 transition-colors"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={handleClearFocus}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-[#DC2626] hover:border-red-200 dark:hover:border-red-900/60 whitespace-nowrap shrink-0 transition-colors"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Quick Spontaneous Idea Capture */}
      {!hiddenWidgets.quickIdea && (
        <form
          onSubmit={handleQuickIdea}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 flex flex-col sm:flex-row gap-3"
        >
          <div className="flex items-center gap-2.5 flex-1">
            <Lightbulb className="w-5 h-5 text-[#7C3AED] shrink-0" />
            <input
              type="text"
              value={quickIdea}
              onChange={(e) => setQuickIdea(e.target.value)}
              placeholder="Got a spontaneous idea? Capture it in 3 seconds before it slips away..."
              className="w-full min-h-[42px] bg-transparent text-sm text-[#101828] dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={savingIdea || !quickIdea.trim()}
            className="min-h-[42px] px-5 rounded-xl bg-[#7C3AED] hover:bg-violet-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
          >
            {savingIdea ? 'Saving...' : 'Save to Idea Vault'}
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Top 3 Priorities + Today's Tasks + Schedule */}
        <div className="lg:col-span-7 space-y-6">
          {!hiddenWidgets.top3 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-bold">Today’s Top 3 Priorities</h2>
                <Link to="/app/tasks" className="text-xs font-medium text-[#2563EB]">
                  Manage Tasks
                </Link>
              </div>
              {top3.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No Top 3 priorities pinned yet. Star up to three critical tasks in your Tasks list.
                </p>
              ) : (
                <div className="space-y-2">
                  {top3.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTaskDone(t.id, t.status)}
                      className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 text-left min-h-[46px]"
                    >
                      <Circle className="w-4 h-4 text-[#2563EB] shrink-0" />
                      <span className="text-sm font-medium flex-1 truncate">{t.title}</span>
                      <span className="text-xs text-slate-400 capitalize">{t.priority}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {!hiddenWidgets.tasks && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-bold">Today’s Tasks & Schedule</h2>
                <Link
                  to="/app/tasks"
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Task</span>
                </Link>
              </div>

              {todayTasks.length === 0 && todayEvents.length === 0 ? (
                <div className="py-6 text-center space-y-2">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    Nothing scheduled for today yet.
                  </p>
                  <Link
                    to="/app/templates"
                    className="inline-block text-xs font-semibold text-[#2563EB] hover:underline"
                  >
                    Browse Starter Productivity Templates
                  </Link>
                </div>
              ) : (
                <div className="space-y-2">
                  {todayEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center justify-between p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 text-sm"
                    >
                      <span className="font-medium truncate">{ev.title}</span>
                      <span className="text-xs text-slate-500 tabular-nums shrink-0">
                        {ev.startAt.slice(11, 16)}
                      </span>
                    </div>
                  ))}
                  {todayTasks.map((task) => {
                    const done = task.status === 'completed';
                    return (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => toggleTaskDone(task.id, task.status)}
                        className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 text-left min-h-[46px]"
                      >
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span
                          className={`text-sm flex-1 truncate ${
                            done ? 'line-through text-slate-400' : 'font-medium'
                          }`}
                        >
                          {task.title}
                        </span>
                        {task.scheduledTime && (
                          <span className="text-xs text-slate-400 tabular-nums">
                            {task.scheduledTime}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Habits, Goals/Projects, Recent Ideas, Local AI Recommendations */}
        <div className="lg:col-span-5 space-y-6">
          {!hiddenWidgets.habits && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Repeat className="w-4 h-4 text-[#16A34A]" />
                  <span>Daily Habits</span>
                </h2>
                <Link to="/app/habits" className="text-xs font-medium text-[#2563EB]">
                  All Habits
                </Link>
              </div>
              {habits.filter((h) => !h.isArchived).length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No active habits yet. Create a habit to build consistent daily streaks.
                </p>
              ) : (
                <div className="space-y-2">
                  {habits
                    .filter((h) => !h.isArchived)
                    .slice(0, 4)
                    .map((h) => {
                      const doneToday = h.completedDates.includes(todayStr);
                      return (
                        <button
                          key={h.id}
                          type="button"
                          onClick={() => toggleHabitToday(h.id, h.completedDates)}
                          className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-100 dark:border-slate-800 text-left min-h-[44px]"
                        >
                          <span className="text-sm font-medium truncate">{h.title}</span>
                          <span
                            className={`text-xs font-semibold ${
                              doneToday ? 'text-[#16A34A]' : 'text-slate-400'
                            }`}
                          >
                            {doneToday ? 'Completed' : 'Mark Done'}
                          </span>
                        </button>
                      );
                    })}
                </div>
              )}

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <Link to="/app/projects" className="inline-flex items-center gap-1.5 hover:text-[#2563EB]">
                  <FolderKanban className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{projects.length} Projects</span>
                </Link>
                <Link to="/app/goals" className="inline-flex items-center gap-1.5 hover:text-[#2563EB]">
                  <Target className="w-3.5 h-3.5" />
                  <span className="tabular-nums">{goals.length} Goals</span>
                </Link>
              </div>
            </div>
          )}

          {!hiddenWidgets.ideas && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-bold">Pinned & Recent Ideas</h2>
                <Link to="/app/ideas" className="text-xs font-medium text-[#2563EB]">
                  Open Idea Vault
                </Link>
              </div>
              {pinnedOrRecentIdeas.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Your Idea Vault is empty. Use the quick capture bar above anytime an idea strikes.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {pinnedOrRecentIdeas.map((idea) => (
                    <Link
                      key={idea.id}
                      to="/app/ideas"
                      className="block p-3 rounded-xl border border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900"
                    >
                      <div className="text-sm font-semibold truncate">{idea.title}</div>
                      <div className="mt-1 text-xs text-slate-500">
                        {idea.category} · {idea.stage}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {!hiddenWidgets.insights && localInsights && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#2563EB]" />
                  <span>Local Smart Recommendations</span>
                </h2>
                <span className="text-[11px] text-slate-400">Rule-based · 0 credits</span>
              </div>
              <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {localInsights.recommendations.map((rec) => (
                  <li key={rec}>• {rec}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
