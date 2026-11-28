import React, {useEffect, useRef, useState} from 'react';
import {
  Bold,
  BookOpen,
  Italic,
  List,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Square,
  Timer,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type {JournalRecord, NoteRecord} from '../../../shared/types';
import {apiFetch} from '../../lib/api';
import {useFocusTimerStore, type FocusTimerMode} from '../../lib/focusTimer';
import {formatIsoTime12h, toLocalDateKey} from '../../lib/time';
import {useAppStore} from '../../store/useAppStore';

export const FocusPage: React.FC = () => {
  const {tasks, focusSessions, addFocusSessionLocal, showToast} = useAppStore();
  const {
    mode,
    plannedMinutes,
    running,
    strictLock,
    startedAt,
    targetEndMs,
    pausedRemainingSec,
    linkedTaskId,
    selectMode,
    setLinkedTaskId,
    setStrictLock,
    startOrResume,
    pauseTimer,
    resetTimer,
  } = useFocusTimerStore();

  const [focusMinsInput, setFocusMinsInput] = useState('25');
  const [shortBreakInput, setShortBreakInput] = useState('5');
  const [longBreakInput, setLongBreakInput] = useState('15');
  const [remainingSec, setRemainingSec] = useState<number>(pausedRemainingSec);

  const parseDuration = (raw: string, fallback: number, min = 1, max = 240): number => {
    const n = parseInt(raw.trim(), 10);
    if (Number.isNaN(n) || n <= 0) return fallback;
    return Math.max(min, Math.min(max, n));
  };

  useEffect(() => {
    if (!running) {
      setRemainingSec(pausedRemainingSec);
      return;
    }
    const tick = () => {
      setRemainingSec(Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [running, targetEndMs, pausedRemainingSec]);

  const stopAndLog = () => {
    const elapsedMins = Math.max(1, Math.round((plannedMinutes * 60 - remainingSec) / 60));
    const endedAt = new Date().toISOString();
    addFocusSessionLocal({
      id: `foc_${Date.now()}`,
      userId: 'local',
      mode,
      plannedMinutes,
      actualMinutes: elapsedMins,
      category: 'General',
      linkedTaskId: linkedTaskId || null,
      linkedProjectId: null,
      startedAt,
      endedAt,
      completed: false,
      createdAt: endedAt,
    });
    resetTimer(plannedMinutes);
    showToast(`Logged ${elapsedMins} minute(s) of focus`);
    apiFetch('/api/productivity/focus', {
      method: 'POST',
      body: JSON.stringify({
        mode,
        plannedMinutes,
        actualMinutes: elapsedMins,
        linkedTaskId: linkedTaskId || null,
        startedAt,
        endedAt,
        completed: false,
      }),
    }).catch(() => {});
  };

  const focusMinsVal = parseDuration(focusMinsInput, 25);
  const shortMinsVal = parseDuration(shortBreakInput, 5);
  const longMinsVal = parseDuration(longBreakInput, 15);

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Timer className="w-6 h-6 text-[#2563EB]" />
          <span>Focus Mode & Strict Screen Lock</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          When Strict Focus Lock is ON, the entire NexaDay workspace locks until the countdown reaches{' '}
          <strong>00:00</strong> to eliminate distractions on mobile and desktop.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 sm:p-8 text-center space-y-6">
          <div className="inline-flex flex-wrap justify-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
            {(
              [
                ['focus', `Focus (${focusMinsVal}m)`, focusMinsVal],
                ['short_break', `Short Break (${shortMinsVal}m)`, shortMinsVal],
                ['long_break', `Long Break (${longMinsVal}m)`, longMinsVal],
              ] as Array<[FocusTimerMode, string, number]>
            ).map(([m, label, mins]) => (
              <button
                key={m}
                type="button"
                disabled={running}
                onClick={() => selectMode(m, mins)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold disabled:opacity-60 ${
                  mode === m
                    ? 'bg-white dark:bg-[#101828] text-[#2563EB] shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="text-6xl sm:text-7xl font-extrabold font-mono tabular-nums tracking-tight text-[#101828] dark:text-white">
            {mm}:{ss}
          </div>

          <div className="max-w-sm mx-auto space-y-3">
            <select
              value={linkedTaskId}
              onChange={(e) => setLinkedTaskId(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
            >
              <option value="">Link to task (optional)</option>
              {tasks
                .filter((t) => t.status !== 'completed')
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
            </select>

            <button
              type="button"
              disabled={running}
              onClick={() => setStrictLock(!strictLock)}
              className={`w-full rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                strictLock
                  ? 'border-[#2563EB] bg-blue-50/70 dark:bg-blue-950/30 text-[#2563EB] dark:text-blue-400'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                {strictLock ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
                <span>Strict Focus Lock (Freeze App Screen)</span>
              </span>
              <span>{strictLock ? 'ON' : 'OFF'}</span>
            </button>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 text-left leading-relaxed">
              {strictLock
                ? 'App screen stays locked in fullscreen until 00:00. Note: Web browsers cannot override your phone’s physical power/home buttons—pair with App Pinning or Guided Access if needed.'
                : 'Relaxed mode: You can pause or navigate freely while the timer counts down.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            {!running ? (
              <button
                type="button"
                onClick={startOrResume}
                className="min-h-[46px] px-6 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                <Play className="w-4 h-4" />
                <span>{strictLock ? 'Start & Lock Screen' : 'Start Focus'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={pauseTimer}
                className="min-h-[46px] px-6 rounded-xl bg-amber-500 text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                <Pause className="w-4 h-4" />
                <span>Pause</span>
              </button>
            )}
            <button
              type="button"
              onClick={stopAndLog}
              className="min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium inline-flex items-center gap-1.5"
            >
              <Square className="w-4 h-4" />
              <span>Stop & Log</span>
            </button>
            <button
              type="button"
              onClick={() => resetTimer(plannedMinutes)}
              className="min-h-[46px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500"
              aria-label="Reset timer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          {/* Clearable custom duration inputs */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-3 text-xs">
            {(
              [
                ['Focus (min)', focusMinsInput, setFocusMinsInput, 'focus', 25],
                ['Short Break', shortBreakInput, setShortBreakInput, 'short_break', 5],
                ['Long Break', longBreakInput, setLongBreakInput, 'long_break', 15],
              ] as const
            ).map(([label, val, setter, targetMode, fallback]) => (
              <label key={targetMode} className="block">
                <span className="text-slate-600 dark:text-slate-300 font-medium">{label}</span>
                <div className="mt-1 flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 overflow-hidden">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={val}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/[^0-9]/g, '').slice(0, 3);
                      setter(clean);
                      const n = parseInt(clean, 10);
                      if (!running && mode === targetMode && !Number.isNaN(n) && n >= 1 && n <= 240) {
                        selectMode(targetMode, n);
                      }
                    }}
                    onBlur={() => {
                      if (!val.trim()) return;
                      const safe = parseDuration(val, fallback);
                      setter(String(safe));
                      if (!running && mode === targetMode) selectMode(targetMode, safe);
                    }}
                    placeholder={String(fallback)}
                    className="w-full bg-transparent px-2 py-1.5 text-center tabular-nums focus:outline-none"
                  />
                  {val !== '' && (
                    <button
                      type="button"
                      onClick={() => setter('')}
                      aria-label={`Clear ${label}`}
                      className="pr-1.5 text-slate-400 hover:text-red-500"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
          <h2 className="text-base font-bold">Recent Focus Sessions</h2>
          {focusSessions.length === 0 ? (
            <p className="text-sm text-slate-500">No focus sessions recorded yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto">
              {focusSessions.slice(0, 15).map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="font-semibold capitalize">{s.mode.replace('_', ' ')}</div>
                    <div className="text-slate-400 tabular-nums">
                      {s.startedAt.slice(0, 10)} · {formatIsoTime12h(s.startedAt)}
                    </div>
                  </div>
                  <div className="font-bold tabular-nums">{s.actualMinutes} min</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const NotesJournalPage: React.FC = () => {
  const {
    notes,
    journal,
    upsertNoteLocal,
    removeNoteLocal,
    upsertJournalLocal,
    removeJournalLocal,
    showToast,
  } = useAppStore();
  const [tab, setTab] = useState<'notes' | 'journal'>('notes');
  const [noteTitle, setNoteTitle] = useState('');
  const editorRef = useRef<HTMLDivElement>(null);

  // Journal fields
  const [entryDate, setEntryDate] = useState(() => toLocalDateKey());
  const [period, setPeriod] = useState<'morning' | 'evening' | 'daily'>('daily');
  const [mood, setMood] = useState('Focused');
  const [achievements, setAchievements] = useState('');
  const [lessons, setLessons] = useState('');
  const [reflection, setReflection] = useState('');

  const execFormat = (cmd: string) => {
    document.execCommand(cmd, false);
    editorRef.current?.focus();
  };

  const saveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const html = editorRef.current?.innerHTML || '';
    if (!noteTitle.trim()) return;
    try {
      const res = await apiFetch<{note: NoteRecord}>('/api/productivity/notes', {
        method: 'POST',
        body: JSON.stringify({
          title: noteTitle.trim(),
          contentHtml: html,
        }),
      });
      if (res.note) upsertNoteLocal(res.note);
      setNoteTitle('');
      if (editorRef.current) editorRef.current.innerHTML = '';
      showToast('Note saved');
    } catch {
      showToast('Unable to save note');
    }
  };

  const saveJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{entry: JournalRecord}>('/api/productivity/journal', {
        method: 'POST',
        body: JSON.stringify({
          entryDate,
          period,
          mood,
          achievements,
          lessons,
          reflection,
        }),
      });
      if (res.entry) upsertJournalLocal(res.entry);
      setAchievements('');
      setLessons('');
      setReflection('');
      showToast('Private journal entry saved');
    } catch {
      showToast('Unable to save journal entry');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-[#2563EB]" />
            <span>Notes & Private Daily Journal</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Rich-text notes and private reflections stored safely—never transmitted to external
            unpaid AI models.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setTab('notes')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold ${
              tab === 'notes' ? 'bg-white dark:bg-[#101828]' : 'text-slate-500'
            }`}
          >
            Notes ({notes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('journal')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold ${
              tab === 'journal' ? 'bg-white dark:bg-[#101828]' : 'text-slate-500'
            }`}
          >
            Private Journal ({journal.length})
          </button>
        </div>
      </div>

      {tab === 'notes' ? (
        <div className="space-y-6">
          <form
            onSubmit={saveNote}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3"
          >
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Note title..."
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm font-semibold"
            />
            <div className="flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
              <button
                type="button"
                onClick={() => execFormat('bold')}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Bold"
              >
                <Bold className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execFormat('italic')}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Italic"
              >
                <Italic className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => execFormat('insertUnorderedList')}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Bullet List"
              >
                <List className="w-4 h-4" />
              </button>
            </div>
            <div
              ref={editorRef}
              contentEditable
              className="min-h-[120px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              Save Note
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {notes.map((n) => (
              <div
                key={n.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">{n.title}</h3>
                  <button
                    type="button"
                    onClick={() => {
                      removeNoteLocal(n.id);
                      apiFetch(`/api/productivity/notes/${n.id}`, {method: 'DELETE'}).catch(() => {});
                    }}
                    className="p-1.5 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div
                  className="text-xs text-slate-600 dark:text-slate-300 prose dark:prose-invert max-w-none"
                  dangerouslySetInnerHTML={{__html: n.contentHtml}}
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={saveJournal}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
              />
              <select
                value={period}
                onChange={(e) => setPeriod(e.target.value as 'morning' | 'evening' | 'daily')}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
              >
                <option value="morning">Morning Reflection</option>
                <option value="evening">Evening Review</option>
                <option value="daily">Daily Entry</option>
              </select>
              <input
                type="text"
                value={mood}
                onChange={(e) => setMood(e.target.value)}
                placeholder="Mood (optional)"
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <textarea
                rows={2}
                value={achievements}
                onChange={(e) => setAchievements(e.target.value)}
                placeholder="Today's achievements..."
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
              />
              <textarea
                rows={2}
                value={lessons}
                onChange={(e) => setLessons(e.target.value)}
                placeholder="Lessons learned..."
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
              />
            </div>
            <textarea
              rows={3}
              value={reflection}
              onChange={(e) => setReflection(e.target.value)}
              placeholder="Personal reflections..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
            />
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-xl bg-[#101828] dark:bg-[#2563EB] text-white text-sm font-semibold"
            >
              Save Private Journal Entry
            </button>
          </form>

          <div className="space-y-3">
            {journal.map((j) => (
              <div
                key={j.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="tabular-nums font-semibold">
                    {j.entryDate} · {j.period} {j.mood ? `· ${j.mood}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      removeJournalLocal(j.id);
                      apiFetch(`/api/productivity/journal/${j.id}`, {method: 'DELETE'}).catch(() => {});
                    }}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {j.achievements && (
                  <p className="text-xs">
                    <strong>Achievements:</strong> {j.achievements}
                  </p>
                )}
                {j.lessons && (
                  <p className="text-xs">
                    <strong>Lessons:</strong> {j.lessons}
                  </p>
                )}
                {j.reflection && <p className="text-sm">{j.reflection}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
