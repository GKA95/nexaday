import React, {useEffect, useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {
  AlarmClock,
  Calendar,
  CheckSquare,
  FileText,
  FolderKanban,
  Lightbulb,
  MapPin,
  Repeat,
  Target,
  X,
} from 'lucide-react';
import {
  IDEA_CATEGORIES,
  type CalendarEventRecord,
  type GoalRecord,
  type HabitRecord,
  type IdeaRecord,
  type JournalRecord,
  type NoteRecord,
  type ProjectRecord,
  type TaskPriority,
  type TaskRecord,
} from '../../shared/types';
import {apiFetch} from '../lib/api';
import {combineDateAndTimeIso, toLocalDateKey} from '../lib/time';
import {useAppStore} from '../store/useAppStore';
import {NEXA_EASE} from './MotionPrimitives';
import {TimePicker12h} from './TimePicker12h';
import {
  useVoiceDictation,
  VoiceHarmonicsPanel,
  VoiceTriggerButton,
} from './VoiceHarmonicsVisualizer';

export type QuickAddKind =
  | 'idea'
  | 'task'
  | 'project'
  | 'goal'
  | 'habit'
  | 'note'
  | 'journal'
  | 'event';

interface QuickAddModalProps {
  open: boolean;
  initialKind?: QuickAddKind;
  onClose: () => void;
}

const DRAFT_KEY = 'nexaday_idea_quick_draft';

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  open,
  initialKind = 'idea',
  onClose,
}) => {
  const {
    upsertIdeaLocal,
    upsertTaskLocal,
    upsertProjectLocal,
    upsertGoalLocal,
    upsertHabitLocal,
    upsertNoteLocal,
    upsertJournalLocal,
    upsertEventLocal,
    showToast,
  } = useAppStore();
  const [kind, setKind] = useState<QuickAddKind>(initialKind);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared fields
  const [title, setTitle] = useState('');
  const [rawText, setRawText] = useState('');
  const [location, setLocation] = useState('');
  const [category, setCategory] = useState('Business');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState(() => toLocalDateKey());
  const [scheduledTime, setScheduledTime] = useState('');
  const [alarmEnabled, setAlarmEnabled] = useState(true);
  const [estimatedMinsInput, setEstimatedMinsInput] = useState('30');

  const voice = useVoiceDictation({
    onTranscript: (transcript) => {
      if (kind === 'idea' || kind === 'journal') {
        setRawText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      } else if (!title.trim()) {
        setTitle(transcript);
      } else {
        setRawText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    },
    onError: (msg) => setError(msg),
  });

  useEffect(() => {
    setKind(initialKind);
    setError(null);
    if (!open && voice.listening) {
      voice.stop();
    }
    if (initialKind === 'event' && !scheduledTime) {
      setScheduledTime('09:00');
    }
  }, [initialKind, open]);

  // Auto-restore saved Idea draft so spontaneous ideas are never lost
  useEffect(() => {
    if (open && kind === 'idea') {
      try {
        const saved = localStorage.getItem(DRAFT_KEY);
        if (saved && !rawText) setRawText(saved);
      } catch {
        // ignore
      }
    }
  }, [open, kind]);

  useEffect(() => {
    if (kind === 'idea') {
      try {
        if (rawText.trim()) localStorage.setItem(DRAFT_KEY, rawText);
        else localStorage.removeItem(DRAFT_KEY);
      } catch {
        // ignore
      }
    }
  }, [rawText, kind]);

  const parsedMinutes = (): number => {
    if (!estimatedMinsInput.trim()) return 0;
    const n = parseInt(estimatedMinsInput.trim(), 10);
    if (Number.isNaN(n)) return 0;
    return Math.max(0, Math.min(1440, n));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const est = parsedMinutes();
    try {
      if (kind === 'idea') {
        if (!rawText.trim()) throw new Error('Write down your idea before saving.');
        const res = await apiFetch<{idea: IdeaRecord}>('/api/productivity/ideas', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim() || undefined,
            rawText: rawText.trim(),
            category,
            priority,
          }),
        });
        if (res.idea) upsertIdeaLocal(res.idea);
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {
          // ignore
        }
        showToast('Idea saved to Idea Vault');
      } else if (kind === 'task') {
        if (!title.trim()) throw new Error('Task title is required.');
        const reminderAt =
          alarmEnabled && dueDate && scheduledTime
            ? combineDateAndTimeIso(dueDate, scheduledTime)
            : null;
        const res = await apiFetch<{task: TaskRecord}>('/api/productivity/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: rawText.trim(),
            category,
            priority,
            dueDate: dueDate || null,
            scheduledTime: scheduledTime || null,
            estimatedMinutes: est,
            reminderAt,
          }),
        });
        if (res.task) upsertTaskLocal(res.task);
        showToast('Task added');
      } else if (kind === 'project') {
        if (!title.trim()) throw new Error('Project name is required.');
        const res = await apiFetch<{project: ProjectRecord}>('/api/productivity/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: title.trim(),
            description: rawText.trim(),
            deadline: dueDate || null,
            priority,
          }),
        });
        if (res.project) upsertProjectLocal(res.project);
        showToast('Project created');
      } else if (kind === 'goal') {
        if (!title.trim()) throw new Error('Goal title is required.');
        const res = await apiFetch<{goal: GoalRecord}>('/api/productivity/goals', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: rawText.trim(),
            category,
            targetDate: dueDate || null,
          }),
        });
        if (res.goal) upsertGoalLocal(res.goal);
        showToast('Goal created');
      } else if (kind === 'habit') {
        if (!title.trim()) throw new Error('Habit name is required.');
        const res = await apiFetch<{habit: HabitRecord}>('/api/productivity/habits', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            category,
          }),
        });
        if (res.habit) upsertHabitLocal(res.habit);
        showToast('Habit added');
      } else if (kind === 'note') {
        if (!title.trim()) throw new Error('Note title is required.');
        const res = await apiFetch<{note: NoteRecord}>('/api/productivity/notes', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            contentHtml: `<p>${rawText.trim().replace(/</g, '&lt;')}</p>`,
            category,
          }),
        });
        if (res.note) upsertNoteLocal(res.note);
        showToast('Note saved');
      } else if (kind === 'journal') {
        const res = await apiFetch<{entry: JournalRecord}>('/api/productivity/journal', {
          method: 'POST',
          body: JSON.stringify({
            entryDate: dueDate || toLocalDateKey(),
            period: 'daily',
            reflection: rawText.trim() || title.trim(),
          }),
        });
        if (res.entry) upsertJournalLocal(res.entry);
        showToast('Journal entry recorded');
      } else if (kind === 'event') {
        if (!title.trim()) throw new Error('Event title is required.');
        const baseDate = dueDate || toLocalDateKey();
        const startTime = scheduledTime || '09:00';
        const startIso = combineDateAndTimeIso(baseDate, startTime);
        const durationMins = est > 0 ? est : 60;
        const endIso = new Date(new Date(startIso).getTime() + durationMins * 60000).toISOString();
        const res = await apiFetch<{event: CalendarEventRecord}>('/api/productivity/calendar', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: rawText.trim(),
            location: location.trim(),
            startAt: startIso,
            endAt: endIso,
            category,
          }),
        });
        if (res.event) upsertEventLocal(res.event);
        showToast('Calendar event scheduled');
      }

      setTitle('');
      setRawText('');
      setLocation('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save item.');
    } finally {
      setSubmitting(false);
    }
  };

  const tabs: Array<{id: QuickAddKind; label: string; icon: React.ReactNode}> = [
    {id: 'idea', label: 'Idea', icon: <Lightbulb className="w-3.5 h-3.5" />},
    {id: 'task', label: 'Task', icon: <CheckSquare className="w-3.5 h-3.5" />},
    {id: 'project', label: 'Project', icon: <FolderKanban className="w-3.5 h-3.5" />},
    {id: 'goal', label: 'Goal', icon: <Target className="w-3.5 h-3.5" />},
    {id: 'habit', label: 'Habit', icon: <Repeat className="w-3.5 h-3.5" />},
    {id: 'note', label: 'Note', icon: <FileText className="w-3.5 h-3.5" />},
    {id: 'event', label: 'Event', icon: <Calendar className="w-3.5 h-3.5" />},
  ];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.18}}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{opacity: 0, y: 28, scale: 0.98}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 28, scale: 0.98}}
            transition={{duration: 0.24, ease: NEXA_EASE}}
            className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#101828] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 sm:p-6"
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3 sm:hidden" />

            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-[#101828] dark:text-white">
                {kind === 'idea'
                  ? 'Capture Spontaneous Idea'
                  : `Quick Add ${kind.charAt(0).toUpperCase() + kind.slice(1)}`}
              </h2>
              <button
                type="button"
                onClick={onClose}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Kind selector */}
            <div className="mt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setKind(t.id);
                    if (t.id === 'event' && !scheduledTime) setScheduledTime('09:00');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 min-h-[38px] transition-colors ${
                    kind === t.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              {kind !== 'idea' && kind !== 'journal' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={`Enter ${kind} title...`}
                    autoFocus
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              )}

              {kind === 'event' && (
                <div className="relative">
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="Event location (optional)"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-9 pr-3.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              )}

              {kind === 'idea' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Write or speak your idea (draft auto-saves)
                    </label>
                    <VoiceTriggerButton
                      listening={voice.listening}
                      onClick={() => {
                        setError(null);
                        voice.toggle();
                      }}
                      label="Voice"
                      accent="violet"
                    />
                  </div>
                  <VoiceHarmonicsPanel
                    status={voice.status}
                    bars={voice.bars}
                    interimText={voice.interimText}
                    onStop={voice.stop}
                    accent="violet"
                  />
                  <textarea
                    rows={4}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Capture the spark immediately—we'll auto-generate a title and timestamp it..."
                    autoFocus
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2.5 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Optional short title (auto-generated if blank)"
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              )}

              {kind !== 'idea' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {kind === 'journal' ? 'Reflection' : 'Details / Notes (optional)'}
                    </label>
                    <VoiceTriggerButton
                      listening={voice.listening}
                      onClick={() => {
                        setError(null);
                        voice.toggle();
                      }}
                      label="Voice"
                      accent="blue"
                    />
                  </div>
                  <VoiceHarmonicsPanel
                    status={voice.status}
                    bars={voice.bars}
                    interimText={voice.interimText}
                    onStop={voice.stop}
                    accent="blue"
                  />
                  <textarea
                    rows={3}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="Add helpful context..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm text-[#101828] dark:text-white"
                  >
                    {IDEA_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                {(kind === 'task' || kind === 'idea' || kind === 'project') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as TaskPriority)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm text-[#101828] dark:text-white"
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                )}

                {(kind === 'task' || kind === 'project' || kind === 'goal' || kind === 'event') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Date
                    </label>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm text-[#101828] dark:text-white"
                    />
                  </div>
                )}

                {(kind === 'task' || kind === 'event') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {kind === 'event' ? 'Duration (mins)' : 'Est. Mins (clearable)'}
                    </label>
                    <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 min-h-[44px] overflow-hidden">
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={estimatedMinsInput}
                        onChange={(e) =>
                          setEstimatedMinsInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))
                        }
                        placeholder="0"
                        className="flex-1 bg-transparent px-3 text-xs text-[#101828] dark:text-white tabular-nums focus:outline-none"
                      />
                      {estimatedMinsInput !== '' && (
                        <button
                          type="button"
                          onClick={() => setEstimatedMinsInput('')}
                          className="px-2.5 text-slate-400 hover:text-red-500"
                          aria-label="Clear estimated minutes"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {(kind === 'task' || kind === 'event') && (
                  <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                        {kind === 'event' ? 'Start Time (AM/PM)' : 'Perform Time (AM/PM)'}
                      </label>
                      <TimePicker12h
                        value={scheduledTime}
                        onChange={setScheduledTime}
                        allowEmpty={kind === 'task'}
                        emptyLabel="Set perform time"
                      />
                    </div>
                    {kind === 'task' && scheduledTime && (
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] dark:text-blue-400 mt-4 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={alarmEnabled}
                          onChange={(e) => setAlarmEnabled(e.target.checked)}
                          className="accent-[#2563EB]"
                        />
                        <AlarmClock className="w-3.5 h-3.5" />
                        <span>Ring alarm</span>
                      </label>
                    )}
                  </div>
                )}
              </div>

              {error && (
                <p className="text-xs font-medium text-[#DC2626] bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                  {error}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium"
                >
                  {submitting ? 'Saving...' : kind === 'idea' ? 'Save Idea' : 'Save'}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
