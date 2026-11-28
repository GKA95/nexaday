import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Calendar as CalIcon,
  Clock,
  Download,
  Edit3,
  MapPin,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {CalendarEventRecord} from '../../../shared/types';
import {TimePicker12h} from '../../components/TimePicker12h';
import {apiFetch} from '../../lib/api';
import {
  combineDateAndTimeIso,
  formatIsoDateLocal,
  formatIsoTime12h,
  formatTime12h,
  toLocalDateKey,
  toLocalTime24h,
} from '../../lib/time';
import {useAppStore} from '../../store/useAppStore';

export const PlannerPage: React.FC = () => {
  const {tasks, calendar, user, upsertTaskLocal, showToast} = useAppStore();
  const [selectedDate, setSelectedDate] = useState(() => toLocalDateKey());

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
    .reduce((sum, t) => sum + (t.estimatedMinutes ?? 30), 0);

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

  const scheduleTask = (taskId: string, time: string) => {
    const existing = tasks.find((t) => t.id === taskId);
    if (existing) {
      upsertTaskLocal({
        ...existing,
        dueDate: selectedDate,
        scheduledTime: time,
        updatedAt: new Date().toISOString(),
      });
    }
    showToast(`Scheduled for ${formatTime12h(time)}`);
    apiFetch<{task: typeof existing}>(`/api/productivity/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify({dueDate: selectedDate, scheduledTime: time}),
    })
      .then((res) => {
        if (res.task) upsertTaskLocal(res.task);
      })
      .catch(() => {});
  };

  const moveUnfinishedToTomorrow = () => {
    const base = new Date(`${selectedDate}T12:00:00`);
    base.setDate(base.getDate() + 1);
    const tomorrow = toLocalDateKey(base);
    const unfinished = dayTasks.filter((t) => t.status !== 'completed');
    if (unfinished.length === 0) {
      showToast('No unfinished tasks to move');
      return;
    }
    for (const t of unfinished) {
      upsertTaskLocal({...t, dueDate: tomorrow, updatedAt: new Date().toISOString()});
      apiFetch(`/api/productivity/tasks/${t.id}`, {
        method: 'PATCH',
        body: JSON.stringify({dueDate: tomorrow}),
      }).catch(() => {});
    }
    showToast(`Moved ${unfinished.length} unfinished task(s) to ${tomorrow}`);
  };

  const hours = Array.from({length: 15}, (_, i) => `${String(i + 6).padStart(2, '0')}:00`);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Smart Daily Planner</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Working hours: {formatTime12h(user?.workingHoursStart || '08:00')} –{' '}
            {formatTime12h(user?.workingHoursEnd || '17:00')} · Est. workload today:{' '}
            <span className="tabular-nums font-semibold">{totalEstimatedMins} min</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
                Schedule conflict at {formatTime12h(time)}: {names.join(' & ')}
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
              (ev) =>
                formatIsoDateLocal(ev.startAt) === selectedDate &&
                toLocalTime24h(ev.startAt).slice(0, 2) === hrPrefix
            );
            return (
              <div key={hr} className="p-3.5 flex gap-3 sm:gap-4 min-h-[60px]">
                <div className="w-20 shrink-0 text-xs font-semibold text-slate-400 pt-1 tabular-nums">
                  {formatTime12h(hr)}
                </div>
                <div className="flex-1 space-y-2 min-w-0">
                  {slotEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-3 py-2 rounded-xl bg-violet-50 dark:bg-violet-950/30 text-xs font-semibold text-[#7C3AED] dark:text-violet-300 flex flex-wrap items-center justify-between gap-2"
                    >
                      <span className="truncate">{ev.title}</span>
                      <span className="text-[11px] font-medium opacity-80 tabular-nums">
                        {formatIsoTime12h(ev.startAt)}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </span>
                    </div>
                  ))}
                  {slotTasks.map((t) => (
                    <div
                      key={t.id}
                      className="px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/30 flex items-center justify-between gap-2 text-xs"
                    >
                      <span
                        className={`font-semibold truncate ${
                          t.status === 'completed' ? 'line-through text-slate-400' : ''
                        }`}
                      >
                        {t.title}
                      </span>
                      <span className="text-slate-500 tabular-nums shrink-0">
                        {t.scheduledTime ? `${formatTime12h(t.scheduledTime)} · ` : ''}
                        {t.estimatedMinutes}m
                      </span>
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
                          {formatTime12h(h)}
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

interface EditingEventState {
  id: string;
  title: string;
  description: string;
  location: string;
  dateStr: string;
  startTime: string;
  endTime: string;
}

export const CalendarPage: React.FC = () => {
  const {calendar, tasks, projects, upsertEventLocal, removeEventLocal, showToast} = useAppStore();
  const [view, setView] = useState<'month' | 'agenda'>('month');
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [dateStr, setDateStr] = useState(() => toLocalDateKey());
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [submitting, setSubmitting] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EditingEventState | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const computeEndIso = (dStr: string, sTime: string, eTime: string): string => {
    const startMs = new Date(combineDateAndTimeIso(dStr, sTime)).getTime();
    let endMs = new Date(combineDateAndTimeIso(dStr, eTime)).getTime();
    if (Number.isNaN(endMs) || endMs <= startMs) {
      endMs = startMs + 60 * 60000;
    }
    return new Date(endMs).toISOString();
  };

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const startIso = combineDateAndTimeIso(dateStr, startTime);
      const endIso = computeEndIso(dateStr, startTime, endTime);
      const res = await apiFetch<{event: CalendarEventRecord}>('/api/productivity/calendar', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          location: location.trim(),
          startAt: startIso,
          endAt: endIso,
        }),
      });
      if (res.event) {
        upsertEventLocal(res.event);
      }
      setTitle('');
      setLocation('');
      showToast('Event added to calendar');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to add event');
    } finally {
      setSubmitting(false);
    }
  };

  const deleteEvent = (id: string) => {
    removeEventLocal(id);
    if (editingEvent?.id === id) setEditingEvent(null);
    showToast('Event removed');
    apiFetch(`/api/productivity/calendar/${id}`, {method: 'DELETE'}).catch(() => {});
  };

  const openEditModal = (ev: CalendarEventRecord) => {
    setEditingEvent({
      id: ev.id,
      title: ev.title,
      description: ev.description || '',
      location: ev.location || '',
      dateStr: formatIsoDateLocal(ev.startAt) || toLocalDateKey(),
      startTime: toLocalTime24h(ev.startAt) || '09:00',
      endTime: toLocalTime24h(ev.endAt) || '10:00',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEvent || !editingEvent.title.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const startAt = combineDateAndTimeIso(editingEvent.dateStr, editingEvent.startTime);
      const endAt = computeEndIso(editingEvent.dateStr, editingEvent.startTime, editingEvent.endTime);
      const res = await apiFetch<{event: CalendarEventRecord}>(
        `/api/productivity/calendar/${editingEvent.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            title: editingEvent.title.trim(),
            description: editingEvent.description.trim(),
            location: editingEvent.location.trim(),
            startAt,
            endAt,
          }),
        }
      );
      if (res.event) upsertEventLocal(res.event);
      setEditingEvent(null);
      showToast('Calendar event updated');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update event');
    } finally {
      setSavingEdit(false);
    }
  };

  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();

  const selectedDayEvents = useMemo(
    () =>
      calendar
        .filter((ev) => formatIsoDateLocal(ev.startAt) === dateStr)
        .sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [calendar, dateStr]
  );

  const selectedDayTasks = useMemo(
    () => tasks.filter((t) => t.dueDate === dateStr && t.status !== 'archived'),
    [tasks, dateStr]
  );

  const selectedDayProjects = useMemo(
    () => projects.filter((p) => p.deadline === dateStr),
    [projects, dateStr]
  );

  const sortedAgenda = useMemo(
    () => [...calendar].sort((a, b) => a.startAt.localeCompare(b.startAt)),
    [calendar]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <CalIcon className="w-6 h-6 text-[#2563EB]" />
            <span>Calendar & Scheduling</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Tasks, personal events with locations & AM/PM times, and project deadlines in sync.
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

      {/* Add Event Form with Location + 12h AM/PM Pickers */}
      <form
        onSubmit={handleAddEvent}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="New event title..."
            className="md:col-span-5 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
            required
          />
          <div className="md:col-span-4 relative">
            <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Location (optional, e.g. Office, Accra, Zoom)"
              className="w-full min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm"
            />
          </div>
          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="md:col-span-3 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <span>Start:</span>
              <TimePicker12h value={startTime} onChange={setStartTime} compact />
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
              <span>End:</span>
              <TimePicker12h value={endTime} onChange={setEndTime} compact />
            </label>
          </div>
          <button
            type="submit"
            disabled={submitting || !title.trim()}
            className="min-h-[42px] px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>{submitting ? 'Adding...' : 'Add Event'}</span>
          </button>
        </div>
      </form>

      {view === 'month' ? (
        <div className="space-y-4">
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
                const dayEvs = calendar.filter((e) => formatIsoDateLocal(e.startAt) === isoDate);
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
                        <button
                          key={e.id}
                          type="button"
                          onClick={(evt) => {
                            evt.stopPropagation();
                            setDateStr(isoDate);
                            openEditModal(e);
                          }}
                          title="Click to edit or delete event"
                          className="w-full text-left text-[10px] truncate rounded px-1 py-0.5 bg-violet-100 dark:bg-violet-950/60 text-[#7C3AED] dark:text-violet-300 hover:bg-violet-200 dark:hover:bg-violet-900/70"
                        >
                          {formatIsoTime12h(e.startAt)} {e.title}
                        </button>
                      ))}
                      {dayTasks.slice(0, 2).map((t) => (
                        <div
                          key={t.id}
                          className="text-[10px] truncate rounded px-1 bg-blue-100 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300"
                        >
                          {t.scheduledTime ? `${formatTime12h(t.scheduledTime)} ` : ''}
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

          {/* Selected Day Details Panel (Allows direct edit/delete right from Month view!) */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#101828] dark:text-white">
                Schedule for{' '}
                {new Date(`${dateStr}T12:00:00`).toLocaleDateString(undefined, {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                })}
              </h3>
              <span className="text-xs text-slate-400 tabular-nums">
                {selectedDayEvents.length} event(s) · {selectedDayTasks.length} task(s)
              </span>
            </div>

            {selectedDayEvents.length === 0 &&
            selectedDayTasks.length === 0 &&
            selectedDayProjects.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nothing scheduled for this day yet. Use the form above to add an event.
              </p>
            ) : (
              <div className="space-y-2">
                {selectedDayEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl border border-violet-200/80 dark:border-violet-900/50 bg-violet-50/40 dark:bg-violet-950/20 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[#101828] dark:text-white truncate">
                        {ev.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          {formatIsoTime12h(ev.startAt)} – {formatIsoTime12h(ev.endAt)}
                        </span>
                        {ev.location && (
                          <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                            <MapPin className="w-3.5 h-3.5 text-[#7C3AED]" />
                            {ev.location}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(ev)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-xs font-medium inline-flex items-center gap-1 hover:border-[#2563EB]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteEvent(ev.id)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-[#101828] text-xs font-medium text-[#DC2626] inline-flex items-center gap-1 hover:bg-red-50 dark:hover:bg-red-950/30"
                        aria-label={`Delete event ${ev.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                ))}

                {selectedDayTasks.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <span
                      className={`font-semibold ${
                        t.status === 'completed' ? 'line-through text-slate-400' : ''
                      }`}
                    >
                      Task: {t.title}
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {t.scheduledTime ? formatTime12h(t.scheduledTime) : 'Any time'}
                    </span>
                  </div>
                ))}

                {selectedDayProjects.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20 text-xs font-semibold text-amber-800 dark:text-amber-300"
                  >
                    Project Deadline: {p.name}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] divide-y divide-slate-100 dark:divide-slate-800">
          {sortedAgenda.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No scheduled events yet.
            </div>
          ) : (
            sortedAgenda.map((ev) => (
              <div key={ev.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">{ev.title}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
                    <span>
                      {formatIsoDateLocal(ev.startAt)} · {formatIsoTime12h(ev.startAt)} →{' '}
                      {formatIsoTime12h(ev.endAt)}
                    </span>
                    {ev.location && (
                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                        <MapPin className="w-3.5 h-3.5 text-[#7C3AED]" />
                        {ev.location}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditModal(ev)}
                    className="p-2 rounded-lg text-slate-500 hover:text-[#2563EB]"
                    aria-label="Edit event"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteEvent(ev.id)}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-600"
                    aria-label="Delete event"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Event Detail / Edit / Delete Modal */}
      {editingEvent && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingEvent(null);
          }}
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Edit Calendar Event</h3>
              <button
                type="button"
                onClick={() => setEditingEvent(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Title</label>
              <input
                type="text"
                value={editingEvent.title}
                onChange={(e) => setEditingEvent({...editingEvent, title: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm font-semibold"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Date</label>
                <input
                  type="date"
                  value={editingEvent.dateStr}
                  onChange={(e) => setEditingEvent({...editingEvent, dateStr: e.target.value})}
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Location</label>
                <input
                  type="text"
                  value={editingEvent.location}
                  onChange={(e) => setEditingEvent({...editingEvent, location: e.target.value})}
                  placeholder="Optional location"
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Start Time (AM/PM)
                </label>
                <TimePicker12h
                  value={editingEvent.startTime}
                  onChange={(v) => setEditingEvent({...editingEvent, startTime: v})}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  End Time (AM/PM)
                </label>
                <TimePicker12h
                  value={editingEvent.endTime}
                  onChange={(v) => setEditingEvent({...editingEvent, endTime: v})}
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Description</label>
              <textarea
                rows={3}
                value={editingEvent.description}
                onChange={(e) => setEditingEvent({...editingEvent, description: e.target.value})}
                placeholder="Notes, agenda, or meeting link..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => deleteEvent(editingEvent.id)}
                className="min-h-[44px] px-4 rounded-xl border border-red-200 dark:border-red-900 text-[#DC2626] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Event</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingEvent(null)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
