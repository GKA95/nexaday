import React, {useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {
  ArrowRightCircle,
  Lightbulb,
  Mic,
  Pin,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_IDEA_STAGES,
  IDEA_CATEGORIES,
  type IdeaRecord,
} from '../../../shared/types';
import {apiFetch} from '../../lib/api';
import {useAppStore} from '../../store/useAppStore';

export const IdeasPage: React.FC = () => {
  const {ideas, refreshWorkspaceData, showToast} = useAppStore();
  const navigate = useNavigate();

  const [view, setView] = useState<'list' | 'kanban' | 'timeline'>('list');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [rawText, setRawText] = useState('');
  const [quickCategory, setQuickCategory] = useState<string>('Business');
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<IdeaRecord | null>(null);
  const [stepInput, setStepInput] = useState('');

  const filtered = useMemo(() => {
    return ideas.filter((idea) => {
      if (categoryFilter !== 'All' && idea.category !== categoryFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          idea.title.toLowerCase().includes(q) ||
          idea.rawText.toLowerCase().includes(q) ||
          idea.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [ideas, categoryFilter, search]);

  const handleInstantCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawText.trim()) return;
    setSaving(true);
    try {
      await apiFetch('/api/productivity/ideas', {
        method: 'POST',
        body: JSON.stringify({
          rawText: rawText.trim(),
          category: quickCategory,
        }),
      });
      setRawText('');
      await refreshWorkspaceData();
      showToast('Idea captured in Idea Vault');
    } finally {
      setSaving(false);
    }
  };

  const handleVoice = () => {
    const SpeechRec =
      (window as unknown as {webkitSpeechRecognition?: unknown; SpeechRecognition?: unknown})
        .SpeechRecognition ||
      (window as unknown as {webkitSpeechRecognition?: unknown}).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice recognition unavailable in this browser');
      return;
    }
    const rec = new (SpeechRec as new () => {
      lang: string;
      onresult: (e: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void;
      start: () => void;
    })();
    rec.lang = 'en-US';
    rec.onresult = (e) => {
      const txt = e.results[0]?.[0]?.transcript || '';
      setRawText((p) => (p ? `${p} ${txt}` : txt));
    };
    rec.start();
  };

  const saveSelectedIdea = async () => {
    if (!selected) return;
    await apiFetch(`/api/productivity/ideas/${selected.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: selected.title,
        rawText: selected.rawText,
        description: selected.description,
        problemIdentified: selected.problemIdentified,
        proposedSolution: selected.proposedSolution,
        targetAudience: selected.targetAudience,
        category: selected.category,
        stage: selected.stage,
        importanceScore: selected.importanceScore,
        feasibilityScore: selected.feasibilityScore,
        uniquenessScore: selected.uniquenessScore,
        impactScore: selected.impactScore,
        interestScore: selected.interestScore,
        estimatedCost: selected.estimatedCost,
        potentialRevenue: selected.potentialRevenue,
        requiredResources: selected.requiredResources,
        challenges: selected.challenges,
        researchNotes: selected.researchNotes,
        implementationSteps: selected.implementationSteps,
        isFavorite: selected.isFavorite,
        isPinned: selected.isPinned,
      }),
    });
    await refreshWorkspaceData();
    showToast('Idea development saved');
  };

  const convertIdea = async (target: 'project' | 'task' | 'goal' | 'event') => {
    if (!selected) return;
    await saveSelectedIdea();
    await apiFetch(`/api/productivity/ideas/${selected.id}/convert`, {
      method: 'POST',
      body: JSON.stringify({target}),
    });
    await refreshWorkspaceData();
    showToast(`Converted idea into ${target} (original idea preserved)`);
    setSelected(null);
    if (target === 'project') navigate('/app/projects');
    if (target === 'task') navigate('/app/tasks');
    if (target === 'goal') navigate('/app/goals');
  };

  const deleteIdea = async (id: string) => {
    await apiFetch(`/api/productivity/ideas/${id}`, {method: 'DELETE'});
    if (selected?.id === id) setSelected(null);
    await refreshWorkspaceData();
    showToast('Idea removed');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Lightbulb className="w-6 h-6 text-[#7C3AED]" />
            <span>NexaDay Idea Vault</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Capture spontaneous ideas in seconds, evaluate feasibility, and convert validated ideas
            directly into projects, tasks, or goals.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800 self-start">
          {(['list', 'kanban', 'timeline'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold capitalize min-h-[38px] ${
                view === v ? 'bg-white dark:bg-[#101828]' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {/* 3-Second Instant Capture Bar */}
      <form
        onSubmit={handleInstantCapture}
        className="rounded-2xl border border-violet-200 dark:border-violet-900/50 bg-white dark:bg-[#101828] p-4 space-y-3"
      >
        <div className="flex items-center justify-between text-xs font-semibold text-[#7C3AED] dark:text-violet-400">
          <span>Instant Idea Capture · Only text required</span>
          <button
            type="button"
            onClick={handleVoice}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            <Mic className="w-3.5 h-3.5" />
            <span>Voice Capture</span>
          </button>
        </div>
        <textarea
          rows={2}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="What just came to mind? Write it down immediately..."
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <select
            value={quickCategory}
            onChange={(e) => setQuickCategory(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
          >
            {IDEA_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={saving || !rawText.trim()}
            className="min-h-[42px] px-5 rounded-xl bg-[#7C3AED] hover:bg-violet-700 disabled:opacity-50 text-white text-sm font-semibold"
          >
            {saving ? 'Capturing...' : 'Capture Idea'}
          </button>
        </div>
      </form>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3 justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ideas..."
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] text-sm"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] px-3 text-sm"
        >
          <option value="All">All Categories</option>
          {IDEA_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {/* Views */}
      {view === 'list' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.length === 0 ? (
            <div className="md:col-span-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-8 text-center text-sm text-slate-500">
              No ideas in your vault yet. Capture your first spontaneous idea above.
            </div>
          ) : (
            filtered.map((idea) => (
              <div
                key={idea.id}
                onClick={() => setSelected(idea)}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 flex flex-col justify-between gap-4 cursor-pointer hover:border-[#7C3AED] transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>{idea.category}</span>
                    <span>{idea.stage}</span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-[#101828] dark:text-white line-clamp-2">
                    {idea.title}
                  </h3>
                  <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-3">
                    {idea.rawText}
                  </p>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="tabular-nums">{idea.createdAt.slice(0, 10)}</span>
                  <div className="flex items-center gap-2">
                    {idea.isPinned && <Pin className="w-3.5 h-3.5 text-[#2563EB]" />}
                    {idea.isFavorite && <Star className="w-3.5 h-3.5 text-amber-500" />}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {view === 'kanban' && (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {DEFAULT_IDEA_STAGES.map((stage) => {
            const col = filtered.filter((i) => i.stage === stage);
            return (
              <div
                key={stage}
                className="w-72 shrink-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-3"
              >
                <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                  <span>{stage}</span>
                  <span className="tabular-nums">{col.length}</span>
                </div>
                <div className="space-y-2.5">
                  {col.map((idea) => (
                    <div
                      key={idea.id}
                      onClick={() => setSelected(idea)}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#0B1220] cursor-pointer space-y-1.5"
                    >
                      <div className="text-sm font-semibold">{idea.title}</div>
                      <div className="text-xs text-slate-500">{idea.category}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {view === 'timeline' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
          {filtered.map((idea) => (
            <div
              key={idea.id}
              onClick={() => setSelected(idea)}
              className="flex items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-3 cursor-pointer"
            >
              <div>
                <div className="text-xs text-slate-400 tabular-nums">{idea.createdAt.slice(0, 16).replace('T', ' ')}</div>
                <div className="text-sm font-bold">{idea.title}</div>
                <div className="text-xs text-slate-500 mt-0.5">{idea.stage} · {idea.category}</div>
              </div>
              <span className="text-xs font-medium text-[#2563EB]">Develop →</span>
            </div>
          ))}
        </div>
      )}

      {/* Full Idea Development & Conversion Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-2xl bg-white dark:bg-[#101828] h-full overflow-y-auto p-6 space-y-5 border-l border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelected({...selected, isPinned: !selected.isPinned})}
                  className={`p-2 rounded-lg border ${
                    selected.isPinned ? 'border-[#2563EB] text-[#2563EB]' : 'border-slate-200 dark:border-slate-700 text-slate-400'
                  }`}
                >
                  <Pin className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelected({...selected, isFavorite: !selected.isFavorite})}
                  className={`p-2 rounded-lg border ${
                    selected.isFavorite ? 'border-amber-500 text-amber-500' : 'border-slate-200 dark:border-slate-700 text-slate-400'
                  }`}
                >
                  <Star className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteIdea(selected.id)}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <input
                type="text"
                value={selected.title}
                onChange={(e) => setSelected({...selected, title: e.target.value})}
                className="w-full text-xl font-bold bg-transparent border-b border-slate-200 dark:border-slate-800 pb-2 focus:outline-none"
              />

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Pipeline Stage</label>
                  <select
                    value={selected.stage}
                    onChange={(e) => setSelected({...selected, stage: e.target.value})}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                  >
                    {DEFAULT_IDEA_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Category</label>
                  <select
                    value={selected.category}
                    onChange={(e) => setSelected({...selected, category: e.target.value})}
                    className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                  >
                    {IDEA_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Original Raw Spark</label>
                <textarea
                  rows={3}
                  value={selected.rawText}
                  onChange={(e) => setSelected({...selected, rawText: e.target.value})}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Problem Identified</label>
                  <textarea
                    rows={2}
                    value={selected.problemIdentified}
                    onChange={(e) => setSelected({...selected, problemIdentified: e.target.value})}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Proposed Solution</label>
                  <textarea
                    rows={2}
                    value={selected.proposedSolution}
                    onChange={(e) => setSelected({...selected, proposedSolution: e.target.value})}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {(
                  [
                    ['feasibilityScore', 'Feasibility'],
                    ['impactScore', 'Impact'],
                    ['uniquenessScore', 'Uniqueness'],
                    ['importanceScore', 'Importance'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <div className="flex justify-between font-medium">
                      <span>{label}</span>
                      <span className="tabular-nums">{selected[field]}/5</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={5}
                      value={selected[field]}
                      onChange={(e) =>
                        setSelected({...selected, [field]: Number(e.target.value)})
                      }
                      className="w-full mt-2"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Research Notes & Assumptions (Subjective Evaluation)
                </label>
                <textarea
                  rows={3}
                  value={selected.researchNotes}
                  onChange={(e) => setSelected({...selected, researchNotes: e.target.value})}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm"
                />
              </div>

              {/* Implementation Steps */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-500">
                  Implementation Steps (auto-spawn tasks when converted to Project)
                </label>
                {selected.implementationSteps.map((s, idx) => (
                  <div key={idx} className="flex items-center justify-between text-sm bg-slate-50 dark:bg-slate-900 px-3 py-2 rounded-xl">
                    <span>{idx + 1}. {s}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelected({
                          ...selected,
                          implementationSteps: selected.implementationSteps.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-xs text-red-500"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={stepInput}
                    onChange={(e) => setStepInput(e.target.value)}
                    placeholder="Add next step..."
                    className="flex-1 min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!stepInput.trim()) return;
                      setSelected({
                        ...selected,
                        implementationSteps: [...selected.implementationSteps, stepInput.trim()],
                      });
                      setStepInput('');
                    }}
                    className="px-4 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-semibold"
                  >
                    Add Step
                  </button>
                </div>
              </div>

              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={saveSelectedIdea}
                  className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
                >
                  Save Changes
                </button>
              </div>

              {/* Signature Idea Conversion Bar */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-500">
                  Convert This Idea (Original Idea & Links Are Preserved)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      ['project', 'Create Project'],
                      ['task', 'Create Task'],
                      ['goal', 'Create Goal'],
                      ['event', 'Schedule Work'],
                    ] as const
                  ).map(([target, label]) => (
                    <button
                      key={target}
                      type="button"
                      onClick={() => convertIdea(target)}
                      className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#2563EB] text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ArrowRightCircle className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
