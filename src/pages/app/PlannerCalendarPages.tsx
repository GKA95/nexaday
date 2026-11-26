import React, {useMemo, useState} from 'react';
import {AlertTriangle, Calendar as CalIcon, Clock, Download, Plus, Trash2} from 'lucide-react';
import {apiFetch} from '../../lib/api';
import {useAppStore} from '../../store/useAppStore';

export const PlannerPage: React.FC = () => {
  const {tasks, calendar, user, refreshWorkspaceData, showToast} = useAppStore();
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().slice(0, 10));

  const dayTasks = useMemo(
    () =>
      tasks.filter(
        (t) => t.dueDate === selectedDate && t.status !== 'archived' && t.status !== 'cancelled'
      ),
    [tasks, selectedDate]
  );

  const unscheduledInbox = useMemo(
    () =>
      tasks.filter(
        (t) =>
          (t.status === 'pending' || t.status === 'in_progress') &&
          (!t.dueDate || !t.scheduledTime)
      ),
    [tasks]
  );

  const totalEstimatedMins = dayTasks
    .filter((t) => t.status !== 'completed')
    .reduce((sum, t) => sum + (t.estimatedMinutes || 30), 0);

  // Detect time conflicts locally
  const conflicts = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const t of dayTasks) {
      if (t.scheduledTime && t.status !== 'completed') {
        const list = map.get(t.scheduledTime) || [];
        list.push(t.title);
        map.set(t.scheduledTime, list);
      }
    }
    return Array.from(map.entries()).filter(([, list]) => list.length > 1);
  }, [dayTasks]);

  const scheduleTask = async (taskId: string, time: string) => {
    await apiFetch(`/api/productivity/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({dueDate: selectedDate, scheduledTime: time}),
    });
    await refreshWorkspaceData();
    showToast(`Scheduled for ${time}`);
  };

  const moveUnfinishedToTomorrow = async () => {
    const tomorrow = new Date(new Date(selectedDate).getTime() + 86400_000)
      .toISOString()
      .slice(0, 10);
    const unfinished = dayTasks.filter((t) => t.status !== 'completed');
    for (const t of unfinished) {
      await apiFetch(`/api/productivity/tasks/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({dueDate: tomorrow}),
      });
    }
    await refreshWorkspaceData();
    showToast(`Moved ${unfinished.length} unfinished task(s) to ${tomorrow}`);
  };

  const hours = Array.from({length: 15}, (_, i) => `${String(i + 6).padStart(2, '0')}:00`);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Smart Daily Planner</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Working hours: {user?.workingHoursStart || '08:00'} – {user?.workingHoursEnd || '17:00'} ·
            Est. workload today: <span className="tabular-nums font-semibold">{totalEstimatedMins} min</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] px-3 text-sm"
          />
          <button
            type="button"
            onClick={moveUnfinishedToTomorrow}
            className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-xs font-semibold"
          >
            Roll Unfinished → Tomorrow
          </button>
        </div>
      </div>

      {(conflicts.length > 0 || totalEstimatedMins > 450) && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {totalEstimatedMins > 450 && (
              <p>
                Workload notice: Your planned tasks total {Math.round(totalEstimatedMins / 60)} hours
                today. Consider deferring lower-priority tasks.
              </p>
            )}
            {conflicts.map(([time, names]) => (
              <p key={time}>
                Schedule conflict at {time}: {names.join(' & ')}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Daily Hourly Timeline */}
        <div className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] divide-y divide-slate-100 dark:divide-slate-800">
          {hours.map((hr) => {
            const hrPrefix = hr.slice(0, 2);
            const slotTasks = dayTasks.filter((t) => t.scheduledTime?.startsWith(hrPrefix));
            const slotEvents = calendar.filter(
              (ev) => ev.startAt.startsWith(selectedDate) && ev.startAt.slice(11, 13) === hrPrefix
            );
            return (
              <div key={hr} className="p-3.5 flex gap-4 min-h-[60px]">
                <div className="w-14 shrink-0 text-xs font-mono text-slate-400 pt-1 tabular-nums">
                  {hr}
                </div>
                <div className="flex-1 space-y-2">
                  {slotEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-3 py-2 rounded-xl bg-violet-50 dark:bg-violet-950/30 text-xs font-semibold text-[#7C3AED] dark:text-violet-300"
                    >
                      {ev.title}
                    </div>
                  ))}
                  {slotTasks.map((t) => (
                    <div
                      key={t.id}
                      className="px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/30 flex items-center justify-between text-xs"
                    >
                      <span
                        className={`font-semibold ${
                          t.status === 'completed' ? 'line-through text-slate-400' : ''
                        }`}
                      >
                        {t.title}
                      </span>
                      <span className="text-slate-500 tabular-nums">{t.estimatedMinutes}m</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Unscheduled Task Inbox */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4 h-fit">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#2563EB]" />
            <span>Unscheduled Task Inbox</span>
          </h2>
          {unscheduledInbox.length === 0 ? (
            <p className="text-xs text-slate-500">All active tasks are scheduled.</p>
          ) : (
            <div className="space-y-2.5">
              {unscheduledInbox.slice(0, 12).map((t) => (
                <div
                  key={t.id}
                  className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 space-y-2"
                >
                  <div className="text-xs font-semibold">{t.title}</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {t.estimatedMinutes}m · {t.priority}
                    </span>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) scheduleTask(t.id, e.target.value);
                      }}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-[11px]"
                    >
                      <option value="">Assign time...</option>
                      {hours.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const CalendarPage: React.FC = () => {
  const {calendar, tasks, projects, refreshWorkspaceData, showToast} = useAppStore();
  const [view, setView] = useState<'month' | 'agenda'>('month');
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [title, setTitle] = useState('');
  const [dateStr, setDateStr] = useState(new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await apiFetch('/api/productivity/calendar', {
      method: 'POST',
      body: JSON.stringify({
        title: title.trim(),
        startAt: new Date(`${dateStr}T${startTime}:00`).toISOString(),
        endAt: new Date(`${dateStr}T${endTime}:00`).toISOString(),
      }),
    });
    setTitle('');
    await refreshWorkspaceData();
    showToast('Event added to calendar');
  };

  const deleteEvent = async (id: string) => {
    await apiFetch(`/api/productivity/calendar/${id}`, {method: 'DELETE'});
    await refreshWorkspaceData();
    showToast('Event removed');
  };

  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalIcon className="w-6 h-6 text-[#2563EB]" />
            <span>Calendar & Scheduling</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Tasks, personal events, and project deadlines synchronized in one calendar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800">
            {(['month', 'agenda'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
                  view === v ? 'bg-white dark:bg-[#101828]' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {v}
              </button>
            ))}
          </div>
          <a
            href="/api/productivity/calendar/export.ics"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-xs font-semibold min-h-[38px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .ICS</span>
          </a>
        </div>
      </div>

      {/* Add Event Form */}
      <form
        onSubmit={handleAddEvent}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 grid grid-cols-1 sm:grid-cols-12 gap-3"
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New event title..."
          className="sm:col-span-5 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
        />
        <input
          type="date"
          value={dateStr}
          onChange={(e) => setDateStr(e.target.value)}
          className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-sm"
        />
        <input
          type="time"
          value={startTime}
          onChange={(e) => setStartTime(e.target.value)}
          className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-sm"
        />
        <input
          type="time"
          value={endTime}
          onChange={(e) => setEndTime(e.target.value)}
          className="sm:col-span-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs"
        />
        <button
          type="submit"
          className="sm:col-span-2 min-h-[42px] rounded-xl bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
        >
          <Plus className="w-4 h-4" />
          <span>Add Event</span>
        </button>
      </form>

      {view === 'month' ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setMonthCursor(new Date(year, month - 1, 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Prev
            </button>
            <h2 className="font-bold text-base">
              {monthCursor.toLocaleDateString(undefined, {month: 'long', year: 'numeric'})}
            </h2>
            <button
              type="button"
              onClick={() => setMonthCursor(new Date(year, month + 1, 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Next
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({length: firstWeekday}).map((_, idx) => (
              <div key={`empty-${idx}`} className="min-h-[76px]" />
            ))}
            {Array.from({length: daysInMonth}, (_, idx) => {
              const dayNum = idx + 1;
              const isoDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(
                dayNum
              ).padStart(2, '0')}`;
              const dayEvs = calendar.filter((e) => e.startAt.startsWith(isoDate));
              const dayTasks = tasks.filter(
                (t) => t.dueDate === isoDate && t.status !== 'archived'
              );
              const dayProjects = projects.filter((p) => p.deadline === isoDate);
              return (
                <div
                  key={isoDate}
                  onClick={() => setDateStr(isoDate)}
                  className={`min-h-[76px] p-1.5 rounded-xl border text-left cursor-pointer transition-colors ${
                    dateStr === isoDate
                      ? 'border-[#2563EB] bg-blue-50/40 dark:bg-blue-950/20'
                      : 'border-slate-100 dark:border-slate-800'
                  }`}
                >
                  <div className="text-xs font-semibold tabular-nums">{dayNum}</div>
                  <div className="mt-1 space-y-0.5">
                    {dayEvs.slice(0, 2).map((e) => (
                      <div
                        key={e.id}
                        className="text-[10px] truncate rounded px-1 bg-violet-100 dark:bg-violet-950/50 text-[#7C3AED] dark:text-violet-300"
                      >
                        {e.title}
                      </div>
                    ))}
                    {dayTasks.slice(0, 2).map((t) => (
                      <div
                        key={t.id}
                        className="text-[10px] truncate rounded px-1 bg-blue-100 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300"
                      >
                        {t.title}
                      </div>
                    ))}
                    {dayProjects.slice(0, 1).map((p) => (
                      <div
                        key={p.id}
                        className="text-[10px] truncate rounded px-1 bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300"
                      >
                        Due: {p.name}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] divide-y divide-slate-100 dark:divide-slate-800">
          {calendar.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No scheduled events yet.
            </div>
          ) : (
            calendar.map((ev) => (
              <div key={ev.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">{ev.title}</div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {ev.startAt.slice(0, 16).replace('T', ' ')} → {ev.endAt.slice(11, 16)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => deleteEvent(ev.id)}
                  className="p-2 text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
