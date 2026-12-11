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
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Lightbulb,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  WifiOff,
} from 'lucide-react';
import {apiFetch, getMemoryAuthToken} from '../../lib/api';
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

    const catMap = new Map<string, number>();
    for (const idea of ideas) {
      catMap.set(idea.category, (catMap.get(idea.category) || 0) + 1);
    }
    const ideasByCategory = Array.from(catMap.entries()).map(([name, value]) => ({
      name,
      value,
    }));

    const stageMap = new Map<string, number>();
    for (const idea of ideas) {
      stageMap.set(idea.stage, (stageMap.get(idea.stage) || 0) + 1);
    }
    const ideasByStage = Array.from(stageMap.entries()).map(([stage, count]) => ({
      stage,
      count,
    }));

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
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 ${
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

interface AiStatusPayload {
  aiEnabled: boolean;
  emergencyShutdown: boolean;
  aiMode: string;
  aiFreeOnly: boolean;
  trialAllowed: boolean;
  creditBalance: number;
  ageVerifiedForAi: boolean;
  aiConsentGranted: boolean;
  featureRoutes: Array<{
    operationType: string;
    preferredProviderId: string | null;
    preferredModelId: string | null;
    allowFallback: boolean;
    maxOutputTokens: number;
    creditCost: number;
  }>;
  providers: Array<{
    id: string;
    displayName: string;
    isEnabled: boolean;
    isConfigured: boolean;
    effectiveStatus: string;
    routingPriority: number;
    privacyApprovedForPersonal: boolean;
  }>;
}

interface AiConversation {
  id: string;
  title: string;
  operationType: string;
  allowWorkspaceContext: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AiStructuredActionStep {
  title: string;
  estimatedMinutes?: number;
  priority?: string;
}

interface AiMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  operationType: string;
  providerId: string | null;
  modelId: string | null;
  creditsUsed: number;
  isLocalFallback: boolean;
  disclosure?: string;
  structured?: {
    suggestedTitle?: string;
    summary?: string;
    actionSteps?: string[];
    validationQuestions?: string[];
    disclaimer?: string;
    structuredData?: {actionStepObjects?: AiStructuredActionStep[]};
  } | null;
  createdAt: string;
}

interface MultiLlmFrameworkResult {
  id: string;
  mode: string;
  providerId: string;
  model: string;
  isLocalFallback: boolean;
  fallbackUsed: boolean;
  creditsConsumed: number;
  remainingCredits: number;
  disclosure: string;
  privacyClassification: string;
  result: {
    suggestedTitle?: string;
    summary: string;
    problemIdentified?: string;
    proposedSolution?: string;
    targetAudience?: string;
    challenges?: string;
    actionSteps: AiStructuredActionStep[];
    validationQuestions: string[];
    disclaimer: string;
  };
}

const DEFAULT_AI_OPERATIONS = [
  {value: 'chat', label: 'AI Chat & Q&A', cost: 1},
  {value: 'task_breakdown', label: 'Task Breakdown', cost: 1},
  {value: 'daily_schedule', label: 'Daily Schedule Structure', cost: 1},
  {value: 'habit_recommendations', label: 'Habit Strategy', cost: 1},
  {value: 'productivity_summary', label: 'Productivity Summary', cost: 1},
  {value: 'idea_development', label: 'Idea Development Steps', cost: 2},
  {value: 'weekly_review', label: 'Weekly Review Framework', cost: 2},
  {value: 'goal_development', label: 'Goal Milestones Plan', cost: 2},
  {value: 'project_roadmap', label: 'Project Roadmap Milestones', cost: 3},
  {value: 'research_assistance', label: 'Research Methodology Plan', cost: 5},
  {value: 'business_analysis', label: 'Business Validation Framework', cost: 5},
] as const;

type OperationValue = (typeof DEFAULT_AI_OPERATIONS)[number]['value'];
type PrivacyOption =
  | 'generic_public'
  | 'non_confidential'
  | 'personal_productivity'
  | 'confidential_business'
  | 'private_academic';

const SUGGESTED_PROMPTS: Array<{label: string; prompt: string; op: OperationValue}> = [
  {
    label: 'Structure my deep work day',
    prompt: 'Create a focused 6-hour deep-work daily schedule with energy blocks and short recovery breaks.',
    op: 'daily_schedule',
  },
  {
    label: 'Break down a complex project',
    prompt: 'Break down launching an MVP SaaS product in 14 days into concrete daily tasks with time estimates.',
    op: 'task_breakdown',
  },
  {
    label: 'Weekly reflection & reset',
    prompt: 'Give me a practical Friday weekly review checklist to evaluate execution, bottlenecks, and next-week focus.',
    op: 'weekly_review',
  },
  {
    label: 'Validate a business concept',
    prompt: 'Outline a lean validation framework to test customer willingness to pay before writing production code.',
    op: 'business_analysis',
  },
];

function makeOperationId(prefix = 'op'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export const AiAssistantPage: React.FC = () => {
  const {entitlement, tasks, habits, ideas, setAiCreditsBalance, showToast} = useAppStore();

  const [activeTab, setActiveTab] = useState<'chat' | 'planner' | 'local'>('chat');
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Gateway & status
  const [aiStatus, setAiStatus] = useState<AiStatusPayload | null>(null);
  const [insights, setInsights] = useState<LocalInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(true);

  // Privacy & consent controls
  const [allowWorkspaceContext, setAllowWorkspaceContext] = useState(false);
  const [privacyClassification, setPrivacyClassification] =
    useState<PrivacyOption>('generic_public');
  const [savingConsent, setSavingConsent] = useState(false);

  // Conversation + Streaming Chat state
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessageItem[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamMeta, setStreamMeta] = useState<{
    providerId: string;
    modelId: string;
    isLocalFallback: boolean;
    disclosure: string;
  } | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleText, setEditingTitleText] = useState('');
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const messagesEndRef = React.useRef<HTMLDivElement | null>(null);

  // Structured Planner state
  const [operationType, setOperationType] = useState<OperationValue>('idea_development');
  const [preferredProvider, setPreferredProvider] = useState<
    '' | 'groq' | 'gemini' | 'cloudflare' | 'openrouter' | 'local'
  >('');
  const [genericTopic, setGenericTopic] = useState('');
  const [generating, setGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResponse, setAiResponse] = useState<MultiLlmFrameworkResult | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const operations = useMemo(() => {
    const routeMap = new Map(
      (aiStatus?.featureRoutes || []).map((r) => [r.operationType, r.creditCost])
    );
    return DEFAULT_AI_OPERATIONS.map((op) => ({
      ...op,
      cost: routeMap.get(op.value) ?? op.cost,
    }));
  }, [aiStatus]);

  const selectedOp = operations.find((o) => o.value === operationType) || operations[0];
  const chatOpCost = operations.find((o) => o.value === 'chat')?.cost ?? 1;

  const computeClientFallbackInsights = (): LocalInsights => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const pending = tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress');
    const overdue = pending.filter((t) => t.dueDate && t.dueDate < todayIso);
    const todayMins = pending
      .filter((t) => t.dueDate === todayIso)
      .reduce((s, t) => s + (t.estimatedMinutes || 30), 0);
    const unreviewed = ideas.filter((i) => i.stage === 'Captured').slice(0, 5);
    const recommendations: string[] = [];
    if (overdue.length > 0) {
      recommendations.push(
        `You have ${overdue.length} overdue task(s). Prioritize or reschedule them first.`
      );
    }
    if (pending.length > 0) {
      recommendations.push(
        `Focus on your top ${Math.min(3, pending.length)} pending task(s) before starting lower-impact work.`
      );
    } else {
      recommendations.push('No pending tasks queued. Capture your top 3 outcomes for today.');
    }
    if (unreviewed.length > 0) {
      recommendations.push(
        `${unreviewed.length} captured idea(s) await review in the Idea Vault.`
      );
    }
    return {
      mode: 'local_rule_based',
      creditsConsumed: 0,
      summary: {
        pendingCount: pending.length,
        overdueCount: overdue.length,
        todayEstimatedMinutes: todayMins,
        activeHabitsCount: habits.filter((h) => !h.isPaused).length,
        unreviewedIdeasCount: unreviewed.length,
      },
      topPriorities: pending.slice(0, 3).map((t) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        dueDate: t.dueDate,
      })),
      conflicts: [],
      unreviewedIdeas: unreviewed.map((i) => ({id: i.id, title: i.title})),
      recommendations,
    };
  };

  const loadGatewayStatusAndHistory = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setInsights(computeClientFallbackInsights());
      setLoadingInsights(false);
      return;
    }

    setLoadingInsights(true);
    try {
      const [statusData, localData, convData] = await Promise.all([
        apiFetch<AiStatusPayload>('/api/ai/status').catch(() => null),
        apiFetch<LocalInsights>('/api/ai/local-insights').catch(() => null),
        apiFetch<{conversations: AiConversation[]}>('/api/ai/conversations').catch(() => null),
      ]);

      if (statusData) {
        setAiStatus(statusData);
        setAllowWorkspaceContext(statusData.aiConsentGranted);
      }
      setInsights(localData || computeClientFallbackInsights());
      if (convData?.conversations) {
        setConversations(convData.conversations);
      }
    } finally {
      setLoadingInsights(false);
    }
  };

  const refreshGatewayMetaSilently = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const [statusData, convData] = await Promise.all([
      apiFetch<AiStatusPayload>('/api/ai/status').catch(() => null),
      apiFetch<{conversations: AiConversation[]}>('/api/ai/conversations').catch(() => null),
    ]);
    if (statusData) {
      setAiStatus(statusData);
      if (typeof statusData.creditBalance === 'number') {
        setAiCreditsBalance(statusData.creditBalance);
      }
    }
    if (convData?.conversations) {
      setConversations(convData.conversations);
    }
  };

  useEffect(() => {
    loadGatewayStatusAndHistory();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [messages.length, streaming]);

  const loadConversationMessages = async (convId: string) => {
    setActiveConversationId(convId);
    setChatError(null);
    try {
      const data = await apiFetch<{conversation: AiConversation; messages: AiMessageItem[]}>(
        `/api/ai/conversations/${convId}/messages`
      );
      setMessages(data.messages || []);
      setAllowWorkspaceContext(Boolean(data.conversation?.allowWorkspaceContext));
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Unable to load conversation.');
    }
  };

  const createNewConversation = async (title = 'New AI Session'): Promise<string | null> => {
    try {
      const res = await apiFetch<{conversation: AiConversation}>('/api/ai/conversations', {
        method: 'POST',
        body: JSON.stringify({
          title,
          operationType: 'chat',
          allowWorkspaceContext,
        }),
      });
      setConversations((prev) => [res.conversation, ...prev]);
      setActiveConversationId(res.conversation.id);
      setMessages([]);
      return res.conversation.id;
    } catch {
      return null;
    }
  };

  const renameConversation = async (convId: string) => {
    const clean = editingTitleText.trim();
    if (!clean) {
      setEditingTitleId(null);
      return;
    }
    try {
      await apiFetch(`/api/ai/conversations/${convId}`, {
        method: 'PATCH',
        body: JSON.stringify({title: clean}),
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? {...c, title: clean} : c))
      );
      setEditingTitleId(null);
    } catch {
      showToast('Unable to rename conversation');
    }
  };

  const deleteConversation = async (convId: string) => {
    const prevConversations = conversations;
    const wasActive = activeConversationId === convId;
    const prevMessages = messages;
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    if (wasActive) {
      setActiveConversationId(null);
      setMessages([]);
    }
    showToast('Conversation deleted');
    try {
      await apiFetch(`/api/ai/conversations/${convId}`, {method: 'DELETE'});
    } catch {
      setConversations(prevConversations);
      if (wasActive) {
        setActiveConversationId(convId);
        setMessages(prevMessages);
      }
      showToast('Unable to delete conversation');
    }
  };

  const handleToggleConsent = async (nextConsent: boolean) => {
    setSavingConsent(true);
    setAllowWorkspaceContext(nextConsent);
    try {
      await apiFetch('/api/ai/privacy-consent', {
        method: 'POST',
        body: JSON.stringify({aiConsentGranted: nextConsent}),
      });
      if (nextConsent && privacyClassification === 'generic_public') {
        setPrivacyClassification('personal_productivity');
      }
      if (!nextConsent && privacyClassification === 'personal_productivity') {
        setPrivacyClassification('generic_public');
      }
      showToast(
        nextConsent
          ? 'Workspace context enabled (journals & private notes remain excluded)'
          : 'Workspace context disabled'
      );
    } catch {
      setAllowWorkspaceContext(!nextConsent);
      showToast('Unable to update privacy preference');
    } finally {
      setSavingConsent(false);
    }
  };

  const handleVerifyAge = async () => {
    setSavingConsent(true);
    try {
      await apiFetch('/api/ai/privacy-consent', {
        method: 'POST',
        body: JSON.stringify({ageVerifiedForAi: true}),
      });
      setAiStatus((prev) => (prev ? {...prev, ageVerifiedForAi: true} : prev));
      showToast('Age eligibility confirmed for external providers');
    } catch {
      showToast('Unable to save eligibility confirmation');
    } finally {
      setSavingConsent(false);
    }
  };

  const stopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
  };

  const sendChatMessage = async (overrideText?: string, overrideOp: OperationValue = 'chat') => {
    const promptText = (overrideText ?? chatInput).trim();
    if (!promptText || streaming) return;

    if (!isOnline) {
      setChatError('You are offline. Switch to Local Workspace Insights (0 credits) while offline.');
      return;
    }

    setChatError(null);
    if (!overrideText) setChatInput('');

    let convId = activeConversationId;
    if (!convId) {
      convId = await createNewConversation(promptText.slice(0, 48));
    }

    const userMsg: AiMessageItem = {
      id: makeOperationId('usr'),
      role: 'user',
      content: promptText,
      operationType: overrideOp,
      providerId: null,
      modelId: null,
      creditsUsed: 0,
      isLocalFallback: false,
      createdAt: new Date().toISOString(),
    };

    const assistantDraftId = makeOperationId('ast');
    const historyForRequest = [...messages, userMsg]
      .slice(-12)
      .map((m) => ({role: m.role, content: m.content}));

    setMessages((prev) => [
      ...prev,
      userMsg,
      {
        id: assistantDraftId,
        role: 'assistant',
        content: '',
        operationType: overrideOp,
        providerId: null,
        modelId: null,
        creditsUsed: 0,
        isLocalFallback: false,
        createdAt: new Date().toISOString(),
      },
    ]);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStreaming(true);
    setStreamMeta(null);

    try {
      const headers = new Headers({
        'Content-Type': 'application/json',
        'X-Requested-With': 'NexaDay-SPA',
      });
      const token = getMemoryAuthToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);

      const res = await fetch('/api/ai/stream', {
        method: 'POST',
        headers,
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          operationId: makeOperationId('str'),
          operationType: overrideOp,
          genericTopic: promptText,
          messages: historyForRequest,
          conversationId: convId || undefined,
          privacyClassification,
          allowWorkspaceContext,
        }),
      });

      if (!res.ok || !res.body) {
        let msg = `Stream unavailable (${res.status})`;
        try {
          const errJson = (await res.json()) as {message?: string};
          if (errJson.message) msg = errJson.message;
        } catch {
          // ignore non-json error
        }
        throw new Error(msg);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, {stream: true});
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';

        for (const chunk of chunks) {
          const lines = chunk.split('\n');
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const rawJson = line.slice(6).trim();
            if (!rawJson) continue;
            const evt = JSON.parse(rawJson) as
              | {
                  type: 'meta';
                  providerId: string;
                  modelId: string;
                  isLocalFallback: boolean;
                  disclosure: string;
                }
              | {type: 'delta'; delta: string}
              | {
                  type: 'done';
                  providerId: string;
                  modelId: string;
                  isLocalFallback: boolean;
                  creditsCharged: number;
                  messageId?: string;
                }
              | {type: 'error'; message: string; refunded?: boolean};

            if (evt.type === 'meta') {
              setStreamMeta({
                providerId: evt.providerId,
                modelId: evt.modelId,
                isLocalFallback: evt.isLocalFallback,
                disclosure: evt.disclosure,
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantDraftId
                    ? {
                        ...m,
                        providerId: evt.providerId,
                        modelId: evt.modelId,
                        isLocalFallback: evt.isLocalFallback,
                        disclosure: evt.disclosure,
                      }
                    : m
                )
              );
            } else if (evt.type === 'delta') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantDraftId ? {...m, content: m.content + evt.delta} : m
                )
              );
            } else if (evt.type === 'done') {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantDraftId
                    ? {
                        ...m,
                        id: evt.messageId || m.id,
                        providerId: evt.providerId,
                        modelId: evt.modelId,
                        isLocalFallback: evt.isLocalFallback,
                        creditsUsed: evt.creditsCharged,
                      }
                    : m
                )
              );
            } else if (evt.type === 'error') {
              setChatError(
                `${evt.message}${evt.refunded ? ' Any reserved credits were automatically refunded.' : ''}`
              );
            }
          }
        }
      }

      await refreshGatewayMetaSilently();
    } catch (err) {
      if ((err as {name?: string})?.name !== 'AbortError') {
        setChatError(err instanceof Error ? err.message : 'Unable to stream AI response.');
        setMessages((prev) =>
          prev.filter((m) => !(m.id === assistantDraftId && !m.content.trim()))
        );
      }
    } finally {
      abortControllerRef.current = null;
      setStreaming(false);
    }
  };

  const regenerateLastPrompt = async () => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    await sendChatMessage(lastUser.content, (lastUser.operationType as OperationValue) || 'chat');
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
    } catch {
      showToast('Copy unavailable in this browser context');
    }
  };

  const handleGenerateStructured = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genericTopic.trim()) return;
    if (!isOnline) {
      setAiError('You are offline. Use Local Workspace Insights while offline.');
      return;
    }
    setGenerating(true);
    setAiError(null);

    try {
      const res = await apiFetch<MultiLlmFrameworkResult>('/api/ai/generate', {
        method: 'POST',
        body: JSON.stringify({
          operationType,
          genericTopic: genericTopic.trim(),
          operationId: makeOperationId('plan'),
          privacyClassification,
          allowWorkspaceContext,
          preferredProvider: preferredProvider || undefined,
        }),
      });
      setAiResponse(res);
      if (typeof res.remainingCredits === 'number') {
        setAiCreditsBalance(res.remainingCredits);
      }
      await refreshGatewayMetaSilently();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to process AI request.');
    } finally {
      setGenerating(false);
    }
  };

  const saveStepAsTask = async (step: AiStructuredActionStep) => {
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
      title:
        aiResponse.result.suggestedTitle ||
        genericTopic.trim().slice(0, 80) ||
        'AI Planning Framework',
      rawText: aiResponse.result.summary,
      description: aiResponse.result.summary,
      problemIdentified: aiResponse.result.problemIdentified || '',
      proposedSolution: aiResponse.result.proposedSolution || '',
      targetAudience: aiResponse.result.targetAudience || '',
      challenges: aiResponse.result.challenges || '',
      implementationSteps: aiResponse.result.actionSteps.map((s) => s.title),
      researchNotes: aiResponse.result.validationQuestions.join('\n'),
      stage: 'Planning',
    });
    showToast(
      queued ? 'Framework saved offline · queued for sync' : 'Framework saved to Idea Vault'
    );
  };

  const activeProvidersCount =
    aiStatus?.providers.filter((p) => p.isEnabled && p.effectiveStatus === 'available').length ?? 0;

  return (
    <div className="space-y-5">
      {/* Header & Credit Balance */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-[#2563EB]" />
            <span>NexaDay AI Assistant</span>
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Free-tier multi-LLM gateway (Groq → Gemini → Cloudflare AI → OpenRouter) with automatic
            fallback and local private intelligence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!isOnline && (
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
              <WifiOff className="w-3.5 h-3.5" />
              <span>Offline · Local Insights active</span>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] px-4 py-2 text-xs font-semibold tabular-nums">
            Credits: {aiStatus?.creditBalance ?? entitlement?.aiCreditsBalance ?? 0} /{' '}
            {entitlement?.aiCreditsMonthlyAllowance ?? 10}
            {aiStatus && (
              <span className="text-slate-400 font-normal">
                {' '}
                · {activeProvidersCount} providers ready
                {aiStatus.aiFreeOnly ? ' · Free-only lock' : ''}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Mode Switcher + Privacy Guardrails Strip */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 self-start">
          {(
            [
              ['chat', 'AI Chat & Streaming', MessageSquare],
              ['planner', 'Structured Planner', Sparkles],
              ['local', 'Local Insights (0 Credits)', Cpu],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                activeTab === id
                  ? 'bg-white dark:bg-[#101828] text-[#2563EB]'
                  : 'text-slate-600 dark:text-slate-300 hover:text-[#101828] dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={allowWorkspaceContext}
              disabled={savingConsent}
              onChange={(e) => handleToggleConsent(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Include sanitized tasks/habits/goals (journals excluded)</span>
          </label>

          <select
            aria-label="Data privacy classification"
            value={privacyClassification}
            onChange={(e) => setPrivacyClassification(e.target.value as PrivacyOption)}
            className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
          >
            <option value="generic_public">Data: Generic / Public</option>
            <option value="non_confidential">Data: Non-Confidential</option>
            <option value="personal_productivity">Data: Personal Productivity</option>
            <option value="confidential_business">Data: Confidential Business (Local)</option>
            <option value="private_academic">Data: Private Academic (Local)</option>
          </select>

          {aiStatus && !aiStatus.ageVerifiedForAi && (
            <button
              type="button"
              disabled={savingConsent}
              onClick={handleVerifyAge}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/30 whitespace-nowrap shrink-0"
            >
              Confirm 18+ AI Eligibility
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: STREAMING CHAT + CONVERSATION MANAGER */}
      {activeTab === 'chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Conversation History Sidebar */}
          <aside className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold">Saved Sessions</h2>
              <button
                type="button"
                onClick={() => {
                  setActiveConversationId(null);
                  setMessages([]);
                  setChatError(null);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Chat</span>
              </button>
            </div>

            {conversations.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                Start a prompt to create your first saved AI conversation.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
                {conversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`py-2.5 flex items-center justify-between gap-2 text-xs ${
                      activeConversationId === conv.id
                        ? 'text-[#2563EB] font-semibold'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {editingTitleId === conv.id ? (
                      <div className="flex items-center gap-1 flex-1 min-w-0">
                        <input
                          type="text"
                          value={editingTitleText}
                          onChange={(e) => setEditingTitleText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') renameConversation(conv.id);
                            if (e.key === 'Escape') setEditingTitleId(null);
                          }}
                          className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => renameConversation(conv.id)}
                          className="p-1 text-[#16A34A]"
                          aria-label="Save title"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => loadConversationMessages(conv.id)}
                        className="flex-1 min-w-0 text-left truncate hover:underline"
                      >
                        {conv.title}
                      </button>
                    )}
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTitleId(conv.id);
                          setEditingTitleText(conv.title);
                        }}
                        className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="Rename conversation"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteConversation(conv.id)}
                        className="p-1 text-slate-400 hover:text-red-600"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-xs font-semibold text-slate-500">Suggested Prompts</div>
              <div className="space-y-1.5">
                {SUGGESTED_PROMPTS.map((sp) => (
                  <button
                    key={sp.label}
                    type="button"
                    disabled={streaming}
                    onClick={() => sendChatMessage(sp.prompt, sp.op)}
                    className="w-full text-left px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#2563EB] text-xs text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    {sp.label}
                  </button>
                ))}
              </div>
            </div>
          </aside>

          {/* Chat Thread & Streaming Input */}
          <section className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] flex flex-col min-h-[540px]">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
                <span>
                  Automatic failover active ·{' '}
                  <span className="tabular-nums">{chatOpCost} credit/turn</span> (0 credits on Local
                  Intelligence)
                </span>
              </div>
              {streamMeta && (
                <span className="text-slate-500 tabular-nums">{streamMeta.disclosure}</span>
              )}
            </div>

            <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[460px]">
              {messages.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <p className="text-sm font-semibold">Ask NexaDay AI to plan, prioritize, or break down work</p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Private journals and personal notes are automatically excluded from external
                    free-tier requests. Sensitive inputs stay on NexaDay Local Intelligence.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`space-y-1.5 pb-4 border-b border-slate-100 dark:border-slate-800 last:border-b-0 ${
                      msg.role === 'user' ? 'text-right' : 'text-left'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>
                        {msg.role === 'user'
                          ? 'You'
                          : msg.providerId
                            ? `${msg.providerId} · ${msg.modelId || ''}${msg.isLocalFallback ? ' · Local (0 credits)' : ` · ${msg.creditsUsed} credit(s)`}`
                            : streaming
                              ? 'Streaming response...'
                              : 'NexaDay AI'}
                      </span>
                      {msg.role === 'assistant' && msg.content && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-[#2563EB]"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-[#16A34A]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                    <div
                      className={`inline-block max-w-full rounded-xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed text-left ${
                        msg.role === 'user'
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-slate-50 dark:bg-slate-900 text-[#101828] dark:text-slate-100 border border-slate-200/70 dark:border-slate-800'
                      }`}
                    >
                      {msg.content || (streaming ? 'Thinking...' : '')}
                    </div>
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>

            {chatError && (
              <div className="mx-5 mb-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300">
                {chatError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendChatMessage();
              }}
              className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
            >
              <textarea
                rows={2}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendChatMessage();
                  }
                }}
                placeholder="Ask a planning question, paste a task to break down, or outline an idea..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {messages.some((m) => m.role === 'user') && !streaming && (
                    <button
                      type="button"
                      onClick={regenerateLastPrompt}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:border-[#2563EB] whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Regenerate</span>
                    </button>
                  )}
                </div>

                {streaming ? (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    className="min-h-[40px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop Generating</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!chatInput.trim()}
                    className="min-h-[40px] px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send ({chatOpCost} credit)</span>
                  </button>
                )}
              </div>
            </form>
          </section>
        </div>
      )}

      {/* TAB 2: STRUCTURED PLANNER WITH WORKSPACE ACTION CARDS */}
      {activeTab === 'planner' && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#2563EB] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-bold">Structured Productivity & Idea Planner</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Generates validated task lists, schedules, roadmaps, and idea blueprints through
                NexaDay&apos;s Multi-LLM gateway. Confirm before saving steps to Tasks or Idea Vault.
              </p>
            </div>
          </div>

          <form onSubmit={handleGenerateStructured} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Operation Type</label>
                <select
                  value={operationType}
                  onChange={(e) => setOperationType(e.target.value as OperationValue)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                >
                  {operations.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label} ({op.cost} credit{op.cost > 1 ? 's' : ''})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Provider Routing</label>
                <select
                  value={preferredProvider}
                  onChange={(e) =>
                    setPreferredProvider(
                      e.target.value as '' | 'groq' | 'gemini' | 'cloudflare' | 'openrouter' | 'local'
                    )
                  }
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
                >
                  <option value="">Auto (Groq → Gemini → Cloudflare → OpenRouter → Local)</option>
                  <option value="groq">Prefer Groq</option>
                  <option value="gemini">Prefer Google Gemini</option>
                  <option value="cloudflare">Prefer Cloudflare Workers AI</option>
                  <option value="openrouter">Prefer OpenRouter Free</option>
                  <option value="local">Local Intelligence Only (0 credits)</option>
                </select>
              </div>

              <div className="flex items-end">
                <div className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3.5 flex items-center justify-between text-xs">
                  <span className="text-slate-500">Cost (0 if Local)</span>
                  <span className="font-bold text-[#2563EB] tabular-nums">
                    {preferredProvider === 'local' ? 0 : selectedOp.cost} AI credit
                    {selectedOp.cost > 1 && preferredProvider !== 'local' ? 's' : ''}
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
              className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60 whitespace-nowrap"
            >
              {generating
                ? 'Generating Framework...'
                : `Generate (${preferredProvider === 'local' ? 0 : selectedOp.cost} credit${
                    selectedOp.cost > 1 && preferredProvider !== 'local' ? 's' : ''
                  })`}
            </button>
          </form>

          {aiResponse && (
            <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-500 tabular-nums">
                  {aiResponse.providerId} · {aiResponse.model} · Used {aiResponse.creditsConsumed}{' '}
                  credit(s) · Remaining {aiResponse.remainingCredits}
                  {aiResponse.fallbackUsed ? ' · Fallback triggered' : ''}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyText('planner_summary', aiResponse.result.summary)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedId === 'planner_summary' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={saveAllToIdeaVault}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101828] dark:bg-[#2563EB] text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    <span>Save Plan to Idea Vault</span>
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-500">{aiResponse.disclosure}</div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 p-4 text-sm leading-relaxed">
                {aiResponse.result.summary}
              </div>

              {aiResponse.result.actionSteps.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-500">
                    Suggested Action Steps (Confirm to Add to Tasks)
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
                        className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-400 font-semibold whitespace-nowrap"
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
                  <div className="text-xs font-semibold text-slate-500">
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
      )}

      {/* TAB 3: LOCAL RULE-BASED INSIGHTS (0 CREDITS · WORKS OFFLINE) */}
      {activeTab === 'local' && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="w-5 h-5 text-[#16A34A]" />
              <div>
                <h2 className="text-base font-bold">
                  Local Rule-Based Insights (0 Credits · 100% Private)
                </h2>
                <p className="text-xs text-slate-500">
                  Analyzes your tasks, schedule conflicts, habits, and unreviewed ideas locally
                  without transmitting workspace data to external AI endpoints.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={loadGatewayStatusAndHistory}
              className="text-xs font-semibold text-[#2563EB] whitespace-nowrap shrink-0"
            >
              Refresh
            </button>
          </div>

          {loadingInsights || !insights ? (
            <div className="text-xs text-slate-400 py-3">Analyzing local workspace state...</div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-500">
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
                <div className="text-xs font-semibold text-slate-500">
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
                      <span className="text-slate-400 capitalize shrink-0 tabular-nums">
                        {t.priority} {t.dueDate ? `· ${t.dueDate}` : ''}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};

