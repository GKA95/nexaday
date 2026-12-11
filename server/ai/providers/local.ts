import type {
  AiOperationType,
  AiProviderAdapter,
  AiProviderGenerateParams,
  AiProviderGenerateResult,
  AiProviderStreamChunk,
  AiRuntimeEnv,
  AiWorkspaceSnapshot,
} from '../types.ts';
import {estimateTokenCount} from './http-utils.ts';

export function buildLocalSnapshotInsights(snapshot: AiWorkspaceSnapshot) {
  const today = new Date().toISOString().slice(0, 10);
  const pendingTasks = snapshot.tasks.filter(
    (t) => t.status === 'pending' || t.status === 'in_progress'
  );
  const overdueTasks = pendingTasks.filter((t) => t.dueDate && t.dueDate < today);
  const todayTasks = pendingTasks.filter((t) => t.dueDate === today);
  const totalEstimatedMinsToday = todayTasks.reduce(
    (sum, t) => sum + (t.estimatedMinutes || 30),
    0
  );

  const timeBuckets = new Map<string, string[]>();
  for (const t of todayTasks) {
    if (t.scheduledTime) {
      const arr = timeBuckets.get(t.scheduledTime) || [];
      arr.push(t.title);
      timeBuckets.set(t.scheduledTime, arr);
    }
  }
  const conflicts = Array.from(timeBuckets.entries())
    .filter(([, list]) => list.length > 1)
    .map(([time, list]) => ({time, tasks: list}));

  const weight: Record<string, number> = {critical: 4, high: 3, medium: 2, low: 1};
  const topPriorities = [...pendingTasks]
    .sort((a, b) => {
      const wa = weight[a.priority] || 1;
      const wb = weight[b.priority] || 1;
      if (wb !== wa) return wb - wa;
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      return a.dueDate ? -1 : 1;
    })
    .slice(0, 5)
    .map((t) => ({id: t.id, title: t.title, priority: t.priority, dueDate: t.dueDate}));

  const habitConsistency = snapshot.habits.map((h) => ({
    title: h.title,
    ratePct:
      h.weeklyTarget > 0
        ? Math.min(100, Math.round((h.completedCount7d / h.weeklyTarget) * 100))
        : 0,
    completedCount7d: h.completedCount7d,
    weeklyTarget: h.weeklyTarget,
  }));

  const goalProgress = snapshot.goals.map((g) => ({
    title: g.title,
    progressPct:
      g.numericTarget > 0
        ? Math.min(100, Math.round((g.numericCurrent / g.numericTarget) * 100))
        : 0,
  }));

  const recommendations: string[] = [];
  if (overdueTasks.length > 0) {
    recommendations.push(
      `You have ${overdueTasks.length} overdue task(s). Triage or reschedule them before taking on new work.`
    );
  }
  if (totalEstimatedMinsToday > 420) {
    recommendations.push(
      `Today's planned workload (${Math.round(totalEstimatedMinsToday / 60)}h) exceeds 7 hours. Defer low-priority tasks.`
    );
  }
  if (conflicts.length > 0) {
    recommendations.push(
      `Detected ${conflicts.length} overlapping scheduled time slot(s) today.`
    );
  }
  const laggingHabit = habitConsistency.find((h) => h.ratePct < 50);
  if (laggingHabit) {
    recommendations.push(
      `Habit "${laggingHabit.title}" is at ${laggingHabit.ratePct}% of its 7-day target. Shrink it to a 5-minute starter version.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      pendingTasks.length > 0
        ? `Focus on "${topPriorities[0]?.title}" first while energy is highest.`
        : 'Your task queue is clear. Capture a new idea or review your active goals.'
    );
  }

  return {
    pendingCount: pendingTasks.length,
    overdueCount: overdueTasks.length,
    todayEstimatedMinutes: totalEstimatedMinsToday,
    conflicts,
    topPriorities,
    habitConsistency,
    goalProgress,
    recommendations,
  };
}

export function generateDeterministicLocalResponse(params: {
  operationType: AiOperationType;
  topic: string;
  expectJson: boolean;
  snapshot?: AiWorkspaceSnapshot;
}): string {
  const cleanTopic = (params.topic || 'Focused execution plan').trim().slice(0, 260);
  const shortTitle = cleanTopic.split(/[.!?\n]/)[0].slice(0, 64) || 'NexaDay Action Plan';
  const insights = params.snapshot ? buildLocalSnapshotInsights(params.snapshot) : null;

  const baseTemplates: Record<
    AiOperationType,
    {
      summary: string;
      problem: string;
      solution: string;
      audience: string;
      challenges: string[];
      steps: Array<{title: string; estimatedMinutes: number; priority: 'critical' | 'high' | 'medium' | 'low'}>;
      questions: string[];
    }
  > = {
    chat: {
      summary: insights
        ? `Offline Local Intelligence summary for "${shortTitle}": you have ${insights.pendingCount} pending task(s) (${insights.overdueCount} overdue) and ${insights.recommendations[0]}`
        : `Offline Local Intelligence plan for "${shortTitle}": start with a clear 25-minute definition sprint, break deliverables into 30–60 minute tasks, and schedule a focused time block before checking messages.`,
      problem: `Unstructured goals around "${shortTitle}" create context switching and delayed execution.`,
      solution: 'Apply deterministic Top-3 prioritization, 45-minute deep work blocks, and milestone verification.',
      audience: 'Self-directed builder / NexaDay user',
      challenges: ['Scope creep during initial sprint', 'Over-scheduling more than 6 hours of deep work per day'],
      steps: [
        {title: `Define exact finish line for ${shortTitle}`, estimatedMinutes: 20, priority: 'high'},
        {title: 'Execute first 45-minute distraction-free sprint', estimatedMinutes: 45, priority: 'critical'},
        {title: 'Review output and log next single action', estimatedMinutes: 15, priority: 'medium'},
      ],
      questions: ['What single deliverable moves this forward today?', 'What non-essential step can be deferred?'],
    },
    task_breakdown: {
      summary: `Deterministic task breakdown for "${shortTitle}" organized into sequential execution blocks.`,
      problem: `Large or ambiguous task ("${shortTitle}") causes friction at start time.`,
      solution: 'Split into scoped discovery, build, verification, and wrap-up subtasks under 60 minutes each.',
      audience: 'Task owner',
      challenges: ['Hidden dependencies between subtasks', 'Underestimating review and cleanup time'],
      steps: [
        {title: `Clarify acceptance criteria for ${shortTitle}`, estimatedMinutes: 15, priority: 'high'},
        {title: 'Gather reference files, inputs, and constraints', estimatedMinutes: 25, priority: 'medium'},
        {title: `Complete core work block #1: ${shortTitle}`, estimatedMinutes: 50, priority: 'critical'},
        {title: 'Test / proofread output against acceptance criteria', estimatedMinutes: 25, priority: 'high'},
        {title: 'Archive notes and update task status', estimatedMinutes: 10, priority: 'low'},
      ],
      questions: ['Which subtask has the highest blocker risk?', 'Can any two small subtasks be batched?'],
    },
    daily_schedule: {
      summary: insights
        ? `Deterministic schedule guidance: ${insights.todayEstimatedMinutes}m currently planned across today's tasks (${insights.conflicts.length} time conflicts detected).`
        : `Time-blocked daily blueprint for "${shortTitle}" protecting morning deep work and afternoon admin.`,
      problem: 'Reactive calendar fragmentation reduces deep focus output.',
      solution: 'Anchor 90-minute morning focus, midday execution block, and 15-minute shutdown review.',
      audience: 'Daily planner user',
      challenges: ['Back-to-back tasks without transition buffers', 'Overrunning 7 hours of committed work'],
      steps: [
        {title: '08:30–09:00 Morning triage & Top-3 priority lock', estimatedMinutes: 30, priority: 'high'},
        {title: `09:00–10:30 Deep Focus Block #1 (${shortTitle})`, estimatedMinutes: 90, priority: 'critical'},
        {title: '11:00–12:00 Secondary execution & follow-ups', estimatedMinutes: 60, priority: 'high'},
        {title: '14:00–15:00 Collaborative review & admin batch', estimatedMinutes: 60, priority: 'medium'},
        {title: '16:30–16:45 Evening shutdown & tomorrow prep', estimatedMinutes: 15, priority: 'medium'},
      ],
      questions: ['When is your highest uninterrupted focus window?', 'Which commitments can move if a block overruns?'],
    },
    idea_development: {
      summary: `Structured offline concept blueprint for "${shortTitle}". Defines problem framing, initial solution hypothesis, risks, and validation sprints without external AI.`,
      problem: `Users experience recurring friction or wasted effort when handling ${shortTitle}.`,
      solution: `Deliver a focused, lightweight workflow for ${shortTitle} with rapid value in the first session.`,
      audience: 'Early adopters feeling this workflow pain daily',
      challenges: [
        'Proving willingness to adopt before building complex features',
        'Keeping initial MVP scope small enough to ship in 2 weeks',
      ],
      steps: [
        {title: 'Write a 1-page problem & user persona brief', estimatedMinutes: 35, priority: 'high'},
        {title: 'Interview 5 target users about their current workaround', estimatedMinutes: 60, priority: 'critical'},
        {title: 'Sketch the 3-screen minimum viable workflow', estimatedMinutes: 45, priority: 'high'},
        {title: 'Build clickable prototype or concierge pilot', estimatedMinutes: 120, priority: 'high'},
        {title: 'Review pilot feedback and decide Go / Iterate', estimatedMinutes: 30, priority: 'medium'},
      ],
      questions: [
        'How are target users solving this problem today without your solution?',
        'What is the smallest test that would prove or disprove demand this week?',
        'What single metric defines success for the first 10 users?',
      ],
    },
    weekly_review: {
      summary: insights
        ? `Weekly Local Review: ${insights.pendingCount} open tasks, ${insights.overdueCount} overdue, ${insights.habitConsistency.length} tracked habits, ${insights.goalProgress.length} active goals.`
        : `Weekly review framework for "${shortTitle}" covering completed wins, stalled commitments, and next week's top priorities.`,
      problem: 'Weeks blur together without an intentional reset and workload rebalance.',
      solution: 'Audit completed deliverables, prune low-value carryover tasks, and lock next week’s Top 3 outcomes.',
      audience: 'Weekly planner user',
      challenges: ['Carrying stale tasks week over week without re-scoping'],
      steps: [
        {title: 'Review completed tasks and log key wins', estimatedMinutes: 15, priority: 'medium'},
        {title: 'Reschedule or close overdue tasks older than 14 days', estimatedMinutes: 20, priority: 'high'},
        {title: 'Check habit consistency rates and adjust targets', estimatedMinutes: 10, priority: 'medium'},
        {title: 'Pick Top 3 milestone priorities for next week', estimatedMinutes: 15, priority: 'critical'},
      ],
      questions: ['Which activity gave the highest return on hours invested?', 'What commitment should you stop doing next week?'],
    },
    project_roadmap: {
      summary: `4-Phase deterministic project roadmap for "${shortTitle}": Discovery -> Architecture -> Build Sprint -> Launch & Review.`,
      problem: `Multi-week project "${shortTitle}" lacks sequenced milestones and risk checkpoints.`,
      solution: 'Break execution into weekly deliverable gates with explicit definition-of-done criteria.',
      audience: 'Project lead / builder',
      challenges: ['Unbounded scope growth mid-project', 'Late integration testing before deadline'],
      steps: [
        {title: 'Phase 1: Lock scope, constraints, and success metrics', estimatedMinutes: 45, priority: 'critical'},
        {title: 'Phase 2: Complete core implementation milestone #1', estimatedMinutes: 120, priority: 'high'},
        {title: 'Phase 3: Integration check and edge-case QA', estimatedMinutes: 60, priority: 'high'},
        {title: 'Phase 4: Release checklist, docs, and retrospective', estimatedMinutes: 45, priority: 'medium'},
      ],
      questions: ['What single dependency could delay Phase 2?', 'What can be cut from v1 without breaking the core goal?'],
    },
    research_assistance: {
      summary: `Methodology-first research outline for "${shortTitle}" (no fabricated citations or statistics).`,
      problem: `Research exploration on "${shortTitle}" needs clear scope, hypotheses, and source verification criteria.`,
      solution: 'Use structured research questions, primary-source search queries, and an evidence synthesis matrix.',
      audience: 'Researcher / student / analyst',
      challenges: ['Relying on unverified secondary summaries', 'Over-collecting papers without synthesis criteria'],
      steps: [
        {title: `Formulate 2–3 falsifiable research questions for ${shortTitle}`, estimatedMinutes: 30, priority: 'critical'},
        {title: 'Define inclusion criteria and primary scholarly/industry databases', estimatedMinutes: 25, priority: 'high'},
        {title: 'Synthesize 5–10 verified primary sources in a comparison table', estimatedMinutes: 90, priority: 'high'},
        {title: 'Document methodology gaps and empirical next steps', estimatedMinutes: 35, priority: 'medium'},
      ],
      questions: ['Which primary data sources can independently verify your thesis?', 'What counter-arguments must the analysis address?'],
    },
    business_analysis: {
      summary: `Grounded offline business validation canvas for "${shortTitle}" focused on customer discovery and conservative unit economics.`,
      problem: `Business assumptions around "${shortTitle}" must be tested with real customer evidence before heavy spend.`,
      solution: 'Validate customer willingness to pay, acquisition channels, and delivery cost per unit through small experiments.',
      audience: 'Founder / operator',
      challenges: ['Optimistic conversion assumptions', 'Underestimating customer support and distribution costs'],
      steps: [
        {title: 'Define customer segment, pain severity, and current alternatives', estimatedMinutes: 35, priority: 'critical'},
        {title: 'Draft conservative pricing & cost-per-customer assumption sheet', estimatedMinutes: 40, priority: 'high'},
        {title: 'Run 5–10 customer discovery conversations or pre-order test', estimatedMinutes: 90, priority: 'critical'},
        {title: 'Measure activation & retention blockers from pilot cohort', estimatedMinutes: 45, priority: 'medium'},
      ],
      questions: ['What evidence proves customers will pay rather than politely compliment?', 'What is your realistic payback period on acquisition cost?'],
    },
    goal_development: {
      summary: insights?.goalProgress.length
        ? `Goal progression blueprint (${insights.goalProgress.length} active goals analyzed locally).`
        : `Milestone and leading-indicator plan for "${shortTitle}".`,
      problem: `Long-range goal "${shortTitle}" needs weekly measurable lead indicators.`,
      solution: 'Pair numeric milestone checkpoints with recurring weekly execution habits.',
      audience: 'Goal owner',
      challenges: ['Tracking lag metrics only instead of weekly input consistency'],
      steps: [
        {title: `Set numeric target and hard deadline for ${shortTitle}`, estimatedMinutes: 15, priority: 'high'},
        {title: 'Break target into 4 weekly milestone checkpoints', estimatedMinutes: 25, priority: 'high'},
        {title: 'Pair goal with a 3x/week supporting habit', estimatedMinutes: 15, priority: 'medium'},
      ],
      questions: ['What weekly output guarantees reaching the target on schedule?'],
    },
    habit_recommendations: {
      summary: insights?.habitConsistency.length
        ? `Local habit consistency check across ${insights.habitConsistency.length} active habit(s). Focus on tiny cues and friction removal.`
        : `Habit-loop design for "${shortTitle}" using cue, minimum viable version, and streak protection.`,
      problem: `Ambitious habit targets fail on low-energy days without a 2-minute fallback version.`,
      solution: 'Anchor each habit to an existing daily routine and define an easy minimum daily floor.',
      audience: 'Habit builder',
      challenges: ['All-or-nothing streak mindset after a single missed day'],
      steps: [
        {title: `Anchor "${shortTitle}" to an existing morning or evening cue`, estimatedMinutes: 10, priority: 'high'},
        {title: 'Define a 2-minute minimum version for busy days', estimatedMinutes: 10, priority: 'critical'},
        {title: 'Prepare workspace the night before to remove friction', estimatedMinutes: 10, priority: 'medium'},
      ],
      questions: ['When does this habit typically get skipped, and how can you shrink the friction?'],
    },
    productivity_summary: {
      summary: insights
        ? `Local Productivity Summary: ${insights.pendingCount} pending tasks, ${insights.overdueCount} overdue, ${insights.todayEstimatedMinutes}m planned today, ${insights.recommendations.join(' ')}`
        : `Local Productivity Summary for "${shortTitle}": prioritize highest-impact overdue or critical items first, cap daily deep work at 3–4 blocks, and evaluate captured ideas weekly.`,
      problem: 'Context switching and unreviewed backlogs reduce daily completion rate.',
      solution: 'Use NexaDay deterministic priority scoring and workload caps.',
      audience: 'Workspace user',
      challenges: ['Accumulating overdue commitments without rescheduling'],
      steps: [
        {title: 'Clear or reschedule top overdue priority first', estimatedMinutes: 30, priority: 'critical'},
        {title: 'Complete one 60-minute deep focus block before noon', estimatedMinutes: 60, priority: 'high'},
        {title: 'Triage new Idea Inbox entries at end of day', estimatedMinutes: 15, priority: 'medium'},
      ],
      questions: ['Which single task would make today a clear win?'],
    },
  };

  const tpl = baseTemplates[params.operationType] || baseTemplates.chat;

  if (!params.expectJson) {
    return [
      `### ${shortTitle}`,
      tpl.summary,
      '',
      '**Recommended Action Steps**',
      ...tpl.steps.map((s, i) => `${i + 1}. **${s.title}** (${s.estimatedMinutes}m · ${s.priority})`),
      '',
      `_Generated by NexaDay Local Intelligence (0 AI credits used; external AI providers unavailable or bypassed for privacy)._`,
    ].join('\n');
  }

  return JSON.stringify({
    suggestedTitle: shortTitle,
    summary: tpl.summary,
    problemIdentified: tpl.problem,
    proposedSolution: tpl.solution,
    targetAudience: tpl.audience,
    challenges: tpl.challenges,
    actionSteps: tpl.steps,
    validationQuestions: tpl.questions,
    disclaimer:
      'Generated locally by NexaDay Local Intelligence (0 AI credits consumed). Review before saving.',
  });
}

export const localAdapter: AiProviderAdapter = {
  providerId: 'local',

  isConfigured(): boolean {
    return true;
  },

  async generate(
    params: AiProviderGenerateParams,
    _env: AiRuntimeEnv = {}
  ): Promise<AiProviderGenerateResult> {
    const inferredOp =
      (params.model.featureTags.find((t) => t !== 'all') as AiOperationType | undefined) || 'chat';
    const text = generateDeterministicLocalResponse({
      operationType: inferredOp,
      topic: params.userPrompt,
      expectJson: params.expectJson,
    });
    return {
      text,
      inputTokens: estimateTokenCount(params.userPrompt),
      outputTokens: estimateTokenCount(text),
      neuronsUsed: 0,
      estimatedCostUsd: 0,
      isEstimatedUsage: true,
    };
  },

  async *generateStream(
    params: AiProviderGenerateParams,
    env: AiRuntimeEnv = {}
  ): AsyncGenerator<AiProviderStreamChunk, void, unknown> {
    const res = await this.generate(params, env);
    const chunks = res.text.split(/(\s+)/);
    for (let i = 0; i < chunks.length; i += 8) {
      if (params.signal?.aborted) break;
      yield {type: 'delta', delta: chunks.slice(i, i + 8).join('')};
    }
    yield {
      type: 'done',
      usage: {
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        neuronsUsed: 0,
        estimatedCostUsd: 0,
        isEstimatedUsage: true,
      },
    };
  },

  async checkHealth() {
    return {
      ok: true,
      latencyMs: 1,
      message: 'NexaDay Local Intelligence engine is always ready offline.',
    };
  },
};
