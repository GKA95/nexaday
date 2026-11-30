import React, {useEffect, useMemo, useState} from 'react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Cpu,
  Lightbulb,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {apiFetch} from '../../lib/api';
import {createIdeaOfflineFirst, createTaskOfflineFirst} from '../../lib/productivitySync';
import {useAppStore} from '../../store/useAppStore';

const CHART_COLORS = ['#2563EB', '#16A34A', '#D97706', '#7C3AED', '#0EA5E9', '#64748B'];

export const AnalyticsPage: React.FC = () => {
  const {tasks, ideas, projects, goals, habits, focusSessions} = useAppStore();
  const [rangeDays, setRangeDays] = useState<7 | 14 | 30>(7);

  const metrics = useMemo(() => {
    const now = Date.now();
    const cutoffIso = new Date(now - rangeDays * 24 * 3600 * 1000).toISOString().slice(0, 10);

    const completedTasks = tasks.filter((t) => t.status === 'completed');
    const pendingTasks = tasks.filter(
      (t) => t.status === 'pending' || t.status === 'in_progress'
    );
    const completionRate =
      tasks.length > 0 ? Math.round((completedTasks.length / tasks.length) * 100) : 0;

    const totalFocusMinutes = focusSessions
      .filter((s) => s.startedAt.slice(0, 10) >= cutoffIso)
      .reduce((sum, s) => sum + s.actualMinutes, 0);

    // Daily completions across selected window
    const daySeries = Array.from({length: rangeDays}, (_, i) => {
      const d = new Date(now - (rangeDays - 1 - i) * 24 * 3600 * 1000);
      const iso = d.toISOString().slice(0, 10);
      const label = rangeDays <= 14 ? iso.slice(5) : iso.slice(8);
      const completedOnDay = tasks.filter(
        (t) => t.completedAt && t.completedAt.slice(0, 10) === iso
      ).length;
      const focusMins = focusSessions
        .filter((s) => s.startedAt.slice(0, 10) === iso)
        .reduce((sum, s) => sum + s.actualMinutes, 0);
      return {day: label, completed: completedOnDay, focusMinutes: focusMins};
    });

    // Ideas by category
    const catMap = new Map<string, number>();
    for (const idea of ideas) {
      catMap.set(idea.category, (catMap.get(idea.category) || 0) + 1);
    }
    const ideasByCategory = Array.from(catMap.entries()).map(([name, value]) => ({
      name,
      value,
    }));

    // Ideas by pipeline stage
    const stageMap = new Map<string, number>();
    for (const idea of ideas) {
      stageMap.set(idea.stage, (stageMap.get(idea.stage) || 0) + 1);
    }
    const ideasByStage = Array.from(stageMap.entries()).map(([stage, count]) => ({
      stage,
      count,
    }));

    // Goals average progress
    const avgGoalProgress =
      goals.length > 0
        ? Math.round(
            goals.reduce((sum, g) => {
              const target = Math.max(1, g.numericTarget);
              return sum + Math.min(100, Math.round((g.numericCurrent / target) * 100));
            }, 0) / goals.length
          )
        : 0;

    return {
      completedCount: completedTasks.length,
      pendingCount: pendingTasks.length,
      completionRate,
      totalFocusMinutes,
      daySeries,
      ideasByCategory,
      ideasByStage,
      avgGoalProgress,
    };
  }, [tasks, ideas, goals, focusSessions, rangeDays]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-[#2563EB]" />
            <span>Productivity & Idea Analytics</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Live workspace metrics computed directly from your tasks, ideas, habits, goals, and focus logs.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800">
          {([7, 14, 30] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setRangeDays(d)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold tabular-nums ${
                rangeDays === d
                  ? 'bg-white dark:bg-[#101828] text-[#2563EB]'
                  : 'text-slate-500'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {/* Top KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
          <div className="text-xs font-medium text-slate-500">Task Completion Rate</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{metrics.completionRate}%</div>
          <div className="mt-1 text-xs text-slate-400 tabular-nums">
            {metrics.completedCount} completed · {metrics.pendingCount} active
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
          <div className="text-xs font-medium text-slate-500">Idea Vault Total</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{ideas.length}</div>
          <div className="mt-1 text-xs text-slate-400 tabular-nums">
            {projects.length} active projects
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
          <div className="text-xs font-medium text-slate-500">Focus Time ({rangeDays}d)</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">
            {metrics.totalFocusMinutes}m
          </div>
          <div className="mt-1 text-xs text-slate-400 tabular-nums">
            {focusSessions.length} logged sessions
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4">
          <div className="text-xs font-medium text-slate-500">Avg Goal Attainment</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{metrics.avgGoalProgress}%</div>
          <div className="mt-1 text-xs text-slate-400 tabular-nums">
            {goals.length} goals · {habits.length} habits
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5">
          <h2 className="text-sm font-bold mb-4">Daily Completed Tasks ({rangeDays}d)</h2>
          {tasks.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-sm text-slate-400">
              Complete tasks to populate your execution timeline.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.daySeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.4} />
                  <XAxis dataKey="day" tick={{fontSize: 11}} />
                  <YAxis allowDecimals={false} tick={{fontSize: 11}} />
                  <Tooltip />
                  <Bar dataKey="completed" name="Tasks Completed" fill="#2563EB" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5">
          <h2 className="text-sm font-bold mb-4">Ideas by Category</h2>
          {metrics.ideasByCategory.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-sm text-slate-400">
              Capture ideas in the Idea Vault to view category distribution.
            </div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={metrics.ideasByCategory}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={84}
                    label
                  >
                    {metrics.ideasByCategory.map((entry, idx) => (
                      <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 lg:col-span-2">
          <h2 className="text-sm font-bold mb-4">Idea Pipeline Progression</h2>
          {metrics.ideasByStage.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-sm text-slate-400">
              No idea stages recorded yet.
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.ideasByStage}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" opacity={0.4} />
                  <XAxis dataKey="stage" tick={{fontSize: 11}} />
                  <YAxis allowDecimals={false} tick={{fontSize: 11}} />
                  <Tooltip />
                  <Bar dataKey="count" name="Ideas" fill="#16A34A" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface LocalInsights {
  mode: 'local_rule_based';
  creditsConsumed: number;
  summary: {
    pendingCount: number;
    overdueCount: number;
    todayEstimatedMinutes: number;
    activeHabitsCount: number;
    unreviewedIdeasCount: number;
  };
  topPriorities: Array<{id: string; title: string; priority: string; dueDate: string | null}>;
  conflicts: Array<{time: string; tasks: string[]}>;
  unreviewedIdeas: Array<{id: string; title: string}>;
  recommendations: string[];
}

interface GeminiFrameworkResult {
  id: string;
  mode: string;
  model: string;
  creditsConsumed: number;
  remainingCredits: number;
  result: {
    summary: string;
    actionSteps: Array<{title: string; estimatedMinutes?: number; priority?: string}>;
    validationQuestions: string[];
    disclaimer: string;
  };
}

const AI_OPERATIONS = [
  {value: 'task_breakdown', label: 'Task Breakdown', cost: 1},
  {value: 'daily_schedule', label: 'Daily Schedule Structure', cost: 1},
  {value: 'chat', label: 'Generic Planning Q&A', cost: 1},
  {value: 'idea_development', label: 'Idea Development Steps', cost: 2},
  {value: 'weekly_review', label: 'Weekly Review Framework', cost: 2},
  {value: 'project_roadmap', label: 'Project Roadmap Milestones', cost: 3},
  {value: 'research_assistance', label: 'Research Methodology Plan', cost: 5},
  {value: 'business_analysis', label: 'Business Validation Framework', cost: 5},
] as const;

export const AiAssistantPage: React.FC = () => {
  const {entitlement, bootstrapAuth, refreshWorkspaceData, showToast} = useAppStore();
  const [insights, setInsights] = useState<LocalInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(true);

  const [operationType, setOperationType] =
    useState<(typeof AI_OPERATIONS)[number]['value']>('idea_development');
  const [genericTopic, setGenericTopic] = useState('');
  const [generating, setGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResponse, setAiResponse] = useState<GeminiFrameworkResult | null>(null);

  const selectedOp = AI_OPERATIONS.find((o) => o.value === operationType) || AI_OPERATIONS[0];

  const loadLocalInsights = async () => {
    setLoadingInsights(true);
    try {
      const data = await apiFetch<LocalInsights>('/api/ai/local-insights');
      setInsights(data);
    } catch {
      // ignore offline
    } finally {
      setLoadingInsights(false);
    }
  };

  useEffect(() => {
    loadLocalInsights();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genericTopic.trim()) return;
    setGenerating(true);
    setAiError(null);

    try {
      const operationId = `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiFetch<GeminiFrameworkResult>('/api/ai/generate', {
        method: 'POST',
        body: JSON.stringify({
          operationType,
          genericTopic: genericTopic.trim(),
          operationId,
        }),
      });
      setAiResponse(res);
      await bootstrapAuth();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to run AI request.');
    } finally {
      setGenerating(false);
    }
  };

  const saveStepAsTask = async (step: {
    title: string;
    estimatedMinutes?: number;
    priority?: string;
  }) => {
    const validPriority =
      step.priority === 'critical' ||
      step.priority === 'high' ||
      step.priority === 'medium' ||
      step.priority === 'low'
        ? step.priority
        : 'medium';

    const {queued} = await createTaskOfflineFirst({
      title: step.title,
      priority: validPriority,
      estimatedMinutes: Math.max(5, Math.min(240, step.estimatedMinutes || 30)),
      dueDate: new Date().toISOString().slice(0, 10),
    });
    showToast(queued ? 'Action step saved offline · queued for sync' : 'Action step saved as task');
  };

  const saveAllToIdeaVault = async () => {
    if (!aiResponse) return;
    const {queued} = await createIdeaOfflineFirst({
      title: genericTopic.trim().slice(0, 80) || 'AI Planning Framework',
      rawText: aiResponse.result.summary,
      description: aiResponse.result.summary,
      implementationSteps: aiResponse.result.actionSteps.map((s) => s.title),
      researchNotes: aiResponse.result.validationQuestions.join('\n'),
      stage: 'Planning',
    });
    showToast(queued ? 'Framework saved offline · queued for sync' : 'Framework saved to Idea Vault');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-[#2563EB]" />
            <span>NexaDay AI Assistant</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Dual-mode intelligence: deterministic offline rule-based insights (0 credits) plus
            privacy-guarded Gemini generic frameworks.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] px-4 py-2 text-xs font-semibold tabular-nums">
          Credits Remaining: {entitlement?.aiCreditsBalance ?? 0} /{' '}
          {entitlement?.aiCreditsMonthlyAllowance ?? 10}
        </div>
      </div>

      {/* Mode A: Local Rule-Based Analysis */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-[#16A34A]" />
            <div>
              <h2 className="text-base font-bold">
                Mode A — Local Rule-Based Insights (0 Credits · 100% Private)
              </h2>
              <p className="text-xs text-slate-500">
                Analyzes your tasks, schedule conflicts, and unreviewed ideas locally without sending personal workspace records to any external AI.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadLocalInsights}
            className="text-xs font-semibold text-[#2563EB]"
          >
            Refresh
          </button>
        </div>

        {loadingInsights || !insights ? (
          <div className="text-xs text-slate-400 py-3">Analyzing local workspace state...</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Actionable Recommendations
              </div>
              {insights.recommendations.map((rec, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-xs flex items-start gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                  <span>{rec}</span>
                </div>
              ))}
              {insights.conflicts.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Time overlap at {insights.conflicts.map((c) => c.time).join(', ')}
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Suggested Top Priorities
              </div>
              {insights.topPriorities.length === 0 ? (
                <p className="text-xs text-slate-500">No pending tasks queued.</p>
              ) : (
                insights.topPriorities.map((t) => (
                  <div
                    key={t.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs"
                  >
                    <span className="font-medium truncate">{t.title}</span>
                    <span className="text-slate-400 capitalize shrink-0">
                      {t.priority} {t.dueDate ? `· ${t.dueDate}` : ''}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* Mode B: Privacy-Guarded Generic Gemini Planning */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-bold">
              Mode B — Privacy-Safe Generic Planning Assistant
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Describe a generic topic or goal. Personal contact details, private journals, and confidential notes are automatically filtered out and never transmitted to free-tier Gemini endpoints.
            </p>
          </div>
        </div>

        <form onSubmit={handleGenerate} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Operation Type</label>
              <select
                value={operationType}
                onChange={(e) =>
                  setOperationType(e.target.value as (typeof AI_OPERATIONS)[number]['value'])
                }
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
              >
                {AI_OPERATIONS.map((op) => (
                  <option key={op.value} value={op.value}>
                    {op.label} ({op.cost} credit{op.cost > 1 ? 's' : ''})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <div className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3.5 flex items-center justify-between text-xs">
                <span className="text-slate-500">Cost for this request</span>
                <span className="font-bold text-[#2563EB] tabular-nums">
                  {selectedOp.cost} AI credit{selectedOp.cost > 1 ? 's' : ''}
                </span>
              </div>
            </div>
          </div>

          <textarea
            rows={3}
            value={genericTopic}
            onChange={(e) => setGenericTopic(e.target.value)}
            placeholder="Example: Step-by-step MVP validation plan for a solar irrigation monitoring service for smallholder farms..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3.5 text-sm"
            required
          />

          {aiError && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300">
              {aiError}
            </div>
          )}

          <button
            type="submit"
            disabled={generating}
            className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60"
          >
            {generating ? 'Generating Framework...' : `Generate (${selectedOp.cost} credit${selectedOp.cost > 1 ? 's' : ''})`}
          </button>
        </form>

        {aiResponse && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-500 tabular-nums">
                Model: {aiResponse.model} · Used {aiResponse.creditsConsumed} credit(s) · Remaining{' '}
                {aiResponse.remainingCredits}
              </div>
              <button
                type="button"
                onClick={saveAllToIdeaVault}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101828] dark:bg-[#2563EB] text-white text-xs font-semibold"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>Save Plan to Idea Vault</span>
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 text-sm leading-relaxed">
              {aiResponse.result.summary}
            </div>

            {aiResponse.result.actionSteps.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Suggested Action Steps (Review & Save to Tasks)
                </div>
                {aiResponse.result.actionSteps.map((step, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold">{step.title}</div>
                      <div className="text-slate-400 tabular-nums">
                        {step.estimatedMinutes || 30}m · {step.priority || 'medium'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => saveStepAsTask(step)}
                      className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-400 font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Task</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {aiResponse.result.validationQuestions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Validation & Research Questions
                </div>
                <ul className="list-disc pl-5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                  {aiResponse.result.validationQuestions.map((q, idx) => (
                    <li key={idx}>{q}</li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-[11px] text-slate-400">{aiResponse.result.disclaimer}</p>
          </div>
        )}
      </section>
    </div>
  );
};
