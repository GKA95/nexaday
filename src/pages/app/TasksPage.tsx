import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  Circle,
  Copy,
  Plus,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import type {TaskPriority, TaskRecord, TaskStatus} from '../../../shared/types';
import {apiFetch} from '../../lib/api';
import {useAppStore} from '../../store/useAppStore';

export const TasksPage: React.FC = () => {
  const {tasks, projects, goals, refreshWorkspaceData, showToast} = useAppStore();
  const [view, setView] = useState<'list' | 'kanban' | 'calendar'>('list');
  const [statusFilter, setStatusFilter] = useState<'active' | 'completed' | 'all'>('active');
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [estimatedMinutes, setEstimatedMinutes] = useState(30);
  const [recurrenceRule, setRecurrenceRule] = useState('');
  const [linkedProjectId, setLinkedProjectId] = useState('');
  const [linkedGoalId, setLinkedGoalId] = useState('');
  const [editingTask, setEditingTask] = useState<TaskRecord | null>(null);
  const [newSubtask, setNewSubtask] = useState('');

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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await apiFetch('/api/productivity/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: title.trim(),
        priority,
        dueDate: dueDate || null,
        estimatedMinutes,
        recurrenceRule: recurrenceRule || null,
        linkedProjectId: linkedProjectId || null,
        linkedGoalId: linkedGoalId || null,
      }),
    });
    setTitle('');
    await refreshWorkspaceData();
    showToast('Task created');
  };

  const updateTask = async (id: string, patch: Record<string, unknown>, msg?: string) => {
    await apiFetch(`/api/productivity/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await refreshWorkspaceData();
    if (msg) showToast(msg);
  };

  const duplicateTask = async (t: TaskRecord) => {
    await apiFetch('/api/productivity/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: `${t.title} (Copy)`,
        description: t.description,
        category: t.category,
        priority: t.priority,
        dueDate: t.dueDate,
        estimatedMinutes: t.estimatedMinutes,
        subtasks: t.subtasks,
      }),
    });
    await refreshWorkspaceData();
    showToast('Task duplicated');
  };

  const deleteTask = async (id: string) => {
    await apiFetch(`/api/productivity/tasks/${id}`, {method: 'DELETE'});
    if (editingTask?.id === id) setEditingTask(null);
    await refreshWorkspaceData();
    showToast('Task deleted');
  };

  const kanbanStatuses: TaskStatus[] = ['pending', 'in_progress', 'postponed', 'completed'];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Tasks</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Manage priorities, subtasks, recurrence, and project links across list, Kanban, or
            date views.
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

      {/* Quick Create Task Bar */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 grid grid-cols-1 md:grid-cols-12 gap-3"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a new task..."
          className="md:col-span-4 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
        />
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
          className="md:col-span-2 min-h-[44px] rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>Add Task</span>
        </button>

        <div className="md:col-span-12 flex flex-wrap gap-3 text-xs text-slate-500">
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
          <label className="inline-flex items-center gap-1.5">
            <span>Est. mins:</span>
            <input
              type="number"
              min={5}
              max={480}
              value={estimatedMinutes}
              onChange={(e) => setEstimatedMinutes(Number(e.target.value) || 30)}
              className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 tabular-nums"
            />
          </label>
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
                      onClick={() => setEditingTask(task)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div
                        className={`text-sm font-semibold truncate ${
                          done ? 'line-through text-slate-400' : ''
                        }`}
                      >
                        {task.title}
                      </div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap gap-2">
                        <span className="capitalize">{task.priority}</span>
                        <span>·</span>
                        <span>{task.category}</span>
                        {task.dueDate && (
                          <>
                            <span>·</span>
                            <span className="tabular-nums">Due {task.dueDate}</span>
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
                      onClick={() =>
                        updateTask(task.id, {isTopPriority: !task.isTopPriority})
                      }
                      className={`min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg ${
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
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                      title="Duplicate task"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteTask(task.id)}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-[#DC2626]"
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
                      <div className="text-sm font-semibold">{t.title}</div>
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span className="capitalize">{t.priority}</span>
                        <select
                          value={t.status}
                          onChange={(e) =>
                            updateTask(t.id, {status: e.target.value})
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
                      className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between text-sm"
                    >
                      <span>{t.title}</span>
                      <span className="text-xs text-slate-400 capitalize">{t.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Task Detail & Subtasks Modal */}
      {editingTask && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Task Details & Subtasks</h3>
              <button
                type="button"
                onClick={() => setEditingTask(null)}
                className="text-sm font-medium text-slate-500"
              >
                Close
              </button>
            </div>
            <input
              type="text"
              value={editingTask.title}
              onChange={(e) => setEditingTask({...editingTask, title: e.target.value})}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm font-semibold"
            />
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

            <button
              type="button"
              onClick={async () => {
                await updateTask(
                  editingTask.id,
                  {
                    title: editingTask.title,
                    description: editingTask.description,
                    subtasks: editingTask.subtasks,
                  },
                  'Task updated'
                );
                setEditingTask(null);
              }}
              className="w-full min-h-[44px] rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              Save Changes
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
