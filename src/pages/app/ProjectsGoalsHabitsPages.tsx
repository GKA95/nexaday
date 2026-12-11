import React, {useState} from 'react';
import {CheckCircle2, Flame, FolderKanban, Plus, Repeat, Target, Trash2} from 'lucide-react';
import type {GoalRecord, GoalTimeframe, HabitRecord, ProjectRecord} from '../../../shared/types';
import {apiFetch} from '../../lib/api';
import {
  createHabitOfflineFirst,
  deleteHabitOfflineFirst,
  updateHabitOfflineFirst,
} from '../../lib/productivitySync';
import {useAppStore} from '../../store/useAppStore';

export const ProjectsPage: React.FC = () => {
  const {
    projects,
    tasks,
    entitlement,
    upsertProjectLocal,
    removeProjectLocal,
    refreshWorkspaceData,
    showToast,
  } = useAppStore();
  const [name, setName] = useState('');
  const [objectives, setObjectives] = useState('');
  const [deadline, setDeadline] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{project?: ProjectRecord}>('/api/productivity/projects', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          objectives: objectives.trim(),
          deadline: deadline || null,
        }),
      });
      if (res.project) upsertProjectLocal(res.project);
      setName('');
      setObjectives('');
      setDeadline('');
      void refreshWorkspaceData({silent: true});
      showToast('Project created');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create project.');
    }
  };

  const toggleMilestone = async (projectId: string, milestoneId: string) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const next = project.milestones.map((m) =>
      m.id === milestoneId ? {...m, completed: !m.completed} : m
    );
    upsertProjectLocal({...project, milestones: next, updatedAt: new Date().toISOString()});
    try {
      await apiFetch(`/api/productivity/projects/${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({milestones: next}),
      });
      void refreshWorkspaceData({silent: true});
    } catch {
      upsertProjectLocal(project);
    }
  };

  const deleteProject = async (id: string) => {
    const existing = projects.find((p) => p.id === id);
    removeProjectLocal(id);
    showToast('Project removed');
    try {
      await apiFetch(`/api/productivity/projects/${id}`, {method: 'DELETE'});
      void refreshWorkspaceData({silent: true});
    } catch {
      if (existing) upsertProjectLocal(existing);
      showToast('Unable to remove project');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <FolderKanban className="w-6 h-6 text-[#2563EB]" />
            <span>Projects</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Progress is calculated directly from completed linked tasks and milestones.
          </p>
        </div>
        <span className="text-xs font-medium text-slate-500 tabular-nums">
          {projects.length} / {entitlement?.projectLimit} active slots
        </span>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 grid grid-cols-1 md:grid-cols-12 gap-3"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New project name..."
          className="md:col-span-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
        />
        <input
          type="text"
          value={objectives}
          onChange={(e) => setObjectives(e.target.value)}
          placeholder="Core objective (optional)..."
          className="md:col-span-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
        />
        <input
          type="date"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          className="md:col-span-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
        />
        <button
          type="submit"
          className="md:col-span-2 min-h-[44px] rounded-xl bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center justify-center gap-1"
        >
          <Plus className="w-4 h-4" />
          <span>Create</span>
        </button>
        {error && (
          <div className="md:col-span-12 text-xs text-[#DC2626]">{error}</div>
        )}
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {projects.length === 0 ? (
          <div className="md:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-8 text-center text-sm text-slate-500">
            No projects yet. Create one above or convert an idea from your Idea Vault.
          </div>
        ) : (
          projects.map((p) => {
            const linkedTasks = tasks.filter((t) => t.linkedProjectId === p.id);
            const doneTasks = linkedTasks.filter((t) => t.status === 'completed').length;
            const totalUnits = linkedTasks.length + p.milestones.length;
            const doneUnits =
              doneTasks + p.milestones.filter((m) => m.completed).length;
            const progressPct = totalUnits > 0 ? Math.round((doneUnits / totalUnits) * 100) : 0;

            return (
              <div
                key={p.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold">{p.name}</h2>
                    {p.objectives && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {p.objectives}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteProject(p.id)}
                    className="p-2 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-500 tabular-nums">
                      {doneTasks}/{linkedTasks.length} tasks · {p.milestones.filter((m) => m.completed).length}/{p.milestones.length} milestones
                    </span>
                    <span className="font-bold tabular-nums">{progressPct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] transition-all"
                      style={{width: `${progressPct}%`}}
                    />
                  </div>
                </div>

                {p.milestones.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {p.milestones.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleMilestone(p.id, m.id)}
                        className="w-full flex items-center gap-2 text-xs text-left py-1"
                      >
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 ${
                            m.completed ? 'text-[#16A34A]' : 'text-slate-300 dark:text-slate-600'
                          }`}
                        />
                        <span className={m.completed ? 'line-through text-slate-400' : ''}>
                          {m.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {p.deadline && (
                  <div className="text-xs text-slate-400 tabular-nums">Deadline: {p.deadline}</div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export const GoalsPage: React.FC = () => {
  const {
    goals,
    entitlement,
    upsertGoalLocal,
    removeGoalLocal,
    refreshWorkspaceData,
    showToast,
  } = useAppStore();
  const [title, setTitle] = useState('');
  const [timeframe, setTimeframe] = useState<GoalTimeframe>('quarterly');
  const [numericTarget, setNumericTarget] = useState(100);
  const [unitLabel, setUnitLabel] = useState('%');
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    try {
      const res = await apiFetch<{goal?: GoalRecord}>('/api/productivity/goals', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          timeframe,
          numericTarget,
          unitLabel,
        }),
      });
      if (res.goal) upsertGoalLocal(res.goal);
      setTitle('');
      void refreshWorkspaceData({silent: true});
      showToast('Goal created');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create goal.');
    }
  };

  const updateProgress = async (id: string, current: number, target: number) => {
    const clamped = Math.max(0, current);
    const existing = goals.find((g) => g.id === id);
    const nextStatus = clamped >= target ? 'completed' : 'active';
    if (existing) {
      upsertGoalLocal({
        ...existing,
        numericCurrent: clamped,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
      });
    }
    try {
      await apiFetch(`/api/productivity/goals/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          numericCurrent: clamped,
          status: nextStatus,
        }),
      });
      void refreshWorkspaceData({silent: true});
    } catch {
      if (existing) upsertGoalLocal(existing);
    }
  };

  const deleteGoal = async (id: string) => {
    const existing = goals.find((g) => g.id === id);
    removeGoalLocal(id);
    showToast('Goal deleted');
    try {
      await apiFetch(`/api/productivity/goals/${id}`, {method: 'DELETE'});
      void refreshWorkspaceData({silent: true});
    } catch {
      if (existing) upsertGoalLocal(existing);
      showToast('Unable to delete goal');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Target className="w-6 h-6 text-[#16A34A]" />
            <span>Goals</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Track daily, weekly, monthly, quarterly, and annual measurable targets.
          </p>
        </div>
        <span className="text-xs text-slate-500 tabular-nums">
          {goals.length} / {entitlement?.goalLimit} active slots
        </span>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 grid grid-cols-1 md:grid-cols-12 gap-3"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Goal title..."
          className="md:col-span-5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
        />
        <select
          value={timeframe}
          onChange={(e) => setTimeframe(e.target.value as GoalTimeframe)}
          className="md:col-span-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
        >
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
          <option value="quarterly">Quarterly</option>
          <option value="annual">Annual</option>
        </select>
        <input
          type="number"
          min={1}
          value={numericTarget}
          onChange={(e) => setNumericTarget(Number(e.target.value) || 1)}
          className="md:col-span-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm tabular-nums"
        />
        <input
          type="text"
          value={unitLabel}
          onChange={(e) => setUnitLabel(e.target.value)}
          placeholder="Unit"
          className="md:col-span-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-sm"
        />
        <button
          type="submit"
          className="md:col-span-2 min-h-[44px] rounded-xl bg-[#16A34A] text-white text-sm font-semibold"
        >
          Add Goal
        </button>
        {error && <div className="md:col-span-12 text-xs text-[#DC2626]">{error}</div>}
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {goals.map((g) => {
          const pct = Math.min(
            100,
            g.numericTarget > 0 ? Math.round((g.numericCurrent / g.numericTarget) * 100) : 0
          );
          return (
            <div
              key={g.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
            >
              <div className="flex items-start justify-between">
                <div>
                  <span className="text-xs text-slate-500 capitalize">{g.timeframe}</span>
                  <h3 className="text-base font-bold">{g.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => deleteGoal(g.id)}
                  className="p-2 text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between text-xs tabular-nums">
                <span>
                  {g.numericCurrent} / {g.numericTarget} {g.unitLabel}
                </span>
                <span className="font-bold">{pct}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-[#16A34A]" style={{width: `${pct}%`}} />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    updateProgress(g.id, g.numericCurrent + Math.max(1, Math.round(g.numericTarget / 10)), g.numericTarget)
                  }
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold"
                >
                  + Increment Progress
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export function computeHabitStreak(habit: HabitRecord, todayStr: string): number {
  const set = new Set(habit.completedDates);
  let streak = 0;
  const cursor = new Date(`${todayStr}T00:00:00Z`);
  // Check backwards starting from today (or yesterday if today isn't completed yet)
  for (let i = 0; i < 365; i++) {
    const iso = cursor.toISOString().slice(0, 10);
    const dayOfWeek = cursor.getUTCDay();
    const isScheduled =
      habit.scheduleType === 'daily' || habit.scheduledDays.includes(dayOfWeek);

    if (isScheduled) {
      if (set.has(iso)) {
        streak += 1;
      } else if (i === 0) {
        // Today hasn't been checked off yet—don't break yesterday's streak
      } else {
        break;
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export const HabitsPage: React.FC = () => {
  const {habits, entitlement, showToast} = useAppStore();
  const [title, setTitle] = useState('');
  const [scheduleType, setScheduleType] = useState<'daily' | 'weekdays'>('daily');
  const [error, setError] = useState<string | null>(null);
  const todayStr = new Date().toISOString().slice(0, 10);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    try {
      const {queued} = await createHabitOfflineFirst({
        title: title.trim(),
        scheduleType,
        scheduledDays: scheduleType === 'weekdays' ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6],
      });
      setTitle('');
      showToast(queued ? 'Habit saved offline · queued for background sync' : 'Habit created');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create habit.');
    }
  };

  const toggleDate = async (h: HabitRecord, dateIso: string) => {
    if (dateIso > todayStr) return; // Never count future dates
    const exists = h.completedDates.includes(dateIso);
    const next = exists
      ? h.completedDates.filter((d) => d !== dateIso)
      : [...h.completedDates, dateIso];
    await updateHabitOfflineFirst(h.id, {completedDates: next});
  };

  const deleteHabit = async (id: string) => {
    await deleteHabitOfflineFirst(id);
    showToast('Habit deleted');
  };

  // Last 7 days ending today
  const last7 = Array.from({length: 7}, (_, idx) => {
    const d = new Date(`${todayStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (6 - idx));
    return d.toISOString().slice(0, 10);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Repeat className="w-6 h-6 text-[#2563EB]" />
            <span>Habit Tracker</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Streaks follow your configured schedule and never count future dates as missed.
          </p>
        </div>
        <span className="text-xs text-slate-500 tabular-nums">
          {habits.length} / {entitlement?.habitLimit} active slots
        </span>
      </div>

      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 flex flex-col sm:flex-row gap-3"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New habit (e.g. 30m Deep Reading)..."
          className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
        />
        <select
          value={scheduleType}
          onChange={(e) => setScheduleType(e.target.value as 'daily' | 'weekdays')}
          className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
        >
          <option value="daily">Every Day</option>
          <option value="weekdays">Weekdays (Mon–Fri)</option>
        </select>
        <button
          type="submit"
          className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
        >
          Add Habit
        </button>
      </form>
      {error && <p className="text-xs text-[#DC2626]">{error}</p>}

      <div className="space-y-3">
        {habits.map((h) => {
          const streak = computeHabitStreak(h, todayStr);
          return (
            <div
              key={h.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div>
                <div className="font-bold text-base">{h.title}</div>
                <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1 text-amber-600 font-semibold tabular-nums">
                    <Flame className="w-3.5 h-3.5" />
                    {streak} day streak
                  </span>
                  <span className="capitalize">{h.scheduleType}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {last7.map((dt) => {
                  const done = h.completedDates.includes(dt);
                  return (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => toggleDate(h, dt)}
                      className={`w-10 h-10 rounded-xl text-[11px] font-semibold tabular-nums border transition-colors ${
                        done
                          ? 'bg-[#16A34A] border-[#16A34A] text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-900'
                      }`}
                      title={dt}
                    >
                      {dt.slice(8, 10)}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => deleteHabit(h.id)}
                  className="p-2 text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
