import type {
  AiChatMessage,
  AiModelConfig,
  AiOperationType,
  AiWorkspaceSnapshot,
} from './types.ts';

const BASE_SYSTEM_IDENTITY = `You are NexaDay AI, the built-in productivity, planning, and idea execution assistant inside the NexaDay workspace.
Follow these strict rules:
1. Never claim to be ChatGPT, Claude, Gemini, Llama, Groq, or an external vendor; identify only as NexaDay AI.
2. Be practical, concise, structured, and realistic.
3. Never fabricate academic citations, DOIs, statistics, market metrics, competitor revenue, or guaranteed outcomes.
4. Clearly separate observed facts from planning assumptions or recommendations.
5. Respect user privacy and never ask for passwords, PINs, or payment credentials.`;

const STRUCTURED_OPERATIONS = new Set<AiOperationType>([
  'task_breakdown',
  'daily_schedule',
  'idea_development',
  'weekly_review',
  'project_roadmap',
  'research_assistance',
  'business_analysis',
  'goal_development',
  'habit_recommendations',
  'productivity_summary',
]);

export function isStructuredOperation(op: AiOperationType): boolean {
  return STRUCTURED_OPERATIONS.has(op);
}

const OPERATION_GUIDANCE: Record<AiOperationType, string> = {
  chat: `Respond in clear Markdown (headings, bullet points, or concise action items when helpful). Offer practical next steps tailored to the user's goal.`,
  task_breakdown: `Break the objective into 4-7 concrete, chronological subtasks with realistic estimatedMinutes and priority (critical, high, medium, low). Include practical blockers/risks in challenges and validation questions.`,
  daily_schedule: `Create a realistic time-blocked daily schedule with clear morning focus, midday execution, buffers, and shutdown steps. Put actionable steps with time estimates in actionSteps.`,
  idea_development: `Elaborate and structure the raw idea into an actionable blueprint: crisp suggestedTitle, practical summary, problemIdentified, proposedSolution, targetAudience, realistic challenges, 4-7 sequential actionSteps with estimatedMinutes and priority, and 3-5 validationQuestions.`,
  weekly_review: `Guide a structured weekly productivity reflection covering wins, stalled priorities, capacity adjustments, and top 3 focus actions for next week.`,
  project_roadmap: `Build a realistic phased project roadmap with milestones, key deliverables, risk mitigation in challenges, sequential actionSteps, and scope validationQuestions.`,
  research_assistance: `Provide a disciplined academic/topic research framework (research questions, methodology design, search strategy, evaluation rubric) without inventing citations or fake DOIs.`,
  business_analysis: `Provide a grounded business feasibility framework covering customer problem, value proposition, target segment, unit-economics assumptions to verify, key operational risks in challenges, concrete discovery actionSteps, and customer validationQuestions.`,
  goal_development: `Turn the goal into measurable milestones, weekly leading indicators, obstacle mitigation, and first concrete actionSteps.`,
  habit_recommendations: `Design sustainable habit loops with cue, tiny starter version, frequency target, friction reduction, and realistic actionSteps.`,
  productivity_summary: `Summarize execution priorities, workload balance, bottlenecks to watch, and crisp actionSteps for immediate momentum.`,
};

export function buildSystemPrompt(params: {
  operationType: AiOperationType;
  expectJson: boolean;
  workspaceContextSummary?: string;
}): string {
  const parts = [BASE_SYSTEM_IDENTITY, OPERATION_GUIDANCE[params.operationType]];

  if (params.expectJson) {
    parts.push(`Return ONLY a valid JSON object matching these keys (no markdown fences unless impossible):
{
  "suggestedTitle": "string",
  "summary": "string",
  "problemIdentified": "string",
  "proposedSolution": "string",
  "targetAudience": "string",
  "challenges": ["string"],
  "actionSteps": [{"title": "string", "estimatedMinutes": 30, "priority": "medium"}],
  "validationQuestions": ["string"],
  "disclaimer": "string"
}`);
  }

  if (params.workspaceContextSummary) {
    parts.push(
      `User-authorized sanitized workspace context (journals & private notes strictly excluded):\n${params.workspaceContextSummary}`
    );
  }

  return parts.join('\n\n');
}

export function formatWorkspaceSnapshotForPrompt(snapshot: AiWorkspaceSnapshot): string {
  const pendingTasks = snapshot.tasks
    .filter((t) => t.status === 'pending' || t.status === 'in_progress')
    .slice(0, 10)
    .map(
      (t) =>
        `- [${t.priority}] ${t.title.slice(0, 90)} (${t.estimatedMinutes}m${t.dueDate ? `, due ${t.dueDate}` : ''})`
    );

  const habits = snapshot.habits
    .filter((h) => !h.isPaused)
    .slice(0, 8)
    .map((h) => `- ${h.title.slice(0, 70)} (${h.completedCount7d}/${h.weeklyTarget} in 7d)`);

  const goals = snapshot.goals
    .slice(0, 6)
    .map(
      (g) =>
        `- ${g.title.slice(0, 80)}: ${g.numericCurrent}/${g.numericTarget} ${g.unitLabel}${g.targetDate ? ` (target ${g.targetDate})` : ''}`
    );

  return [
    `Active Projects: ${snapshot.activeProjectsCount} | Focus Minutes (7d): ${snapshot.focusMinutesLast7Days}`,
    pendingTasks.length > 0 ? `Top Pending Tasks:\n${pendingTasks.join('\n')}` : 'No pending tasks.',
    habits.length > 0 ? `Active Habits:\n${habits.join('\n')}` : '',
    goals.length > 0 ? `Active Goals:\n${goals.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function trimMessagesForModel(params: {
  topic: string;
  messages?: AiChatMessage[];
  model: AiModelConfig;
}): {userPrompt: string; messages: AiChatMessage[]} {
  // Approximate 4 chars per token; keep generous headroom below maxInputTokens
  const maxChars = Math.max(2000, Math.min(24000, params.model.maxInputTokens * 3));
  const cleanTopic = (params.topic || '').trim().slice(0, Math.min(4000, maxChars));
  const history = (params.messages || [])
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role,
      content: (m.content || '').trim().slice(0, 3000),
    }))
    .filter((m) => m.content.length > 0);

  const bounded: AiChatMessage[] = [];
  let charBudget = maxChars - cleanTopic.length;
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (entry.content.length > charBudget && bounded.length > 0) break;
    bounded.unshift(entry);
    charBudget -= entry.content.length;
  }

  if (cleanTopic && (bounded.length === 0 || bounded[bounded.length - 1].content !== cleanTopic)) {
    bounded.push({role: 'user', content: cleanTopic});
  }

  return {
    userPrompt: cleanTopic || bounded[bounded.length - 1]?.content || 'General productivity assistance',
    messages: bounded,
  };
}
