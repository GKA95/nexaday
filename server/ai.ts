import {GoogleGenAI, Type} from '@google/genai';
import {getDb, getSystemSetting, trackAnalyticsEvent} from './db.ts';
import {
  finalizeAiCreditReservation,
  refundAiCreditReservation,
  reserveAiCredits,
} from './entitlements.ts';
import {cleanSecretValue, generateId} from './security.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = cleanSecretValue(process.env.GEMINI_API_KEY);
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Mode A — Deterministic Local Rule-Based Intelligence (No API, Zero AI Credits).
 */
export function runLocalRuleBasedAnalysis(userId: string) {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);

  const tasks = db
    .prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL')
    .all(userId) as Array<{
    id: string;
    title: string;
    priority: string;
    status: string;
    due_date: string | null;
    scheduled_time: string | null;
    estimated_minutes: number;
  }>;

  const ideas = db
    .prepare('SELECT * FROM ideas WHERE user_id = ? AND deleted_at IS NULL')
    .all(userId) as Array<{id: string; title: string; stage: string; updated_at: string}>;

  const habits = db
    .prepare(
      'SELECT * FROM habits WHERE user_id = ? AND deleted_at IS NULL AND is_archived = 0'
    )
    .all(userId) as Array<{
    id: string;
    title: string;
    completed_dates_json: string;
  }>;

  const pendingTasks = tasks.filter(
    (t) => t.status === 'pending' || t.status === 'in_progress'
  );
  const overdueTasks = pendingTasks.filter((t) => t.due_date && t.due_date < today);
  const todayTasks = pendingTasks.filter((t) => t.due_date === today);
  const totalEstimatedMinsToday = todayTasks.reduce(
    (sum, t) => sum + (t.estimated_minutes || 30),
    0
  );

  // Detect overlapping scheduled times
  const timeBuckets = new Map<string, string[]>();
  for (const t of todayTasks) {
    if (t.scheduled_time) {
      const arr = timeBuckets.get(t.scheduled_time) || [];
      arr.push(t.title);
      timeBuckets.set(t.scheduled_time, arr);
    }
  }
  const conflicts = Array.from(timeBuckets.entries())
    .filter(([, list]) => list.length > 1)
    .map(([time, list]) => ({time, tasks: list}));

  // Priority ranking heuristic
  const weight: Record<string, number> = {critical: 4, high: 3, medium: 2, low: 1};
  const topPriorities = [...pendingTasks]
    .sort((a, b) => {
      const wa = weight[a.priority] || 1;
      const wb = weight[b.priority] || 1;
      if (wb !== wa) return wb - wa;
      if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date);
      return a.due_date ? -1 : 1;
    })
    .slice(0, 3)
    .map((t) => ({id: t.id, title: t.title, priority: t.priority, dueDate: t.due_date}));

  const unreviewedIdeas = ideas
    .filter((i) => i.stage === 'Captured')
    .slice(0, 5)
    .map((i) => ({id: i.id, title: i.title}));

  const recommendations: string[] = [];
  if (overdueTasks.length > 0) {
    recommendations.push(
      `You have ${overdueTasks.length} overdue task(s). Reschedule or batch them before adding new commitments.`
    );
  }
  if (totalEstimatedMinsToday > 420) {
    recommendations.push(
      `Today's scheduled workload (${Math.round(totalEstimatedMinsToday / 60)}h) exceeds 7 hours. Consider moving lower-priority tasks to tomorrow.`
    );
  }
  if (conflicts.length > 0) {
    recommendations.push(
      `Detected ${conflicts.length} scheduling time conflict(s) today. Adjust start times in the Daily Planner.`
    );
  }
  if (unreviewedIdeas.length > 0) {
    recommendations.push(
      `${unreviewedIdeas.length} captured idea(s) are waiting in your Idea Inbox for evaluation.`
    );
  }
  if (recommendations.length === 0 && pendingTasks.length === 0) {
    recommendations.push(
      'Your task queue is clear. Capture a new idea or pick a starter template to plan your next sprint.'
    );
  }

  return {
    mode: 'local_rule_based' as const,
    creditsConsumed: 0,
    summary: {
      pendingCount: pendingTasks.length,
      overdueCount: overdueTasks.length,
      todayEstimatedMinutes: totalEstimatedMinsToday,
      activeHabitsCount: habits.length,
      unreviewedIdeasCount: unreviewedIdeas.length,
    },
    topPriorities,
    conflicts,
    unreviewedIdeas,
    recommendations,
  };
}

/**
 * Privacy guard for unpaid Mode B (Free Gemini API):
 * Blocks private PII, confidential notes/journals, or explicit privacy-flagged payloads.
 */
function passesUnpaidPrivacyGuard(topic: string): {ok: boolean; reason?: string} {
  const lower = topic.toLowerCase();
  const blockedPatterns = [
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i, // emails
    /\b(?:\+?\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/, // phone numbers
    /\b(password|cvv|bank pin|atm pin|pin code|secret_key|bank account|mobile money pin|ghana card|ssn)\b/i,
  ];
  for (const rx of blockedPatterns) {
    if (rx.test(topic)) {
      return {
        ok: false,
        reason:
          'Personal contact details or sensitive credentials cannot be transmitted to the free-tier Gemini API. Remove private information and try a generic planning prompt.',
      };
    }
  }
  if (lower.includes('my private journal') || lower.includes('confidential business')) {
    return {
      ok: false,
      reason:
        'Private journals and confidential records stay strictly offline on your device in free-tier mode.',
    };
  }
  return {ok: true};
}

export async function executeControlledGeminiOperation(params: {
  userId: string;
  operationType:
    | 'chat'
    | 'task_breakdown'
    | 'daily_schedule'
    | 'idea_development'
    | 'weekly_review'
    | 'project_roadmap'
    | 'research_assistance'
    | 'business_analysis';
  genericTopic: string;
  operationId: string;
}) {
  const aiEnabled = getSystemSetting<boolean>('ai_enabled', true);
  const emergencyShutdown = getSystemSetting<boolean>('ai_emergency_shutdown', false);
  if (!aiEnabled || emergencyShutdown) {
    throw new Error('AI assistant is temporarily disabled by system administration.');
  }

  const aiMode = getSystemSetting<string>('ai_mode', 'free_gemini_generic');
  if (aiMode === 'offline_only') {
    throw new Error('External AI is currently set to Offline Rule-Based mode only.');
  }

  const privacy = passesUnpaidPrivacyGuard(params.genericTopic);
  if (!privacy.ok) {
    throw new Error(privacy.reason);
  }

  const db = getDb();
  const userRow = db
    .prepare('SELECT role FROM users WHERE id = ? LIMIT 1')
    .get(params.userId) as {role: string} | undefined;
  const adminBypass = Boolean(
    userRow &&
      (userRow.role === 'super_admin' ||
        userRow.role === 'billing_admin' ||
        userRow.role === 'content_admin' ||
        userRow.role === 'support_admin')
  );

  if (!adminBypass) {
    const dailyLimit = getSystemSetting<number>('ai_daily_user_limit', 25);
    const dayStart = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    const todayRequests = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM ai_credit_ledger
         WHERE user_id = ? AND delta < 0 AND status = 'committed' AND created_at >= ?`
      )
      .get(params.userId, dayStart) as {cnt: number};
    if (todayRequests.cnt >= dailyLimit) {
      throw new Error(`Daily AI request limit (${dailyLimit}) reached for today.`);
    }
  }

  const costs = getSystemSetting<Record<string, number>>('ai_credit_costs', {
    chat: 1,
    task_breakdown: 1,
    daily_schedule: 1,
    idea_development: 2,
    weekly_review: 2,
    project_roadmap: 3,
    research_assistance: 5,
    business_analysis: 5,
  });
  const cost = costs[params.operationType] ?? 1;

  const reservation = reserveAiCredits(
    params.userId,
    cost,
    params.operationId,
    params.operationType,
    {isAdmin: adminBypass}
  );
  if (!reservation.ok || !reservation.ledgerId) {
    throw new Error(
      `Insufficient AI credits (requires ${cost}, available ${reservation.balance}).`
    );
  }

  const ai = getGeminiClient();
  if (!ai) {
    refundAiCreditReservation(reservation.ledgerId);
    throw new Error(
      'Gemini API key is not configured on the server. Use Offline Rule-Based Assistance or configure GEMINI_API_KEY.'
    );
  }

  const configuredModel = getSystemSetting<string>('ai_model', 'gemini-4-hydrogen');
  // Restrict unpaid usage to permitted free-tier models
  const allowedFreeModels = new Set(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
  const model = allowedFreeModels.has(configuredModel)
    ? configuredModel
    : 'gemini-4-hydrogen';

  const systemInstruction =
    params.operationType === 'idea_development'
      ? `You are NexaDay AI helping the user elaborate and structure a raw idea into an actionable blueprint.
Provide:
- suggestedTitle: crisp concise title
- summary: comprehensive, practical elaboration of the idea
- problemIdentified: clear statement of the problem being solved
- proposedSolution: concrete solution & value proposition
- targetAudience: primary users or beneficiaries
- challenges: key risks, constraints, or challenges to plan for
- actionSteps: 4-7 concrete sequential implementation steps
- validationQuestions: 3-5 realistic validation questions
Never fabricate citations or guaranteed revenue figures. Keep it realistic and actionable.`
      : `You are NexaDay AI operating in privacy-preserving generic planning mode.
Provide clear, structured, realistic productivity, study, research methodology, or business validation frameworks for the generic topic supplied.
Never fabricate academic citations, DOIs, competitor metrics, or guaranteed revenue figures. Distinguish assumptions clearly.
Keep responses concise and actionable.`;

  try {
    const response = await ai.models.generateContent({
      model,
      contents: `Operation: ${params.operationType}\nGeneric Topic: ${params.genericTopic.slice(0, 1500)}`,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedTitle: {type: Type.STRING},
            summary: {type: Type.STRING},
            problemIdentified: {type: Type.STRING},
            proposedSolution: {type: Type.STRING},
            targetAudience: {type: Type.STRING},
            challenges: {type: Type.STRING},
            actionSteps: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: {type: Type.STRING},
                  estimatedMinutes: {type: Type.INTEGER},
                  priority: {type: Type.STRING},
                },
              },
            },
            validationQuestions: {
              type: Type.ARRAY,
              items: {type: Type.STRING},
            },
            disclaimer: {type: Type.STRING},
          },
        },
      },
    });

    const rawText = (response.text ?? '{}')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    let parsed: {
      suggestedTitle?: string;
      summary?: string;
      problemIdentified?: string;
      proposedSolution?: string;
      targetAudience?: string;
      challenges?: string;
      actionSteps?: Array<{title: string; estimatedMinutes?: number; priority?: string}>;
      validationQuestions?: string[];
      disclaimer?: string;
    };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = {summary: rawText, actionSteps: [], validationQuestions: []};
    }

    const totalTokens = response.usageMetadata?.totalTokenCount ?? 0;
    finalizeAiCreditReservation(reservation.ledgerId, totalTokens, 0);
    trackAnalyticsEvent('ai_operation_completed', params.userId, {
      operationType: params.operationType,
      model,
      cost,
    });

    return {
      id: generateId('aires'),
      mode: 'free_gemini_generic' as const,
      model,
      creditsConsumed: cost,
      remainingCredits: reservation.balance,
      result: {
        suggestedTitle: parsed.suggestedTitle || '',
        summary: parsed.summary || 'Framework generated.',
        problemIdentified: parsed.problemIdentified || '',
        proposedSolution: parsed.proposedSolution || '',
        targetAudience: parsed.targetAudience || '',
        challenges: parsed.challenges || '',
        actionSteps: Array.isArray(parsed.actionSteps) ? parsed.actionSteps.slice(0, 10) : [],
        validationQuestions: Array.isArray(parsed.validationQuestions)
          ? parsed.validationQuestions.slice(0, 8)
          : [],
        disclaimer:
          parsed.disclaimer ||
          'Generated in privacy-safe generic planning mode. Review before saving to your workspace.',
      },
    };
  } catch (err) {
    refundAiCreditReservation(reservation.ledgerId);
    const msg = err instanceof Error ? err.message : 'Gemini service unavailable.';
    throw new Error(`AI generation failed (credits refunded): ${msg}`);
  }
}
