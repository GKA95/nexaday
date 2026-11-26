import React, {useEffect, useRef, useState} from 'react';
import {Bold, BookOpen, Italic, List, Pause, Play, RotateCcw, Square, Timer, Trash2} from 'lucide-react';
import {apiFetch} from '../../lib/api';
import {useAppStore} from '../../store/useAppStore';

const TIMER_STATE_KEY = 'nexaday_active_focus_timer';

interface PersistedTimer {
  mode: 'focus' | 'short_break' | 'long_break';
  plannedMinutes: number;
  running: boolean;
  startedAt: string;
  targetEndMs: number;
  pausedRemainingSec: number;
  linkedTaskId: string;
}

export const FocusPage: React.FC = () => {
  const {tasks, focusSessions, refreshWorkspaceData, showToast} = useAppStore();
  const [focusMins, setFocusMins] = useState(25);
  const [shortBreakMins, setShortBreakMins] = useState(5);
  const [longBreakMins, setLongBreakMins] = useState(15);

  const [timerState, setTimerState] = useState<PersistedTimer>(() => {
    try {
      const saved = localStorage.getItem(TIMER_STATE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return {
      mode: 'focus',
      plannedMinutes: 25,
      running: false,
      startedAt: new Date().toISOString(),
      targetEndMs: 0,
      pausedRemainingSec: 25 * 60,
      linkedTaskId: '',
    };
  });

  const [remainingSec, setRemainingSec] = useState<number>(timerState.pausedRemainingSec);

  useEffect(() => {
    try {
      localStorage.setItem(TIMER_STATE_KEY, JSON.stringify(timerState));
    } catch {
      // ignore
    }
  }, [timerState]);

  const playGentleChime = () => {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(528, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.85);
    } catch {
      // ignore audio restrictions
    }
  };

  useEffect(() => {
    if (!timerState.running) {
      setRemainingSec(timerState.pausedRemainingSec);
      return;
    }

    const tick = () => {
      const diff = Math.max(0, Math.ceil((timerState.targetEndMs - Date.now()) / 1000));
      setRemainingSec(diff);
      if (diff === 0) {
        playGentleChime();
        const completedSession = {
          mode: timerState.mode,
          plannedMinutes: timerState.plannedMinutes,
          actualMinutes: timerState.plannedMinutes,
          linkedTaskId: timerState.linkedTaskId || null,
          startedAt: timerState.startedAt,
          endedAt: new Date().toISOString(),
          completed: true,
        };
        setTimerState((prev) => ({
          ...prev,
          running: false,
          pausedRemainingSec: prev.plannedMinutes * 60,
        }));
        apiFetch('/api/productivity/focus', {
          method: 'POST',
          body: JSON.stringify(completedSession),
        })
          .then(() => refreshWorkspaceData())
          .catch(() => {});
        showToast('Focus session completed');
      }
    };

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [timerState.running, timerState.targetEndMs]);

  const selectMode = (mode: 'focus' | 'short_break' | 'long_break', mins: number) => {
    setTimerState({
      mode,
      plannedMinutes: mins,
      running: false,
      startedAt: new Date().toISOString(),
      targetEndMs: 0,
      pausedRemainingSec: mins * 60,
      linkedTaskId: timerState.linkedTaskId,
    });
  };

  const startOrResume = () => {
    const secs = timerState.pausedRemainingSec > 0 ? timerState.pausedRemainingSec : timerState.plannedMinutes * 60;
    setTimerState((prev) => ({
      ...prev,
      running: true,
      startedAt: prev.targetEndMs === 0 ? new Date().toISOString() : prev.startedAt,
      targetEndMs: Date.now() + secs * 1000,
    }));
  };

  const pauseTimer = () => {
    const rem = Math.max(0, Math.ceil((timerState.targetEndMs - Date.now()) / 1000));
    setTimerState((prev) => ({
      ...prev,
      running: false,
      pausedRemainingSec: rem,
    }));
  };

  const stopAndLog = async () => {
    const elapsedMins = Math.max(
      1,
      Math.round((timerState.plannedMinutes * 60 - remainingSec) / 60)
    );
    await apiFetch('/api/productivity/focus', {
      method: 'POST',
      body: JSON.stringify({
        mode: timerState.mode,
        plannedMinutes: timerState.plannedMinutes,
        actualMinutes: elapsedMins,
        linkedTaskId: timerState.linkedTaskId || null,
        startedAt: timerState.startedAt,
        endedAt: new Date().toISOString(),
        completed: false,
      }),
    });
    selectMode(timerState.mode, timerState.plannedMinutes);
    await refreshWorkspaceData();
    showToast(`Logged ${elapsedMins} minute(s) of focus`);
  };

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Timer className="w-6 h-6 text-[#2563EB]" />
          <span>Focus Mode & Time Tracking</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Timestamp-persistent timer that recovers accurately even if your browser suspends the tab.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 sm:p-8 text-center space-y-6">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900">
            {[
              ['focus', `Focus (${focusMins}m)`, focusMins],
              ['short_break', `Short Break (${shortBreakMins}m)`, shortBreakMins],
              ['long_break', `Long Break (${longBreakMins}m)`, longBreakMins],
            ].map(([m, label, mins]) => (
              <button
                key={String(m)}
                type="button"
                onClick={() => selectMode(m as PersistedTimer['mode'], Number(mins))}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold ${
                  timerState.mode === m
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

          <div className="max-w-xs mx-auto">
            <select
              value={timerState.linkedTaskId}
              onChange={(e) =>
                setTimerState((p) => ({...p, linkedTaskId: e.target.value}))
              }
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
          </div>

          <div className="flex items-center justify-center gap-3">
            {!timerState.running ? (
              <button
                type="button"
                onClick={startOrResume}
                className="min-h-[46px] px-6 rounded-xl bg-[#2563EB] text-white text-sm font-semibold inline-flex items-center gap-2"
              >
                <Play className="w-4 h-4" />
                <span>Start</span>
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
              onClick={() => selectMode(timerState.mode, timerState.plannedMinutes)}
              className="min-h-[46px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500"
              aria-label="Reset timer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-3 text-xs">
            <label>
              Focus (min)
              <input
                type="number"
                min={5}
                max={120}
                value={focusMins}
                onChange={(e) => setFocusMins(Number(e.target.value) || 25)}
                className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-center tabular-nums"
              />
            </label>
            <label>
              Short Break
              <input
                type="number"
                min={1}
                max={30}
                value={shortBreakMins}
                onChange={(e) => setShortBreakMins(Number(e.target.value) || 5)}
                className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-center tabular-nums"
              />
            </label>
            <label>
              Long Break
              <input
                type="number"
                min={5}
                max={60}
                value={longBreakMins}
                onChange={(e) => setLongBreakMins(Number(e.target.value) || 15)}
                className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-center tabular-nums"
              />
            </label>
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
                      {s.startedAt.slice(0, 16).replace('T', ' ')}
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
  const {notes, journal, refreshWorkspaceData, showToast} = useAppStore();
  const [tab, setTab] = useState<'notes' | 'journal'>('notes');
  const [noteTitle, setNoteTitle] = useState('');
  const editorRef = useRef<HTMLDivElement>(null);

  // Journal fields
  const [entryDate, setEntryDate] = useState(new Date().toISOString().slice(0, 10));
  const [period, setPeriod] = useState<'morning' | 'evening' | 'daily'>('daily');
  const [mood, setMood] = useState('Focused');
  const [achievements, setAchievements] = useState('');
  const [challenges, setChallenges] = useState('');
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
    await apiFetch('/api/productivity/notes', {
      method: 'POST',
      body: JSON.stringify({
        title: noteTitle.trim(),
        contentHtml: html,
      }),
    });
    setNoteTitle('');
    if (editorRef.current) editorRef.current.innerHTML = '';
    await refreshWorkspaceData();
    showToast('Note saved');
  };

  const saveJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/productivity/journal', {
      method: 'POST',
      body: JSON.stringify({
        entryDate,
        period,
        mood,
        achievements,
        challenges,
        lessons,
        reflection,
      }),
    });
    setAchievements('');
    setChallenges('');
    setLessons('');
    setReflection('');
    await refreshWorkspaceData();
    showToast('Private journal entry saved');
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
                    onClick={async () => {
                      await apiFetch(`/api/productivity/notes/${n.id}`, {method: 'DELETE'});
                      await refreshWorkspaceData();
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
                    onClick={async () => {
                      await apiFetch(`/api/productivity/journal/${j.id}`, {method: 'DELETE'});
                      await refreshWorkspaceData();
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
