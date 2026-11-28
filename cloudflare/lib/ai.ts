import {GoogleGenAI, Type} from '@google/genai';
import type {D1Database, Env} from '../types.ts';
import {getSystemSetting, trackAnalyticsEvent} from './db.ts';
import {
  finalizeAiCreditReservation,
  refundAiCreditReservation,
  reserveAiCredits,
} from './entitlements.ts';
import {cleanSecretValue, generateId} from './security.ts';

function getGeminiClient(env: Env): GoogleGenAI | null {
  const apiKey = cleanSecretValue(env.GEMINI_API_KEY);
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

export async function runLocalRuleBasedAnalysis(db: D1Database, userId: string) {
  const today = new Date().toISOString().slice(0, 10);

  const [tasksRes, ideasRes, habitsRes] = await Promise.all([
    db
      .prepare('SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL')
      .bind(userId)
      .all<{
        id: string;
        title: string;
        priority: string;
        status: string;
        due_date: string | null;
        scheduled_time: string | null;
        estimated_minutes: number;
      }>(),
    db
      .prepare('SELECT id, title, stage, updated_at FROM ideas WHERE user_id = ? AND deleted_at IS NULL')
      .bind(userId)
      .all<{id: string; title: string; stage: string; updated_at: string}>(),
    db
      .prepare(
        'SELECT id, title, completed_dates_json FROM habits WHERE user_id = ? AND deleted_at IS NULL AND is_archived = 0'
      )
      .bind(userId)
      .all<{id: string; title: string; completed_dates_json: string}>(),
  ]);

  const tasks = tasksRes.results;
  const ideas = ideasRes.results;
  const habits = habitsRes.results;

  const pendingTasks = tasks.filter(
    (t) => t.status === 'pending' || t.status === 'in_progress'
  );
  const overdueTasks = pendingTasks.filter((t) => t.due_date && t.due_date < today);
  const todayTasks = pendingTasks.filter((t) => t.due_date === today);
  const totalEstimatedMinsToday = todayTasks.reduce(
    (sum, t) => sum + (t.estimated_minutes || 30),
    0
  );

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

function passesUnpaidPrivacyGuard(topic: string): {ok: boolean; reason?: string} {
  const lower = topic.toLowerCase();
  const blockedPatterns = [
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
    /\b(?:\+?\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/,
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

export async function executeControlledGeminiOperation(
  db: D1Database,
  env: Env,
  params: {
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
  }
) {
  const aiEnabled = await getSystemSetting<boolean>(db, 'ai_enabled', true);
  const emergencyShutdown = await getSystemSetting<boolean>(db, 'ai_emergency_shutdown', false);
  if (!aiEnabled || emergencyShutdown) {
    throw new Error('AI assistant is temporarily disabled by system administration.');
  }

  const aiMode = await getSystemSetting<string>(db, 'ai_mode', 'free_gemini_generic');
  if (aiMode === 'offline_only') {
    throw new Error('External AI is currently set to Offline Rule-Based mode only.');
  }

  const privacy = passesUnpaidPrivacyGuard(params.genericTopic);
  if (!privacy.ok) {
    throw new Error(privacy.reason);
  }

  const userRow = await db
    .prepare('SELECT role FROM users WHERE id = ? LIMIT 1')
    .bind(params.userId)
    .first<{role: string}>();
  const adminBypass = Boolean(
    userRow &&
      (userRow.role === 'super_admin' ||
        userRow.role === 'billing_admin' ||
        userRow.role === 'content_admin' ||
        userRow.role === 'support_admin')
  );

  if (!adminBypass) {
    const dailyLimit = await getSystemSetting<number>(db, 'ai_daily_user_limit', 25);
    const dayStart = new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
    const todayRequests = await db
      .prepare(
        `SELECT COUNT(*) as cnt FROM ai_credit_ledger
         WHERE user_id = ? AND delta < 0 AND status = 'committed' AND created_at >= ?`
      )
      .bind(params.userId, dayStart)
      .first<{cnt: number}>();
    if ((todayRequests?.cnt ?? 0) >= dailyLimit) {
      throw new Error(`Daily AI request limit (${dailyLimit}) reached for today.`);
    }
  }

  const costs = await getSystemSetting<Record<string, number>>(db, 'ai_credit_costs', {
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

  const reservation = await reserveAiCredits(
    db,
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

  const ai = getGeminiClient(env);
  if (!ai) {
    await refundAiCreditReservation(db, reservation.ledgerId);
    throw new Error(
      'Gemini API key is not configured on the server. Use Offline Rule-Based Assistance or configure GEMINI_API_KEY.'
    );
  }

  const configuredModel = await getSystemSetting<string>(db, 'ai_model', 'gemini-4-hydrogen');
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
    await finalizeAiCreditReservation(db, reservation.ledgerId, totalTokens, 0);
    await trackAnalyticsEvent(db, 'ai_operation_completed', params.userId, {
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
    await refundAiCreditReservation(db, reservation.ledgerId);
    const msg = err instanceof Error ? err.message : 'Gemini service unavailable.';
    throw new Error(`AI generation failed (credits refunded): ${msg}`);
  }
}
