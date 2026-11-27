import React, {useEffect, useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {
  Calendar,
  CheckSquare,
  FileText,
  FolderKanban,
  Lightbulb,
  Mic,
  MicOff,
  Repeat,
  Target,
  X,
} from 'lucide-react';
import {IDEA_CATEGORIES, type TaskPriority} from '../../shared/types';
import {apiFetch} from '../lib/api';
import {useAppStore} from '../store/useAppStore';
import {NEXA_EASE} from './MotionPrimitives';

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
  const {refreshWorkspaceData, showToast} = useAppStore();
  const [kind, setKind] = useState<QuickAddKind>(initialKind);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Shared fields
  const [title, setTitle] = useState('');
  const [rawText, setRawText] = useState('');
  const [category, setCategory] = useState('Business');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [scheduledTime, setScheduledTime] = useState('');
  const [estimatedMinutes, setEstimatedMinutes] = useState(30);
  const [listening, setListening] = useState(false);

  useEffect(() => {
    setKind(initialKind);
    setError(null);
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

  // Render controlled via AnimatePresence below for smooth transitions

  const startVoiceCapture = () => {
    const SpeechRec =
      (window as unknown as {webkitSpeechRecognition?: unknown; SpeechRecognition?: unknown})
        .SpeechRecognition ||
      (window as unknown as {webkitSpeechRecognition?: unknown}).webkitSpeechRecognition;

    if (!SpeechRec) {
      setError('Voice recognition is not supported in this browser. Type your idea below.');
      return;
    }

    const recognition = new (SpeechRec as new () => {
      lang: string;
      interimResults: boolean;
      onresult: (e: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    })();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    setListening(true);
    setError(null);

    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || '';
      setRawText((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognition.onerror = () => {
      setListening(false);
      setError('Could not capture voice audio. Please type your note instead.');
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (kind === 'idea') {
        if (!rawText.trim()) throw new Error('Write down your idea before saving.');
        await apiFetch('/api/productivity/ideas', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim() || undefined,
            rawText: rawText.trim(),
            category,
            priority,
          }),
        });
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {
          // ignore
        }
        showToast('Idea saved to Idea Vault');
      } else if (kind === 'task') {
        if (!title.trim()) throw new Error('Task title is required.');
        await apiFetch('/api/productivity/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: rawText.trim(),
            category,
            priority,
            dueDate: dueDate || null,
            scheduledTime: scheduledTime || null,
            estimatedMinutes,
          }),
        });
        showToast('Task added');
      } else if (kind === 'project') {
        if (!title.trim()) throw new Error('Project name is required.');
        await apiFetch('/api/productivity/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: title.trim(),
            description: rawText.trim(),
            deadline: dueDate || null,
            priority,
          }),
        });
        showToast('Project created');
      } else if (kind === 'goal') {
        if (!title.trim()) throw new Error('Goal title is required.');
        await apiFetch('/api/productivity/goals', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: rawText.trim(),
            category,
            targetDate: dueDate || null,
          }),
        });
        showToast('Goal created');
      } else if (kind === 'habit') {
        if (!title.trim()) throw new Error('Habit name is required.');
        await apiFetch('/api/productivity/habits', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            category,
          }),
        });
        showToast('Habit added');
      } else if (kind === 'note') {
        if (!title.trim()) throw new Error('Note title is required.');
        await apiFetch('/api/productivity/notes', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            contentHtml: `<p>${rawText.trim().replace(/</g, '&lt;')}</p>`,
            category,
          }),
        });
        showToast('Note saved');
      } else if (kind === 'journal') {
        await apiFetch('/api/productivity/journal', {
          method: 'POST',
          body: JSON.stringify({
            entryDate: dueDate || new Date().toISOString().slice(0, 10),
            period: 'daily',
            reflection: rawText.trim() || title.trim(),
          }),
        });
        showToast('Journal entry recorded');
      } else if (kind === 'event') {
        if (!title.trim()) throw new Error('Event title is required.');
        const baseDate = dueDate || new Date().toISOString().slice(0, 10);
        const startTime = scheduledTime || '09:00';
        const startIso = new Date(`${baseDate}T${startTime}:00`).toISOString();
        const endIso = new Date(
          new Date(`${baseDate}T${startTime}:00`).getTime() + estimatedMinutes * 60000
        ).toISOString();
        await apiFetch('/api/productivity/calendar', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim(),
            description: rawText.trim(),
            startAt: startIso,
            endAt: endIso,
            category,
          }),
        });
        showToast('Calendar event scheduled');
      }

      setTitle('');
      setRawText('');
      await refreshWorkspaceData();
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
            {kind === 'idea' ? 'Capture Spontaneous Idea' : `Quick Add ${kind.charAt(0).toUpperCase() + kind.slice(1)}`}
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
              onClick={() => setKind(t.id)}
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

          {kind === 'idea' && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Write your idea (only field required — draft auto-saves)
                </label>
                <button
                  type="button"
                  onClick={startVoiceCapture}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                    listening
                      ? 'bg-red-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  <span>{listening ? 'Listening...' : 'Voice'}</span>
                </button>
              </div>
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
                className="mt-2 w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 py-2 text-sm text-[#101828] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>
          )}

          {kind !== 'idea' && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                {kind === 'journal' ? 'Reflection' : 'Details / Notes (optional)'}
              </label>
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
                  Time / Est. Mins
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="time"
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs text-[#101828] dark:text-white"
                  />
                  <input
                    type="number"
                    min={5}
                    max={480}
                    value={estimatedMinutes}
                    onChange={(e) => setEstimatedMinutes(Number(e.target.value) || 30)}
                    className="w-16 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs text-[#101828] dark:text-white tabular-nums"
                    title="Estimated minutes"
                  />
                </div>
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
