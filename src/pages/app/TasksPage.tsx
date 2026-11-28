import React, {useMemo, useState} from 'react';
import {
  AlarmClock,
  BellOff,
  BellRing,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {TaskPriority, TaskRecord, TaskStatus} from '../../../shared/types';
import {AlarmPreferencesBar} from '../../components/AlarmManager';
import {TimePicker12h} from '../../components/TimePicker12h';
import {
  useVoiceDictation,
  VoiceHarmonicsPanel,
  VoiceTriggerButton,
} from '../../components/VoiceHarmonicsVisualizer';
import {
  getNotificationPermissionState,
  requestAlarmNotificationPermission,
} from '../../lib/alarmAudio';
import {apiFetch} from '../../lib/api';
import {
  combineDateAndTimeIso,
  formatIsoTime12h,
  formatTime12h,
  toLocalDateKey,
  toLocalTime24h,
} from '../../lib/time';
import {useAppStore} from '../../store/useAppStore';

export const TasksPage: React.FC = () => {
  const {tasks, projects, goals, upsertTaskLocal, removeTaskLocal, showToast} = useAppStore();
  const [view, setView] = useState<'list' | 'kanban' | 'calendar'>('list');
  const [statusFilter, setStatusFilter] = useState<'active' | 'completed' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState(() => toLocalDateKey());
  const [scheduledTime, setScheduledTime] = useState('');
  const [alarmEnabled, setAlarmEnabled] = useState(true);
  const [estimatedMinsInput, setEstimatedMinsInput] = useState('30');
  const [recurrenceRule, setRecurrenceRule] = useState('');
  const [linkedProjectId, setLinkedProjectId] = useState('');
  const [linkedGoalId, setLinkedGoalId] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingTask, setEditingTask] = useState<TaskRecord | null>(null);
  const [editEstInput, setEditEstInput] = useState('0');
  const [editAlarmEnabled, setEditAlarmEnabled] = useState(false);
  const [editAlarmTime, setEditAlarmTime] = useState('09:00');
  const [newSubtask, setNewSubtask] = useState('');

  const taskVoice = useVoiceDictation({
    onTranscript: (txt) => setTitle((prev) => (prev ? `${prev} ${txt}` : txt)),
    onError: (msg) => showToast(msg),
  });

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter === 'active' && (t.status === 'completed' || t.status === 'archived'))
        return false;
      if (statusFilter === 'completed' && t.status !== 'completed') return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [tasks, statusFilter, search]);

  const parseMinutes = (raw: string): number => {
    if (!raw.trim()) return 0;
    const n = parseInt(raw.trim(), 10);
    if (Number.isNaN(n)) return 0;
    return Math.max(0, Math.min(1440, n));
  };

  const ensureNotificationPermIfScheduled = async (hasScheduledAlert: boolean) => {
    if (!hasScheduledAlert) return;
    if (getNotificationPermissionState() === 'default') {
      const res = await requestAlarmNotificationPermission();
      window.dispatchEvent(new Event('nexaday-alarm-prefs-changed'));
      if (res === 'granted') {
        showToast('Local task alerts enabled for this device');
      }
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || creating) return;
    setCreating(true);
    try {
      const est = parseMinutes(estimatedMinsInput);
      const reminderAt =
        alarmEnabled && dueDate && scheduledTime
          ? combineDateAndTimeIso(dueDate, scheduledTime)
          : null;
      await ensureNotificationPermIfScheduled(Boolean(reminderAt));
      const res = await apiFetch<{task: TaskRecord}>('/api/productivity/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          priority,
          dueDate: dueDate || null,
          scheduledTime: scheduledTime || null,
          estimatedMinutes: est,
          recurrenceRule: recurrenceRule || null,
          linkedProjectId: linkedProjectId || null,
          linkedGoalId: linkedGoalId || null,
          reminderAt,
        }),
      });
      if (res.task) upsertTaskLocal(res.task);
      setTitle('');
      setScheduledTime('');
      showToast(
        reminderAt
          ? `Task created · Alert set for ${formatIsoTime12h(reminderAt)}`
          : 'Task created'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create task');
    } finally {
      setCreating(false);
    }
  };

  const updateTask = (id: string, patch: Partial<TaskRecord> & Record<string, unknown>, msg?: string) => {
    const existing = tasks.find((t) => t.id === id);
    if (existing) {
      upsertTaskLocal({
        ...existing,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
    }
    if (msg) showToast(msg);
    apiFetch<{task: TaskRecord}>(`/api/productivity/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
      .then((res) => {
        if (res.task) upsertTaskLocal(res.task);
      })
      .catch(() => {});
  };

  const duplicateTask = async (t: TaskRecord) => {
    try {
      const res = await apiFetch<{task: TaskRecord}>('/api/productivity/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: `${t.title} (Copy)`,
          description: t.description,
          category: t.category,
          priority: t.priority,
          dueDate: t.dueDate,
          scheduledTime: t.scheduledTime,
          estimatedMinutes: t.estimatedMinutes,
          subtasks: t.subtasks,
        }),
      });
      if (res.task) upsertTaskLocal(res.task);
      showToast('Task duplicated');
    } catch {
      showToast('Unable to duplicate task');
    }
  };

  const deleteTask = (id: string) => {
    removeTaskLocal(id);
    if (editingTask?.id === id) setEditingTask(null);
    showToast('Task deleted');
    apiFetch(`/api/productivity/tasks/${id}`, {method: 'DELETE'}).catch(() => {});
  };

  const openEditTask = (task: TaskRecord, forceEnableAlarm = false) => {
    setEditingTask(task);
    setEditEstInput(String(task.estimatedMinutes ?? 0));
    setEditAlarmEnabled(forceEnableAlarm || Boolean(task.reminderAt));
    setEditAlarmTime(
      task.reminderAt
        ? toLocalTime24h(task.reminderAt) || task.scheduledTime || '09:00'
        : task.scheduledTime || '09:00'
    );
  };

  const toggleTaskLocalNotification = async (task: TaskRecord) => {
    if (task.reminderAt) {
      updateTask(task.id, {reminderAt: null}, 'Task local notification turned off');
      return;
    }
    if (task.dueDate && task.scheduledTime) {
      await ensureNotificationPermIfScheduled(true);
      const reminderAt = combineDateAndTimeIso(task.dueDate, task.scheduledTime);
      updateTask(
        task.id,
        {reminderAt},
        `Local alert set for ${formatIsoTime12h(reminderAt)}`
      );
      return;
    }
    openEditTask(task, true);
  };

  const kanbanStatuses: TaskStatus[] = ['pending', 'in_progress', 'postponed', 'completed'];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Tasks</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Schedule exact AM/PM times, set task alarms, customize estimated durations, and manage
            subtasks.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 self-start">
          {(['list', 'kanban', 'calendar'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold capitalize min-h-[38px] ${
                view === v
                  ? 'bg-white dark:bg-[#101828] text-[#101828] dark:text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      <AlarmPreferencesBar compact showUpcomingTaskAlert />

      {/* Quick Create Task Bar */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-4 flex items-center gap-2 min-w-0">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add a new task or speak..."
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
            <VoiceTriggerButton
              listening={taskVoice.listening}
              onClick={taskVoice.toggle}
              label="Mic"
              accent="blue"
              className="min-h-[44px]"
            />
          </div>
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as TaskPriority)}
            className="md:col-span-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
          >
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            className="md:col-span-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
          />
          <select
            value={recurrenceRule}
            onChange={(e) => setRecurrenceRule(e.target.value)}
            className="md:col-span-2 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
          >
            <option value="">No Repeat</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
          <button
            type="submit"
            disabled={creating || !title.trim()}
            className="md:col-span-2 min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition-all"
          >
            <Plus className="w-4 h-4" />
            <span>{creating ? 'Adding...' : 'Add Task'}</span>
          </button>
        </div>

        <VoiceHarmonicsPanel
          status={taskVoice.status}
          bars={taskVoice.bars}
          interimText={taskVoice.interimText}
          onStop={taskVoice.stop}
          accent="blue"
        />

        {/* Second row: Perform time (AM/PM), Alarm toggle, Clearable Est. mins, Project & Goal links */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 pt-0.5">
          <div className="inline-flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
            <span className="font-medium">Perform at:</span>
            <TimePicker12h
              value={scheduledTime}
              onChange={setScheduledTime}
              allowEmpty
              emptyLabel="Set time"
              compact
            />
          </div>

          {scheduledTime && (
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={alarmEnabled}
                onChange={(e) => setAlarmEnabled(e.target.checked)}
                className="accent-[#2563EB]"
              />
              <AlarmClock className="w-3.5 h-3.5" />
              <span>Alarm</span>
            </label>
          )}

          <div className="inline-flex items-center gap-1.5">
            <span className="font-medium">Est. mins:</span>
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                aria-label="Estimated minutes"
                value={estimatedMinsInput}
                onChange={(e) => setEstimatedMinsInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                placeholder="0"
                className="w-14 bg-transparent px-2 py-1.5 text-xs tabular-nums focus:outline-none text-center"
              />
              {estimatedMinsInput !== '' && (
                <button
                  type="button"
                  onClick={() => setEstimatedMinsInput('')}
                  title="Clear estimated time"
                  aria-label="Clear estimated time"
                  className="px-1.5 py-1.5 text-slate-400 hover:text-red-500"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <select
            value={linkedProjectId}
            onChange={(e) => setLinkedProjectId(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
          >
            <option value="">Link to Project (optional)</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            value={linkedGoalId}
            onChange={(e) => setLinkedGoalId(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
          >
            <option value="">Link to Goal (optional)</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </div>
      </form>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter tasks..."
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-sm"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(['active', 'completed', 'all'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setStatusFilter(f)}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium capitalize min-h-[38px] ${
                statusFilter === f
                  ? 'bg-[#101828] dark:bg-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Views */}
      {view === 'list' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No tasks match your current filter. Add a task above to get started.
            </div>
          ) : (
            filtered.map((task) => {
              const done = task.status === 'completed';
              return (
                <div
                  key={task.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateTask(
                          task.id,
                          {status: done ? 'pending' : 'completed'},
                          done ? 'Task reopened' : 'Task completed'
                        )
                      }
                      className="mt-0.5 min-w-[28px] min-h-[28px] flex items-center justify-center"
                      aria-label={done ? 'Reopen task' : 'Complete task'}
                    >
                      {done ? (
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                      ) : (
                        <Circle className="w-5 h-5 text-slate-400" />
                      )}
                    </button>
                    <div
                      onClick={() => openEditTask(task)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div
                        className={`text-sm font-semibold truncate ${
                          done ? 'line-through text-slate-400' : ''
                        }`}
                      >
                        {task.title}
                      </div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                        <span className="capitalize">{task.priority}</span>
                        <span>·</span>
                        <span>{task.category}</span>
                        {task.dueDate && (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">Due {task.dueDate}</span>
                          </>
                        )}
                        {task.scheduledTime && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-[#2563EB] dark:text-blue-400 font-medium tabular-nums">
                              <Clock className="w-3 h-3" />
                              {formatTime12h(task.scheduledTime)}
                            </span>
                          </>
                        )}
                        {task.reminderAt && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium tabular-nums">
                              <AlarmClock className="w-3 h-3" />
                              Alarm {formatIsoTime12h(task.reminderAt)}
                            </span>
                          </>
                        )}
                        {task.estimatedMinutes > 0 && (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">{task.estimatedMinutes}m</span>
                          </>
                        )}
                        {task.recurrenceRule && (
                          <>
                            <span>·</span>
                            <span className="capitalize">Repeats {task.recurrenceRule}</span>
                          </>
                        )}
                        {task.subtasks.length > 0 && (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">
                              {task.subtasks.filter((s) => s.completed).length}/{task.subtasks.length}{' '}
                              subtasks
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleTaskLocalNotification(task)}
                      className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors ${
                        task.reminderAt
                          ? 'text-[#2563EB] dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40'
                          : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      title={
                        task.reminderAt
                          ? `Local alert active (${formatIsoTime12h(task.reminderAt)}) — tap to mute`
                          : 'Schedule local task notification'
                      }
                      aria-label={
                        task.reminderAt ? 'Mute task notification' : 'Enable task notification'
                      }
                    >
                      {task.reminderAt ? (
                        <BellRing className="w-4 h-4" />
                      ) : (
                        <BellOff className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateTask(task.id, {isTopPriority: !task.isTopPriority})
                      }
                      className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors ${
                        task.isTopPriority
                          ? 'text-amber-500 bg-amber-50 dark:bg-amber-950/30'
                          : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      title="Pin to Top 3 Priorities"
                    >
                      <Star className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateTask(task)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="Duplicate task"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTask(task.id)}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      title="Delete task"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {view === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {kanbanStatuses.map((st) => {
            const col = filtered.filter((t) => t.status === st);
            return (
              <div
                key={st}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-3"
              >
                <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500">
                  <span>{st.replace('_', ' ')}</span>
                  <span className="tabular-nums">{col.length}</span>
                </div>
                <div className="space-y-2.5">
                  {col.map((t) => (
                    <div
                      key={t.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1220] space-y-2"
                    >
                      <div
                        onClick={() => openEditTask(t)}
                        className="text-sm font-semibold cursor-pointer hover:text-[#2563EB]"
                      >
                        {t.title}
                      </div>
                      {(t.scheduledTime || t.estimatedMinutes > 0) && (
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {t.scheduledTime ? formatTime12h(t.scheduledTime) : ''}
                          {t.scheduledTime && t.estimatedMinutes > 0 ? ' · ' : ''}
                          {t.estimatedMinutes > 0 ? `${t.estimatedMinutes}m` : ''}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span className="capitalize">{t.priority}</span>
                        <select
                          value={t.status}
                          onChange={(e) =>
                            updateTask(t.id, {status: e.target.value as TaskStatus})
                          }
                          className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] px-1.5 py-0.5 text-xs"
                        >
                          {kanbanStatuses.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt.replace('_', ' ')}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {view === 'calendar' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
          <h2 className="text-base font-bold">Tasks Grouped by Due Date</h2>
          {Object.entries(
            filtered.reduce<Record<string, TaskRecord[]>>((acc, t) => {
              const k = t.dueDate || 'Unscheduled';
              acc[k] = acc[k] || [];
              acc[k].push(t);
              return acc;
            }, {})
          )
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([dateKey, items]) => (
              <div key={dateKey} className="space-y-2">
                <div className="text-xs font-bold text-[#2563EB] tabular-nums">{dateKey}</div>
                <div className="space-y-1.5">
                  {items.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => openEditTask(t)}
                      className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm cursor-pointer hover:border-[#2563EB]"
                    >
                      <span>{t.title}</span>
                      <span className="text-xs text-slate-400 tabular-nums capitalize">
                        {t.scheduledTime ? `${formatTime12h(t.scheduledTime)} · ` : ''}
                        {t.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Task Detail, Time, Alarm & Subtasks Modal */}
      {editingTask && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingTask(null);
          }}
        >
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Task Details, Schedule & Alarm</h3>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              type="text"
              value={editingTask.title}
              onChange={(e) => setEditingTask({...editingTask, title: e.target.value})}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm font-semibold"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Due Date</label>
                <input
                  type="date"
                  value={editingTask.dueDate || ''}
                  onChange={(e) =>
                    setEditingTask({...editingTask, dueDate: e.target.value || null})
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Priority</label>
                <select
                  value={editingTask.priority}
                  onChange={(e) =>
                    setEditingTask({...editingTask, priority: e.target.value as TaskPriority})
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                >
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Perform Time (AM/PM)
                </label>
                <TimePicker12h
                  value={editingTask.scheduledTime || ''}
                  onChange={(v) => setEditingTask({...editingTask, scheduledTime: v || null})}
                  allowEmpty
                  emptyLabel="Set perform time"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Estimated Minutes (clearable)
                </label>
                <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden min-h-[42px]">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={editEstInput}
                    onChange={(e) =>
                      setEditEstInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))
                    }
                    placeholder="0"
                    className="flex-1 bg-transparent px-3 text-sm tabular-nums focus:outline-none"
                  />
                  {editEstInput !== '' && (
                    <button
                      type="button"
                      onClick={() => setEditEstInput('')}
                      className="px-3 text-xs text-slate-400 hover:text-red-500 font-medium"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Alarm Configuration */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-2.5">
              <label className="flex items-center justify-between gap-2 text-xs font-semibold cursor-pointer">
                <span className="inline-flex items-center gap-1.5">
                  <AlarmClock className="w-4 h-4 text-[#2563EB]" />
                  <span>Ring Alarm Reminder</span>
                </span>
                <input
                  type="checkbox"
                  checked={editAlarmEnabled}
                  onChange={(e) => setEditAlarmEnabled(e.target.checked)}
                  className="accent-[#2563EB] w-4 h-4"
                />
              </label>
              {editAlarmEnabled && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>Alarm time:</span>
                  <TimePicker12h value={editAlarmTime} onChange={setEditAlarmTime} compact />
                </div>
              )}
            </div>

            <textarea
              rows={3}
              value={editingTask.description}
              onChange={(e) => setEditingTask({...editingTask, description: e.target.value})}
              placeholder="Task notes / description..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
            />

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-500">Subtasks</div>
              {editingTask.subtasks.map((st, idx) => (
                <div key={st.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={st.completed}
                    onChange={() => {
                      const next = [...editingTask.subtasks];
                      next[idx] = {...st, completed: !st.completed};
                      setEditingTask({...editingTask, subtasks: next});
                    }}
                  />
                  <span className={st.completed ? 'line-through text-slate-400' : ''}>
                    {st.title}
                  </span>
                </div>
              ))}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newSubtask}
                  onChange={(e) => setNewSubtask(e.target.value)}
                  placeholder="Add subtask..."
                  className="flex-1 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newSubtask.trim()) return;
                    setEditingTask({
                      ...editingTask,
                      subtasks: [
                        ...editingTask.subtasks,
                        {id: `sub_${Date.now()}`, title: newSubtask.trim(), completed: false},
                      ],
                    });
                    setNewSubtask('');
                  }}
                  className="px-3 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => deleteTask(editingTask.id)}
                className="min-h-[44px] px-4 rounded-xl border border-red-200 dark:border-red-900 text-[#DC2626] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Task</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const est = parseMinutes(editEstInput);
                  const alarmDate = editingTask.dueDate || toLocalDateKey();
                  const reminderAt = editAlarmEnabled
                    ? combineDateAndTimeIso(alarmDate, editAlarmTime)
                    : null;
                  await ensureNotificationPermIfScheduled(Boolean(reminderAt));
                  updateTask(
                    editingTask.id,
                    {
                      title: editingTask.title,
                      description: editingTask.description,
                      priority: editingTask.priority,
                      dueDate: editingTask.dueDate,
                      scheduledTime: editingTask.scheduledTime,
                      estimatedMinutes: est,
                      reminderAt,
                      subtasks: editingTask.subtasks,
                    },
                    reminderAt
                      ? `Task saved · Alert at ${formatIsoTime12h(reminderAt)}`
                      : 'Task updated'
                  );
                  setEditingTask(null);
                }}
                className="flex-1 sm:flex-none min-h-[44px] px-6 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold active:scale-[0.98] transition-all"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
