import {z} from 'zod';
import type {AppliedTemplateSnapshot, UserTemplateState} from '../../shared/types.ts';
import type {D1Database, RequestContext} from '../types.ts';
import {trackAnalyticsEvent} from '../lib/db.ts';
import {generateId, jsonResponse, sanitizeRichHtml} from '../lib/security.ts';

async function checkLimit(
  db: D1Database,
  table: 'projects' | 'goals' | 'habits',
  userId: string,
  limit: number
): Promise<boolean> {
  const extra = table === 'habits' ? 'AND is_archived = 0' : "AND status != 'archived'";
  const row = await db
    .prepare(
      `SELECT COUNT(*) as cnt FROM ${table} WHERE user_id = ? AND deleted_at IS NULL ${extra}`
    )
    .bind(userId)
    .first<{cnt: number}>();
  return (row?.cnt ?? 0) < limit;
}

const taskSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{4,64}$/).optional(),
  title: z.string().min(1).max(240),
  description: z.string().max(5000).optional().default(''),
  category: z.string().max(80).optional().default('General'),
  tags: z.array(z.string().max(40)).optional().default([]),
  priority: z.enum(['critical', 'high', 'medium', 'low']).optional().default('medium'),
  status: z
    .enum(['pending', 'in_progress', 'completed', 'postponed', 'cancelled', 'archived'])
    .optional()
    .default('pending'),
  startDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  scheduledTime: z.string().nullable().optional(),
  estimatedMinutes: z.number().int().min(0).max(1440).optional().default(0),
  actualMinutes: z.number().int().min(0).max(14400).optional().default(0),
  subtasks: z
    .array(z.object({id: z.string(), title: z.string(), completed: z.boolean()}))
    .optional()
    .default([]),
  dependencies: z.array(z.string()).optional().default([]),
  notes: z.string().max(5000).optional().default(''),
  linkedIdeaId: z.string().nullable().optional(),
  linkedProjectId: z.string().nullable().optional(),
  linkedGoalId: z.string().nullable().optional(),
  recurrenceRule: z.string().nullable().optional(),
  reminderAt: z.string().nullable().optional(),
  isTopPriority: z.boolean().optional().default(false),
});

const ideaSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{4,64}$/).optional(),
  title: z.string().max(240).optional(),
  rawText: z.string().min(1).max(15000),
  description: z.string().max(15000).optional().default(''),
  problemIdentified: z.string().max(5000).optional().default(''),
  proposedSolution: z.string().max(5000).optional().default(''),
  targetAudience: z.string().max(2000).optional().default(''),
  inspirationSource: z.string().max(1000).optional().default(''),
  category: z.string().max(100).optional().default('Other'),
  tags: z.array(z.string().max(40)).optional().default([]),
  stage: z.string().max(80).optional().default('Captured'),
  priority: z.enum(['critical', 'high', 'medium', 'low']).optional().default('medium'),
  importanceScore: z.number().int().min(1).max(5).optional().default(3),
  feasibilityScore: z.number().int().min(1).max(5).optional().default(3),
  uniquenessScore: z.number().int().min(1).max(5).optional().default(3),
  impactScore: z.number().int().min(1).max(5).optional().default(3),
  interestScore: z.number().int().min(1).max(5).optional().default(3),
  estimatedCost: z.string().max(300).optional().default(''),
  potentialRevenue: z.string().max(300).optional().default(''),
  requiredResources: z.string().max(2000).optional().default(''),
  challenges: z.string().max(2000).optional().default(''),
  researchNotes: z.string().max(10000).optional().default(''),
  referenceLinks: z.array(z.string().max(500)).optional().default([]),
  implementationSteps: z.array(z.string().max(500)).optional().default([]),
  relatedIdeaIds: z.array(z.string()).optional().default([]),
  isFavorite: z.boolean().optional().default(false),
  isPinned: z.boolean().optional().default(false),
});

const projectSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(5000).optional().default(''),
  objectives: z.string().max(3000).optional().default(''),
  startDate: z.string().nullable().optional(),
  deadline: z.string().nullable().optional(),
  priority: z.enum(['critical', 'high', 'medium', 'low']).optional().default('medium'),
  status: z
    .enum(['planning', 'active', 'on_hold', 'completed', 'archived'])
    .optional()
    .default('active'),
  milestones: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        dueDate: z.string().nullable().optional(),
        completed: z.boolean(),
      })
    )
    .optional()
    .default([]),
  deliverables: z.array(z.string()).optional().default([]),
  resources: z.string().max(3000).optional().default(''),
  notes: z.string().max(5000).optional().default(''),
  referenceLinks: z.array(z.string()).optional().default([]),
  linkedIdeaId: z.string().nullable().optional(),
  linkedGoalId: z.string().nullable().optional(),
});

const goalSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(3000).optional().default(''),
  category: z.string().max(80).optional().default('Personal Development'),
  timeframe: z
    .enum(['daily', 'weekly', 'monthly', 'quarterly', 'annual', 'custom'])
    .optional()
    .default('monthly'),
  targetDate: z.string().nullable().optional(),
  numericTarget: z.number().min(1).optional().default(100),
  numericCurrent: z.number().min(0).optional().default(0),
  unitLabel: z.string().max(30).optional().default('%'),
  milestones: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        dueDate: z.string().nullable().optional(),
        completed: z.boolean(),
      })
    )
    .optional()
    .default([]),
  status: z.enum(['active', 'completed', 'paused', 'archived']).optional().default('active'),
  linkedIdeaId: z.string().nullable().optional(),
});

const habitSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{4,64}$/).optional(),
  title: z.string().min(1).max(160),
  category: z.string().max(80).optional().default('Health & Focus'),
  scheduleType: z.enum(['daily', 'weekdays', 'weekly_target']).optional().default('daily'),
  scheduledDays: z.array(z.number().int().min(0).max(6)).optional().default([0, 1, 2, 3, 4, 5, 6]),
  weeklyTarget: z.number().int().min(1).max(7).optional().default(7),
  reminderTime: z.string().nullable().optional(),
  isPaused: z.boolean().optional().default(false),
  isArchived: z.boolean().optional().default(false),
  completedDates: z.array(z.string()).optional().default([]),
});

const noteSchema = z.object({
  title: z.string().min(1).max(200),
  contentHtml: z.string().max(40000).optional().default(''),
  category: z.string().max(80).optional().default('General'),
  tags: z.array(z.string()).optional().default([]),
  isPinned: z.boolean().optional().default(false),
  isFavorite: z.boolean().optional().default(false),
  linkedIdeaId: z.string().nullable().optional(),
  linkedProjectId: z.string().nullable().optional(),
  linkedTaskId: z.string().nullable().optional(),
  linkedGoalId: z.string().nullable().optional(),
});

const journalSchema = z.object({
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  period: z.enum(['morning', 'evening', 'daily']).optional().default('daily'),
  mood: z.string().max(40).optional().default(''),
  achievements: z.string().max(5000).optional().default(''),
  challenges: z.string().max(5000).optional().default(''),
  lessons: z.string().max(5000).optional().default(''),
  reflection: z.string().max(10000).optional().default(''),
});

const eventSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(3000).optional().default(''),
  location: z.string().max(300).optional().default(''),
  startAt: z.string(),
  endAt: z.string(),
  allDay: z.boolean().optional().default(false),
  category: z.string().max(80).optional().default('Schedule'),
  recurrenceRule: z.string().nullable().optional(),
  linkedTaskId: z.string().nullable().optional(),
  linkedProjectId: z.string().nullable().optional(),
  linkedIdeaId: z.string().nullable().optional(),
});

function deriveLocalIdeaTitle(rawText: string, explicitTitle?: string): string {
  if (explicitTitle && explicitTitle.trim()) return explicitTitle.trim();
  const firstLine = rawText.split(/\r?\n/)[0].trim();
  if (firstLine.length <= 64) return firstLine || 'Untitled Idea';
  return firstLine.slice(0, 61).trim() + '...';
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    return (await request.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function handleProductivityRoute(ctx: RequestContext): Promise<Response | null> {
  const {request, env, url} = ctx;
  const db = env.DB;
  const userId = ctx.user!.id;
  const method = request.method;
  const subPath = url.pathname.replace(/^\/api\/productivity/, '');

  // ---------- TASKS ----------
  if (subPath === '/tasks' && method === 'GET') {
    const rows = await db
      .prepare(
        'SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_top_priority DESC, due_date ASC, created_at DESC'
      )
      .bind(userId)
      .all();
    return jsonResponse({tasks: rows.results.map(mapTaskRow)});
  }

  if (subPath === '/tasks' && method === 'POST') {
    const body = await readJsonBody(request);
    const parsed = taskSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({error: 'INVALID_INPUT', issues: parsed.error.issues}, 400);
    }
    const d = parsed.data;
    const id = d.id || generateId('tsk');
    if (d.id) {
      const existing = await db
        .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
        .bind(id, userId)
        .first();
      if (existing) {
        return jsonResponse({task: mapTaskRow(existing)}, 200);
      }
    }
    const now = new Date().toISOString();
    const completedAt = d.status === 'completed' ? now : null;

    await db
      .prepare(
        `INSERT INTO tasks (
           id, user_id, title, description, category, tags_json, priority, status,
           start_date, due_date, scheduled_time, estimated_minutes, actual_minutes,
           subtasks_json, dependencies_json, notes, linked_idea_id, linked_project_id,
           linked_goal_id, recurrence_rule, reminder_at, is_top_priority, revision,
           created_at, updated_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.title.trim(),
        d.description,
        d.category,
        JSON.stringify(d.tags),
        d.priority,
        d.status,
        d.startDate ?? null,
        d.dueDate ?? null,
        d.scheduledTime ?? null,
        d.estimatedMinutes,
        d.actualMinutes,
        JSON.stringify(d.subtasks),
        JSON.stringify(d.dependencies),
        d.notes,
        d.linkedIdeaId ?? null,
        d.linkedProjectId ?? null,
        d.linkedGoalId ?? null,
        d.recurrenceRule ?? null,
        d.reminderAt ?? null,
        d.isTopPriority ? 1 : 0,
        now,
        now,
        completedAt
      )
      .run();

    await trackAnalyticsEvent(db, 'task_created', userId);
    const created = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
    return jsonResponse({task: mapTaskRow(created!)}, 201);
  }

  const taskIdMatch = subPath.match(/^\/tasks\/([^/]+)$/);
  if (taskIdMatch) {
    const id = decodeURIComponent(taskIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapTaskRow(existing);
      const body = await readJsonBody(request);
      const parsed = taskSchema.partial().safeParse(body);
      if (!parsed.success) {
        return jsonResponse({error: 'INVALID_INPUT', issues: parsed.error.issues}, 400);
      }
      const u = parsed.data;
      const now = new Date().toISOString();
      const nextStatus = u.status ?? current.status;
      const completedAt =
        nextStatus === 'completed'
          ? current.completedAt || now
          : u.status
            ? null
            : current.completedAt;

      await db
        .prepare(
          `UPDATE tasks SET
             title = ?, description = ?, category = ?, tags_json = ?, priority = ?, status = ?,
             start_date = ?, due_date = ?, scheduled_time = ?, estimated_minutes = ?, actual_minutes = ?,
             subtasks_json = ?, dependencies_json = ?, notes = ?, linked_idea_id = ?,
             linked_project_id = ?, linked_goal_id = ?, recurrence_rule = ?, reminder_at = ?,
             is_top_priority = ?, revision = revision + 1, updated_at = ?, completed_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.title !== undefined ? u.title.trim() : current.title,
          u.description ?? current.description,
          u.category ?? current.category,
          JSON.stringify(u.tags ?? current.tags),
          u.priority ?? current.priority,
          nextStatus,
          u.startDate !== undefined ? u.startDate : current.startDate,
          u.dueDate !== undefined ? u.dueDate : current.dueDate,
          u.scheduledTime !== undefined ? u.scheduledTime : current.scheduledTime,
          u.estimatedMinutes ?? current.estimatedMinutes,
          u.actualMinutes ?? current.actualMinutes,
          JSON.stringify(u.subtasks ?? current.subtasks),
          JSON.stringify(u.dependencies ?? current.dependencies),
          u.notes ?? current.notes,
          u.linkedIdeaId !== undefined ? u.linkedIdeaId : current.linkedIdeaId,
          u.linkedProjectId !== undefined ? u.linkedProjectId : current.linkedProjectId,
          u.linkedGoalId !== undefined ? u.linkedGoalId : current.linkedGoalId,
          u.recurrenceRule !== undefined ? u.recurrenceRule : current.recurrenceRule,
          u.reminderAt !== undefined ? u.reminderAt : current.reminderAt,
          u.isTopPriority !== undefined ? (u.isTopPriority ? 1 : 0) : current.isTopPriority ? 1 : 0,
          now,
          completedAt,
          id,
          userId
        )
        .run();

      if (
        nextStatus === 'completed' &&
        current.status !== 'completed' &&
        (u.recurrenceRule ?? current.recurrenceRule)
      ) {
        const rule = u.recurrenceRule ?? current.recurrenceRule!;
        const baseDate = current.dueDate ? new Date(current.dueDate) : new Date();
        const nextDate = new Date(baseDate);
        if (rule === 'daily') nextDate.setUTCDate(nextDate.getUTCDate() + 1);
        else if (rule === 'weekly') nextDate.setUTCDate(nextDate.getUTCDate() + 7);
        else if (rule === 'monthly') nextDate.setUTCMonth(nextDate.getUTCMonth() + 1);
        else nextDate.setUTCDate(nextDate.getUTCDate() + 1);

        const nextDue = nextDate.toISOString().slice(0, 10);
        const dup = await db
          .prepare(
            'SELECT id FROM tasks WHERE user_id = ? AND title = ? AND due_date = ? AND deleted_at IS NULL'
          )
          .bind(userId, current.title, nextDue)
          .first();
        if (!dup) {
          await db
            .prepare(
              `INSERT INTO tasks (
                 id, user_id, title, description, category, tags_json, priority, status,
                 due_date, scheduled_time, estimated_minutes, linked_project_id, linked_goal_id,
                 recurrence_rule, revision, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 1, ?, ?)`
            )
            .bind(
              generateId('tsk'),
              userId,
              current.title,
              current.description,
              current.category,
              JSON.stringify(current.tags),
              current.priority,
              nextDue,
              current.scheduledTime,
              current.estimatedMinutes,
              current.linkedProjectId,
              current.linkedGoalId,
              rule,
              now,
              now
            )
            .run();
        }
      }

      const updated = await db.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first();
      return jsonResponse({task: mapTaskRow(updated!)});
    }

    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE tasks SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- IDEAS ----------
  if (subPath === '/ideas' && method === 'GET') {
    const rows = await db
      .prepare(
        'SELECT * FROM ideas WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_pinned DESC, updated_at DESC'
      )
      .bind(userId)
      .all();
    return jsonResponse({ideas: rows.results.map(mapIdeaRow)});
  }

  if (subPath === '/ideas' && method === 'POST') {
    const body = await readJsonBody(request);
    const parsed = ideaSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({error: 'INVALID_INPUT', issues: parsed.error.issues}, 400);
    }
    const d = parsed.data;
    const id = d.id || generateId('idea');
    if (d.id) {
      const existing = await db
        .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ?')
        .bind(id, userId)
        .first();
      if (existing) {
        return jsonResponse({idea: mapIdeaRow(existing)}, 200);
      }
    }
    const now = new Date().toISOString();
    const title = deriveLocalIdeaTitle(d.rawText, d.title);

    await db
      .prepare(
        `INSERT INTO ideas (
           id, user_id, title, raw_text, description, problem_identified, proposed_solution,
           target_audience, inspiration_source, category, tags_json, stage, priority,
           importance_score, feasibility_score, uniqueness_score, impact_score, interest_score,
           estimated_cost, potential_revenue, required_resources, challenges, research_notes,
           reference_links_json, implementation_steps_json, related_idea_ids_json,
           is_favorite, is_pinned, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        title,
        d.rawText,
        d.description || d.rawText,
        d.problemIdentified,
        d.proposedSolution,
        d.targetAudience,
        d.inspirationSource,
        d.category,
        JSON.stringify(d.tags),
        d.stage,
        d.priority,
        d.importanceScore,
        d.feasibilityScore,
        d.uniquenessScore,
        d.impactScore,
        d.interestScore,
        d.estimatedCost,
        d.potentialRevenue,
        d.requiredResources,
        d.challenges,
        d.researchNotes,
        JSON.stringify(d.referenceLinks),
        JSON.stringify(d.implementationSteps),
        JSON.stringify(d.relatedIdeaIds),
        d.isFavorite ? 1 : 0,
        d.isPinned ? 1 : 0,
        now,
        now
      )
      .run();

    await trackAnalyticsEvent(db, 'idea_captured', userId, {category: d.category});
    const created = await db.prepare('SELECT * FROM ideas WHERE id = ?').bind(id).first();
    return jsonResponse({idea: mapIdeaRow(created!)}, 201);
  }

  const ideaConvertMatch = subPath.match(/^\/ideas\/([^/]+)\/convert$/);
  if (ideaConvertMatch && method === 'POST') {
    const id = decodeURIComponent(ideaConvertMatch[1]);
    const existing = await db
      .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .bind(id, userId)
      .first();
    if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
    const idea = mapIdeaRow(existing);
    const body = await readJsonBody(request);
    const target = z.enum(['project', 'task', 'goal', 'event']).safeParse(body?.target);
    if (!target.success) return jsonResponse({error: 'INVALID_TARGET'}, 400);

    const now = new Date().toISOString();
    if (target.data === 'project') {
      if (!(await checkLimit(db, 'projects', userId, ctx.entitlement!.projectLimit))) {
        return jsonResponse(
          {
            error: 'PLAN_LIMIT_REACHED',
            message: `Your plan allows up to ${ctx.entitlement!.projectLimit} active projects.`,
          },
          403
        );
      }
      const projectId = generateId('prj');
      const milestones = idea.implementationSteps.map((step: string) => ({
        id: generateId('ms'),
        title: step,
        dueDate: null,
        completed: false,
      }));
      const stmts = [
        db
          .prepare(
            `INSERT INTO projects (
               id, user_id, name, description, objectives, priority, status,
               milestones_json, resources, notes, reference_links_json, linked_idea_id,
               revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, 1, ?, ?)`
          )
          .bind(
            projectId,
            userId,
            idea.title,
            idea.description || idea.rawText,
            idea.proposedSolution || idea.problemIdentified,
            idea.priority,
            JSON.stringify(milestones),
            idea.requiredResources,
            idea.researchNotes,
            JSON.stringify(idea.referenceLinks),
            idea.id,
            now,
            now
          ),
        ...idea.implementationSteps.slice(0, 10).map((step: string) =>
          db
            .prepare(
              `INSERT INTO tasks (
                 id, user_id, title, category, priority, status, linked_idea_id, linked_project_id,
                 revision, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?)`
            )
            .bind(
              generateId('tsk'),
              userId,
              step,
              idea.category,
              idea.priority,
              idea.id,
              projectId,
              now,
              now
            )
        ),
        db
          .prepare(
            "UPDATE ideas SET stage = 'In Development', updated_at = ?, revision = revision + 1 WHERE id = ?"
          )
          .bind(now, idea.id),
      ];
      await db.batch(stmts);
      await trackAnalyticsEvent(db, 'project_created', userId, {fromIdeaId: idea.id});
      return jsonResponse({createdType: 'project', id: projectId}, 201);
    }

    if (target.data === 'task') {
      const taskId = generateId('tsk');
      await db
        .prepare(
          `INSERT INTO tasks (
             id, user_id, title, description, category, priority, status, due_date,
             linked_idea_id, revision, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?)`
        )
        .bind(
          taskId,
          userId,
          idea.title,
          idea.description || idea.rawText,
          idea.category,
          idea.priority,
          now.slice(0, 10),
          idea.id,
          now,
          now
        )
        .run();
      return jsonResponse({createdType: 'task', id: taskId}, 201);
    }

    if (target.data === 'goal') {
      if (!(await checkLimit(db, 'goals', userId, ctx.entitlement!.goalLimit))) {
        return jsonResponse(
          {
            error: 'PLAN_LIMIT_REACHED',
            message: `Your plan allows up to ${ctx.entitlement!.goalLimit} active goals.`,
          },
          403
        );
      }
      const goalId = generateId('gol');
      await db
        .prepare(
          `INSERT INTO goals (
             id, user_id, title, description, category, timeframe, status, linked_idea_id,
             revision, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'quarterly', 'active', ?, 1, ?, ?)`
        )
        .bind(
          goalId,
          userId,
          idea.title,
          idea.proposedSolution || idea.description || idea.rawText,
          idea.category,
          idea.id,
          now,
          now
        )
        .run();
      return jsonResponse({createdType: 'goal', id: goalId}, 201);
    }

    const eventId = generateId('evt');
    const startAt = new Date(Date.now() + 3600 * 1000).toISOString();
    const endAt = new Date(Date.now() + 7200 * 1000).toISOString();
    await db
      .prepare(
        `INSERT INTO calendar_events (
           id, user_id, title, description, start_at, end_at, category, linked_idea_id,
           revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        eventId,
        userId,
        `Work on: ${idea.title}`,
        idea.rawText,
        startAt,
        endAt,
        idea.category,
        idea.id,
        now,
        now
      )
      .run();
    return jsonResponse({createdType: 'event', id: eventId}, 201);
  }

  const ideaIdMatch = subPath.match(/^\/ideas\/([^/]+)$/);
  if (ideaIdMatch) {
    const id = decodeURIComponent(ideaIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapIdeaRow(existing);
      const body = await readJsonBody(request);
      const parsed = ideaSchema.partial().safeParse(body);
      if (!parsed.success) {
        return jsonResponse({error: 'INVALID_INPUT', issues: parsed.error.issues}, 400);
      }
      const u = parsed.data;
      const now = new Date().toISOString();
      await db
        .prepare(
          `UPDATE ideas SET
             title = ?, raw_text = ?, description = ?, problem_identified = ?, proposed_solution = ?,
             target_audience = ?, inspiration_source = ?, category = ?, tags_json = ?, stage = ?,
             priority = ?, importance_score = ?, feasibility_score = ?, uniqueness_score = ?,
             impact_score = ?, interest_score = ?, estimated_cost = ?, potential_revenue = ?,
             required_resources = ?, challenges = ?, research_notes = ?, reference_links_json = ?,
             implementation_steps_json = ?, related_idea_ids_json = ?, is_favorite = ?, is_pinned = ?,
             revision = revision + 1, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.title !== undefined ? u.title.trim() || current.title : current.title,
          u.rawText ?? current.rawText,
          u.description ?? current.description,
          u.problemIdentified ?? current.problemIdentified,
          u.proposedSolution ?? current.proposedSolution,
          u.targetAudience ?? current.targetAudience,
          u.inspirationSource ?? current.inspirationSource,
          u.category ?? current.category,
          JSON.stringify(u.tags ?? current.tags),
          u.stage ?? current.stage,
          u.priority ?? current.priority,
          u.importanceScore ?? current.importanceScore,
          u.feasibilityScore ?? current.feasibilityScore,
          u.uniquenessScore ?? current.uniquenessScore,
          u.impactScore ?? current.impactScore,
          u.interestScore ?? current.interestScore,
          u.estimatedCost ?? current.estimatedCost,
          u.potentialRevenue ?? current.potentialRevenue,
          u.requiredResources ?? current.requiredResources,
          u.challenges ?? current.challenges,
          u.researchNotes ?? current.researchNotes,
          JSON.stringify(u.referenceLinks ?? current.referenceLinks),
          JSON.stringify(u.implementationSteps ?? current.implementationSteps),
          JSON.stringify(u.relatedIdeaIds ?? current.relatedIdeaIds),
          u.isFavorite !== undefined ? (u.isFavorite ? 1 : 0) : current.isFavorite ? 1 : 0,
          u.isPinned !== undefined ? (u.isPinned ? 1 : 0) : current.isPinned ? 1 : 0,
          now,
          id,
          userId
        )
        .run();
      const updated = await db.prepare('SELECT * FROM ideas WHERE id = ?').bind(id).first();
      return jsonResponse({idea: mapIdeaRow(updated!)});
    }
    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE ideas SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- PROJECTS ----------
  if (subPath === '/projects' && method === 'GET') {
    const rows = await db
      .prepare('SELECT * FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC')
      .bind(userId)
      .all();
    return jsonResponse({projects: rows.results.map(mapProjectRow)});
  }

  if (subPath === '/projects' && method === 'POST') {
    if (!(await checkLimit(db, 'projects', userId, ctx.entitlement!.projectLimit))) {
      return jsonResponse(
        {
          error: 'PLAN_LIMIT_REACHED',
          message: `Your plan allows up to ${ctx.entitlement!.projectLimit} active projects.`,
        },
        403
      );
    }
    const body = await readJsonBody(request);
    const parsed = projectSchema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('prj');
    const now = new Date().toISOString();

    await db
      .prepare(
        `INSERT INTO projects (
           id, user_id, name, description, objectives, start_date, deadline, priority, status,
           milestones_json, deliverables_json, resources, notes, reference_links_json,
           linked_idea_id, linked_goal_id, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.name.trim(),
        d.description,
        d.objectives,
        d.startDate ?? null,
        d.deadline ?? null,
        d.priority,
        d.status,
        JSON.stringify(d.milestones),
        JSON.stringify(d.deliverables),
        d.resources,
        d.notes,
        JSON.stringify(d.referenceLinks),
        d.linkedIdeaId ?? null,
        d.linkedGoalId ?? null,
        now,
        now
      )
      .run();
    await trackAnalyticsEvent(db, 'project_created', userId);
    const created = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
    return jsonResponse({project: mapProjectRow(created!)}, 201);
  }

  const projectIdMatch = subPath.match(/^\/projects\/([^/]+)$/);
  if (projectIdMatch) {
    const id = decodeURIComponent(projectIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapProjectRow(existing);
      const body = await readJsonBody(request);
      const parsed = projectSchema.partial().safeParse(body);
      if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
      const u = parsed.data;
      const now = new Date().toISOString();

      await db
        .prepare(
          `UPDATE projects SET
             name = ?, description = ?, objectives = ?, start_date = ?, deadline = ?,
             priority = ?, status = ?, milestones_json = ?, deliverables_json = ?,
             resources = ?, notes = ?, reference_links_json = ?, linked_idea_id = ?,
             linked_goal_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.name !== undefined ? u.name.trim() : current.name,
          u.description ?? current.description,
          u.objectives ?? current.objectives,
          u.startDate !== undefined ? u.startDate : current.startDate,
          u.deadline !== undefined ? u.deadline : current.deadline,
          u.priority ?? current.priority,
          u.status ?? current.status,
          JSON.stringify(u.milestones ?? current.milestones),
          JSON.stringify(u.deliverables ?? current.deliverables),
          u.resources ?? current.resources,
          u.notes ?? current.notes,
          JSON.stringify(u.referenceLinks ?? current.referenceLinks),
          u.linkedIdeaId !== undefined ? u.linkedIdeaId : current.linkedIdeaId,
          u.linkedGoalId !== undefined ? u.linkedGoalId : current.linkedGoalId,
          now,
          id,
          userId
        )
        .run();
      const updated = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
      return jsonResponse({project: mapProjectRow(updated!)});
    }
    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE projects SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- GOALS ----------
  if (subPath === '/goals' && method === 'GET') {
    const rows = await db
      .prepare('SELECT * FROM goals WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC')
      .bind(userId)
      .all();
    return jsonResponse({goals: rows.results.map(mapGoalRow)});
  }

  if (subPath === '/goals' && method === 'POST') {
    if (!(await checkLimit(db, 'goals', userId, ctx.entitlement!.goalLimit))) {
      return jsonResponse(
        {
          error: 'PLAN_LIMIT_REACHED',
          message: `Your plan allows up to ${ctx.entitlement!.goalLimit} active goals.`,
        },
        403
      );
    }
    const body = await readJsonBody(request);
    const parsed = goalSchema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('gol');
    const now = new Date().toISOString();

    await db
      .prepare(
        `INSERT INTO goals (
           id, user_id, title, description, category, timeframe, target_date,
           numeric_target, numeric_current, unit_label, milestones_json, status,
           linked_idea_id, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.title.trim(),
        d.description,
        d.category,
        d.timeframe,
        d.targetDate ?? null,
        d.numericTarget,
        d.numericCurrent,
        d.unitLabel,
        JSON.stringify(d.milestones),
        d.status,
        d.linkedIdeaId ?? null,
        now,
        now
      )
      .run();
    const created = await db.prepare('SELECT * FROM goals WHERE id = ?').bind(id).first();
    return jsonResponse({goal: mapGoalRow(created!)}, 201);
  }

  const goalIdMatch = subPath.match(/^\/goals\/([^/]+)$/);
  if (goalIdMatch) {
    const id = decodeURIComponent(goalIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM goals WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapGoalRow(existing);
      const body = await readJsonBody(request);
      const parsed = goalSchema.partial().safeParse(body);
      if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
      const u = parsed.data;
      const now = new Date().toISOString();

      await db
        .prepare(
          `UPDATE goals SET
             title = ?, description = ?, category = ?, timeframe = ?, target_date = ?,
             numeric_target = ?, numeric_current = ?, unit_label = ?, milestones_json = ?,
             status = ?, linked_idea_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.title !== undefined ? u.title.trim() : current.title,
          u.description ?? current.description,
          u.category ?? current.category,
          u.timeframe ?? current.timeframe,
          u.targetDate !== undefined ? u.targetDate : current.targetDate,
          u.numericTarget ?? current.numericTarget,
          u.numericCurrent ?? current.numericCurrent,
          u.unitLabel ?? current.unitLabel,
          JSON.stringify(u.milestones ?? current.milestones),
          u.status ?? current.status,
          u.linkedIdeaId !== undefined ? u.linkedIdeaId : current.linkedIdeaId,
          now,
          id,
          userId
        )
        .run();
      const updated = await db.prepare('SELECT * FROM goals WHERE id = ?').bind(id).first();
      return jsonResponse({goal: mapGoalRow(updated!)});
    }
    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE goals SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- HABITS ----------
  if (subPath === '/habits' && method === 'GET') {
    const rows = await db
      .prepare('SELECT * FROM habits WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC')
      .bind(userId)
      .all();
    return jsonResponse({habits: rows.results.map(mapHabitRow)});
  }

  if (subPath === '/habits' && method === 'POST') {
    if (!(await checkLimit(db, 'habits', userId, ctx.entitlement!.habitLimit))) {
      return jsonResponse(
        {
          error: 'PLAN_LIMIT_REACHED',
          message: `Your plan allows up to ${ctx.entitlement!.habitLimit} active habits.`,
        },
        403
      );
    }
    const body = await readJsonBody(request);
    const parsed = habitSchema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = d.id || generateId('hab');
    if (d.id) {
      const existing = await db
        .prepare('SELECT * FROM habits WHERE id = ? AND user_id = ?')
        .bind(id, userId)
        .first();
      if (existing) {
        return jsonResponse({habit: mapHabitRow(existing)}, 200);
      }
    }
    const now = new Date().toISOString();

    await db
      .prepare(
        `INSERT INTO habits (
           id, user_id, title, category, schedule_type, scheduled_days_json,
           weekly_target, reminder_time, is_paused, is_archived, completed_dates_json,
           revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.title.trim(),
        d.category,
        d.scheduleType,
        JSON.stringify(d.scheduledDays),
        d.weeklyTarget,
        d.reminderTime ?? null,
        d.isPaused ? 1 : 0,
        d.isArchived ? 1 : 0,
        JSON.stringify(d.completedDates),
        now,
        now
      )
      .run();
    const created = await db.prepare('SELECT * FROM habits WHERE id = ?').bind(id).first();
    return jsonResponse({habit: mapHabitRow(created!)}, 201);
  }

  const habitIdMatch = subPath.match(/^\/habits\/([^/]+)$/);
  if (habitIdMatch) {
    const id = decodeURIComponent(habitIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM habits WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapHabitRow(existing);
      const body = await readJsonBody(request);
      const parsed = habitSchema.partial().safeParse(body);
      if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
      const u = parsed.data;
      const now = new Date().toISOString();
      const today = now.slice(0, 10);
      const dates = (u.completedDates ?? current.completedDates).filter((dt: string) => dt <= today);

      await db
        .prepare(
          `UPDATE habits SET
             title = ?, category = ?, schedule_type = ?, scheduled_days_json = ?,
             weekly_target = ?, reminder_time = ?, is_paused = ?, is_archived = ?,
             completed_dates_json = ?, revision = revision + 1, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.title !== undefined ? u.title.trim() : current.title,
          u.category ?? current.category,
          u.scheduleType ?? current.scheduleType,
          JSON.stringify(u.scheduledDays ?? current.scheduledDays),
          u.weeklyTarget ?? current.weeklyTarget,
          u.reminderTime !== undefined ? u.reminderTime : current.reminderTime,
          u.isPaused !== undefined ? (u.isPaused ? 1 : 0) : current.isPaused ? 1 : 0,
          u.isArchived !== undefined ? (u.isArchived ? 1 : 0) : current.isArchived ? 1 : 0,
          JSON.stringify(Array.from(new Set(dates)).sort()),
          now,
          id,
          userId
        )
        .run();
      const updated = await db.prepare('SELECT * FROM habits WHERE id = ?').bind(id).first();
      return jsonResponse({habit: mapHabitRow(updated!)});
    }
    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE habits SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- NOTES ----------
  if (subPath === '/notes' && method === 'GET') {
    const rows = await db
      .prepare(
        'SELECT * FROM notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_pinned DESC, updated_at DESC'
      )
      .bind(userId)
      .all();
    return jsonResponse({notes: rows.results.map(mapNoteRow)});
  }

  if (subPath === '/notes' && method === 'POST') {
    const body = await readJsonBody(request);
    const parsed = noteSchema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('nte');
    const now = new Date().toISOString();
    const safeHtml = sanitizeRichHtml(d.contentHtml);

    await db
      .prepare(
        `INSERT INTO notes (
           id, user_id, title, content_html, category, tags_json, is_pinned, is_favorite,
           linked_idea_id, linked_project_id, linked_task_id, linked_goal_id,
           revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.title.trim(),
        safeHtml,
        d.category,
        JSON.stringify(d.tags),
        d.isPinned ? 1 : 0,
        d.isFavorite ? 1 : 0,
        d.linkedIdeaId ?? null,
        d.linkedProjectId ?? null,
        d.linkedTaskId ?? null,
        d.linkedGoalId ?? null,
        now,
        now
      )
      .run();
    const created = await db.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first();
    return jsonResponse({note: mapNoteRow(created!)}, 201);
  }

  const noteIdMatch = subPath.match(/^\/notes\/([^/]+)$/);
  if (noteIdMatch) {
    const id = decodeURIComponent(noteIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM notes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapNoteRow(existing);
      const body = await readJsonBody(request);
      const parsed = noteSchema.partial().safeParse(body);
      if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
      const u = parsed.data;
      const now = new Date().toISOString();

      await db
        .prepare(
          `UPDATE notes SET
             title = ?, content_html = ?, category = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
             linked_idea_id = ?, linked_project_id = ?, linked_task_id = ?, linked_goal_id = ?,
             revision = revision + 1, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.title !== undefined ? u.title.trim() : current.title,
          u.contentHtml !== undefined ? sanitizeRichHtml(u.contentHtml) : current.contentHtml,
          u.category ?? current.category,
          JSON.stringify(u.tags ?? current.tags),
          u.isPinned !== undefined ? (u.isPinned ? 1 : 0) : current.isPinned ? 1 : 0,
          u.isFavorite !== undefined ? (u.isFavorite ? 1 : 0) : current.isFavorite ? 1 : 0,
          u.linkedIdeaId !== undefined ? u.linkedIdeaId : current.linkedIdeaId,
          u.linkedProjectId !== undefined ? u.linkedProjectId : current.linkedProjectId,
          u.linkedTaskId !== undefined ? u.linkedTaskId : current.linkedTaskId,
          u.linkedGoalId !== undefined ? u.linkedGoalId : current.linkedGoalId,
          now,
          id,
          userId
        )
        .run();
      const updated = await db.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first();
      return jsonResponse({note: mapNoteRow(updated!)});
    }
    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE notes SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- JOURNAL ----------
  if (subPath === '/journal' && method === 'GET') {
    const rows = await db
      .prepare(
        'SELECT * FROM journal_entries WHERE user_id = ? AND deleted_at IS NULL ORDER BY entry_date DESC, created_at DESC'
      )
      .bind(userId)
      .all();
    return jsonResponse({entries: rows.results.map(mapJournalRow)});
  }

  if (subPath === '/journal' && method === 'POST') {
    const body = await readJsonBody(request);
    const parsed = journalSchema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('jrn');
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO journal_entries (
           id, user_id, entry_date, period, mood, achievements, challenges, lessons, reflection,
           revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.entryDate,
        d.period,
        d.mood,
        d.achievements,
        d.challenges,
        d.lessons,
        d.reflection,
        now,
        now
      )
      .run();
    const created = await db.prepare('SELECT * FROM journal_entries WHERE id = ?').bind(id).first();
    return jsonResponse({entry: mapJournalRow(created!)}, 201);
  }

  const journalIdMatch = subPath.match(/^\/journal\/([^/]+)$/);
  if (journalIdMatch && method === 'DELETE') {
    const id = decodeURIComponent(journalIdMatch[1]);
    const now = new Date().toISOString();
    await db
      .prepare(
        'UPDATE journal_entries SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
      )
      .bind(now, now, id, userId)
      .run();
    return jsonResponse({ok: true});
  }

  // ---------- CALENDAR & ICS EXPORT ----------
  if (subPath === '/calendar' && method === 'GET') {
    const rows = await db
      .prepare(
        'SELECT * FROM calendar_events WHERE user_id = ? AND deleted_at IS NULL ORDER BY start_at ASC'
      )
      .bind(userId)
      .all();
    return jsonResponse({events: rows.results.map(mapEventRow)});
  }

  if (subPath === '/calendar' && method === 'POST') {
    const body = await readJsonBody(request);
    const parsed = eventSchema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('evt');
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO calendar_events (
           id, user_id, title, description, location, start_at, end_at, all_day, category,
           recurrence_rule, linked_task_id, linked_project_id, linked_idea_id,
           revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.title.trim(),
        d.description,
        d.location.trim(),
        d.startAt,
        d.endAt,
        d.allDay ? 1 : 0,
        d.category,
        d.recurrenceRule ?? null,
        d.linkedTaskId ?? null,
        d.linkedProjectId ?? null,
        d.linkedIdeaId ?? null,
        now,
        now
      )
      .run();
    const created = await db.prepare('SELECT * FROM calendar_events WHERE id = ?').bind(id).first();
    return jsonResponse({event: mapEventRow(created!)}, 201);
  }

  if (subPath === '/calendar/export.ics' && method === 'GET') {
    const [eventsRes, tasksRes] = await Promise.all([
      db
        .prepare('SELECT * FROM calendar_events WHERE user_id = ? AND deleted_at IS NULL')
        .bind(userId)
        .all(),
      db
        .prepare(
          "SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL AND due_date IS NOT NULL AND status != 'completed'"
        )
        .bind(userId)
        .all(),
    ]);

    const fmtIcs = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//NexaFlow Technologies//NexaDay//EN',
      'CALSCALE:GREGORIAN',
    ];

    for (const e of eventsRes.results) {
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${e.id}@nexaday.app`);
      lines.push(`DTSTART:${fmtIcs(String(e.start_at))}`);
      lines.push(`DTEND:${fmtIcs(String(e.end_at))}`);
      lines.push(`SUMMARY:${String(e.title).replace(/\n/g, ' ')}`);
      if (e.location) {
        lines.push(`LOCATION:${String(e.location).replace(/\n/g, ' ')}`);
      }
      lines.push('END:VEVENT');
    }
    for (const t of tasksRes.results) {
      const dt = String(t.due_date).replace(/-/g, '');
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:task-${t.id}@nexaday.app`);
      lines.push(`DTSTART;VALUE=DATE:${dt}`);
      lines.push(`SUMMARY:[Task] ${String(t.title).replace(/\n/g, ' ')}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return new Response(lines.join('\r\n'), {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'attachment; filename="nexaday-calendar.ics"',
      },
    });
  }

  const calIdMatch = subPath.match(/^\/calendar\/([^/]+)$/);
  if (calIdMatch) {
    const id = decodeURIComponent(calIdMatch[1]);
    if (method === 'PATCH') {
      const existing = await db
        .prepare('SELECT * FROM calendar_events WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
        .bind(id, userId)
        .first();
      if (!existing) return jsonResponse({error: 'NOT_FOUND'}, 404);
      const current = mapEventRow(existing);
      const body = await readJsonBody(request);
      const parsed = eventSchema.partial().safeParse(body);
      if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
      const u = parsed.data;
      const now = new Date().toISOString();

      await db
        .prepare(
          `UPDATE calendar_events SET
             title = ?, description = ?, location = ?, start_at = ?, end_at = ?, all_day = ?, category = ?,
             recurrence_rule = ?, linked_task_id = ?, linked_project_id = ?, linked_idea_id = ?,
             revision = revision + 1, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          u.title !== undefined ? u.title.trim() : current.title,
          u.description ?? current.description,
          u.location !== undefined ? u.location.trim() : current.location,
          u.startAt ?? current.startAt,
          u.endAt ?? current.endAt,
          u.allDay !== undefined ? (u.allDay ? 1 : 0) : current.allDay ? 1 : 0,
          u.category ?? current.category,
          u.recurrenceRule !== undefined ? u.recurrenceRule : current.recurrenceRule,
          u.linkedTaskId !== undefined ? u.linkedTaskId : current.linkedTaskId,
          u.linkedProjectId !== undefined ? u.linkedProjectId : current.linkedProjectId,
          u.linkedIdeaId !== undefined ? u.linkedIdeaId : current.linkedIdeaId,
          now,
          id,
          userId
        )
        .run();
      const updated = await db.prepare('SELECT * FROM calendar_events WHERE id = ?').bind(id).first();
      return jsonResponse({event: mapEventRow(updated!)});
    }
    if (method === 'DELETE') {
      const now = new Date().toISOString();
      await db
        .prepare(
          'UPDATE calendar_events SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
        )
        .bind(now, now, id, userId)
        .run();
      return jsonResponse({ok: true});
    }
  }

  // ---------- FOCUS SESSIONS ----------
  if (subPath === '/focus' && method === 'GET') {
    const rows = await db
      .prepare('SELECT * FROM focus_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 100')
      .bind(userId)
      .all();
    return jsonResponse({
      sessions: rows.results.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        mode: String(r.mode),
        plannedMinutes: Number(r.planned_minutes),
        actualMinutes: Number(r.actual_minutes),
        category: String(r.category),
        linkedTaskId: r.linked_task_id ? String(r.linked_task_id) : null,
        linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
        startedAt: String(r.started_at),
        endedAt: r.ended_at ? String(r.ended_at) : null,
        completed: Number(r.completed) === 1,
        createdAt: String(r.created_at),
      })),
    });
  }

  if (subPath === '/focus' && method === 'POST') {
    const schema = z.object({
      mode: z.enum(['focus', 'short_break', 'long_break']),
      plannedMinutes: z.number().int().min(1).max(240),
      actualMinutes: z.number().int().min(0).max(240),
      category: z.string().max(80).optional().default('Deep Work'),
      linkedTaskId: z.string().nullable().optional(),
      linkedProjectId: z.string().nullable().optional(),
      startedAt: z.string(),
      endedAt: z.string().nullable().optional(),
      completed: z.boolean().default(true),
    });
    const body = await readJsonBody(request);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return jsonResponse({error: 'INVALID_INPUT'}, 400);
    const d = parsed.data;
    const id = generateId('foc');
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO focus_sessions (
           id, user_id, mode, planned_minutes, actual_minutes, category,
           linked_task_id, linked_project_id, started_at, ended_at, completed, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        userId,
        d.mode,
        d.plannedMinutes,
        d.actualMinutes,
        d.category,
        d.linkedTaskId ?? null,
        d.linkedProjectId ?? null,
        d.startedAt,
        d.endedAt ?? now,
        d.completed ? 1 : 0,
        now
      )
      .run();
    return jsonResponse({id}, 201);
  }

  // ---------- NOTIFICATIONS ----------
  if (subPath === '/notifications' && method === 'GET') {
    const rows = await db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .bind(userId)
      .all();
    return jsonResponse({notifications: rows.results});
  }

  const notifMatch = subPath.match(/^\/notifications\/([^/]+)\/read$/);
  if (notifMatch && method === 'POST') {
    const id = decodeURIComponent(notifMatch[1]);
    await db
      .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
      .bind(id, userId)
      .run();
    return jsonResponse({ok: true});
  }

  // ---------- TEMPLATES: APPLY, DEFAULT & REVERT ----------
  interface CloudflareTemplateRow {
    id: string;
    title: string;
    category: string;
    included_in_plan: string;
    payload_json: string;
  }

  const readTplState = (preferencesJson: string): UserTemplateState => {
    let prefs: Record<string, unknown> = {};
    try {
      prefs = JSON.parse(preferencesJson || '{}') as Record<string, unknown>;
    } catch {
      prefs = {};
    }
    const raw = prefs.templateState as Partial<UserTemplateState> | undefined;
    return {
      defaultTemplateId: raw?.defaultTemplateId || 'clean',
      defaultTemplateTitle: raw?.defaultTemplateTitle || 'Clean Default Workspace',
      activeTemplate: raw?.activeTemplate ?? null,
      previousTemplateId: raw?.previousTemplateId ?? null,
      previousTemplateTitle: raw?.previousTemplateTitle ?? null,
      appliedHistory: Array.isArray(raw?.appliedHistory) ? raw.appliedHistory : [],
    };
  };

  const writeTplState = async (state: UserTemplateState): Promise<UserTemplateState> => {
    const row = await db
      .prepare('SELECT preferences_json FROM users WHERE id = ?')
      .bind(userId)
      .first<{preferences_json: string}>();
    let currentPrefs: Record<string, unknown> = {};
    try {
      currentPrefs = JSON.parse(row?.preferences_json || '{}') as Record<string, unknown>;
    } catch {
      currentPrefs = {};
    }
    const nextPrefs = {...currentPrefs, templateState: state};
    await db
      .prepare('UPDATE users SET preferences_json = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(nextPrefs), new Date().toISOString(), userId)
      .run();
    return state;
  };

  const softDeleteTplSnapshots = async (snapshots: AppliedTemplateSnapshot[]): Promise<number> => {
    const now = new Date().toISOString();
    const projectIds = new Set<string>();
    const taskIds = new Set<string>();
    const habitIds = new Set<string>();
    for (const snap of snapshots) {
      for (const pid of snap.projectIds || []) projectIds.add(pid);
      for (const tid of snap.taskIds || []) taskIds.add(tid);
      for (const hid of snap.habitIds || []) habitIds.add(hid);
    }

    const stmts = [];
    for (const pid of projectIds) {
      stmts.push(
        db
          .prepare(
            'UPDATE projects SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
          )
          .bind(now, now, pid, userId)
      );
    }
    for (const tid of taskIds) {
      stmts.push(
        db
          .prepare(
            'UPDATE tasks SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
          )
          .bind(now, now, tid, userId)
      );
    }
    for (const hid of habitIds) {
      stmts.push(
        db
          .prepare(
            'UPDATE habits SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
          )
          .bind(now, now, hid, userId)
      );
    }
    if (stmts.length > 0) await db.batch(stmts);
    return projectIds.size + taskIds.size + habitIds.size;
  };

  const assertTplAccess = (tpl: CloudflareTemplateRow): Response | null => {
    const isAdmin = ctx.user!.role !== 'customer';
    const planCode = ctx.entitlement!.planCode;
    if (!isAdmin && tpl.included_in_plan === 'pro' && planCode !== 'pro') {
      return jsonResponse({error: 'UPGRADE_REQUIRED', message: 'This template requires NexaDay Pro.'}, 403);
    }
    if (!isAdmin && tpl.included_in_plan === 'plus' && planCode === 'trial') {
      return jsonResponse(
        {error: 'UPGRADE_REQUIRED', message: 'This template is included in NexaDay Plus and Pro.'},
        403
      );
    }
    return null;
  };

  const applyTplPayload = async (
    tpl: CloudflareTemplateRow
  ): Promise<{snapshot: AppliedTemplateSnapshot; projectId: string | null}> => {
    const payload = JSON.parse(tpl.payload_json) as {
      project?: {name: string; objectives: string; milestones: Array<{title: string; completed: boolean}>};
      tasks?: Array<{title: string; priority: string; estimatedMinutes: number; category: string}>;
      habits?: Array<{title: string; category: string}>;
    };
    const now = new Date().toISOString();
    let createdProjectId: string | null = null;
    const projectIds: string[] = [];
    const taskIds: string[] = [];
    const habitIds: string[] = [];
    const stmts = [];

    if (payload.project) {
      if (!(await checkLimit(db, 'projects', userId, ctx.entitlement!.projectLimit))) {
        throw Object.assign(new Error('PLAN_LIMIT_REACHED'), {status: 403, code: 'PLAN_LIMIT_REACHED'});
      }
      createdProjectId = generateId('prj');
      projectIds.push(createdProjectId);
      const ms = (payload.project.milestones || []).map((m) => ({
        id: generateId('ms'),
        title: m.title,
        dueDate: null,
        completed: Boolean(m.completed),
      }));
      stmts.push(
        db
          .prepare(
            `INSERT INTO projects (
               id, user_id, name, objectives, status, milestones_json, revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, 'active', ?, 1, ?, ?)`
          )
          .bind(
            createdProjectId,
            userId,
            payload.project.name,
            payload.project.objectives,
            JSON.stringify(ms),
            now,
            now
          )
      );
    }

    for (const t of payload.tasks || []) {
      const tid = generateId('tsk');
      taskIds.push(tid);
      stmts.push(
        db
          .prepare(
            `INSERT INTO tasks (
               id, user_id, title, category, priority, status, due_date, estimated_minutes,
               linked_project_id, revision, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, 1, ?, ?)`
          )
          .bind(
            tid,
            userId,
            t.title,
            t.category || tpl.category,
            t.priority || 'medium',
            now.slice(0, 10),
            t.estimatedMinutes || 30,
            createdProjectId,
            now,
            now
          )
      );
    }

    if ((payload.habits || []).length > 0 && (await checkLimit(db, 'habits', userId, ctx.entitlement!.habitLimit))) {
      for (const h of payload.habits || []) {
        const hid = generateId('hab');
        habitIds.push(hid);
        stmts.push(
          db
            .prepare(
              `INSERT INTO habits (
                 id, user_id, title, category, schedule_type, scheduled_days_json,
                 weekly_target, completed_dates_json, revision, created_at, updated_at
               ) VALUES (?, ?, ?, ?, 'daily', '[0,1,2,3,4,5,6]', 7, '[]', 1, ?, ?)`
            )
            .bind(hid, userId, h.title, h.category, now, now)
        );
      }
    }

    if (stmts.length > 0) await db.batch(stmts);
    return {
      projectId: createdProjectId,
      snapshot: {
        templateId: tpl.id,
        title: tpl.title,
        appliedAt: now,
        projectIds,
        taskIds,
        habitIds,
      },
    };
  };

  if (subPath === '/templates/state' && method === 'GET') {
    return jsonResponse({templateState: readTplState(ctx.user!.preferences_json)});
  }

  if (subPath === '/templates/default' && method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {templateId?: string};
    const templateId = String(body?.templateId || '').trim();
    if (!templateId) return jsonResponse({error: 'INVALID_INPUT'}, 400);

    const currentState = readTplState(ctx.user!.preferences_json);
    if (templateId === 'clean') {
      const nextState: UserTemplateState = {
        ...currentState,
        defaultTemplateId: 'clean',
        defaultTemplateTitle: 'Clean Default Workspace',
      };
      await writeTplState(nextState);
      return jsonResponse({ok: true, templateState: nextState});
    }

    const tpl = await db
      .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
      .bind(templateId)
      .first<CloudflareTemplateRow>();
    if (!tpl) return jsonResponse({error: 'TEMPLATE_NOT_FOUND'}, 404);
    const denied = assertTplAccess(tpl);
    if (denied) return denied;

    const nextState: UserTemplateState = {
      ...currentState,
      defaultTemplateId: tpl.id,
      defaultTemplateTitle: tpl.title,
    };
    await writeTplState(nextState);
    return jsonResponse({ok: true, templateState: nextState});
  }

  const tplMatch = subPath.match(/^\/templates\/apply\/([^/]+)$/);
  if (tplMatch && method === 'POST') {
    const id = decodeURIComponent(tplMatch[1]);
    const tpl = await db
      .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
      .bind(id)
      .first<CloudflareTemplateRow>();
    if (!tpl) return jsonResponse({error: 'TEMPLATE_NOT_FOUND'}, 404);
    const denied = assertTplAccess(tpl);
    if (denied) return denied;

    try {
      const {projectId, snapshot} = await applyTplPayload(tpl);
      const currentState = readTplState(ctx.user!.preferences_json);
      const history = [...(currentState.appliedHistory || []), snapshot].slice(-8);
      const nextState: UserTemplateState = {
        ...currentState,
        previousTemplateId: currentState.activeTemplate ? currentState.activeTemplate.templateId : 'clean',
        previousTemplateTitle: currentState.activeTemplate
          ? currentState.activeTemplate.title
          : 'Clean Default Workspace',
        activeTemplate: snapshot,
        appliedHistory: history,
      };
      await writeTplState(nextState);
      return jsonResponse({ok: true, projectId, templateState: nextState}, 201);
    } catch (err) {
      const status = (err as {status?: number}).status || 400;
      const code = (err as {code?: string}).code || 'TEMPLATE_APPLY_FAILED';
      return jsonResponse({error: code}, status);
    }
  }

  if (subPath === '/templates/revert-default' && method === 'POST') {
    const currentState = readTplState(ctx.user!.preferences_json);
    const allSnapshots: AppliedTemplateSnapshot[] = [...(currentState.appliedHistory || [])];
    if (
      currentState.activeTemplate &&
      !allSnapshots.some(
        (s) =>
          s.templateId === currentState.activeTemplate!.templateId &&
          s.appliedAt === currentState.activeTemplate!.appliedAt
      )
    ) {
      allSnapshots.push(currentState.activeTemplate);
    }

    if (currentState.defaultTemplateId === 'clean') {
      const removedCount = await softDeleteTplSnapshots(allSnapshots);
      const nextState: UserTemplateState = {
        defaultTemplateId: 'clean',
        defaultTemplateTitle: 'Clean Default Workspace',
        activeTemplate: null,
        previousTemplateId: null,
        previousTemplateTitle: null,
        appliedHistory: [],
      };
      await writeTplState(nextState);
      return jsonResponse({ok: true, removedCount, templateState: nextState});
    }

    const defaultSnaps = allSnapshots.filter((s) => s.templateId === currentState.defaultTemplateId);
    const keptDefaultSnap = defaultSnaps.length > 0 ? defaultSnaps[defaultSnaps.length - 1] : null;
    const snapshotsToRemove = allSnapshots.filter((s) => s !== keptDefaultSnap);
    const removedCount = await softDeleteTplSnapshots(snapshotsToRemove);

    let restoredActive = keptDefaultSnap;
    if (!restoredActive) {
      const defaultTpl = await db
        .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
        .bind(currentState.defaultTemplateId)
        .first<CloudflareTemplateRow>();
      if (defaultTpl) {
        const applied = await applyTplPayload(defaultTpl);
        restoredActive = applied.snapshot;
      }
    }

    const nextState: UserTemplateState = {
      defaultTemplateId: restoredActive ? restoredActive.templateId : 'clean',
      defaultTemplateTitle: restoredActive ? restoredActive.title : 'Clean Default Workspace',
      activeTemplate: restoredActive,
      previousTemplateId: null,
      previousTemplateTitle: null,
      appliedHistory: restoredActive ? [restoredActive] : [],
    };
    await writeTplState(nextState);
    return jsonResponse({ok: true, removedCount, templateState: nextState});
  }

  if (subPath === '/templates/revert-previous' && method === 'POST') {
    const currentState = readTplState(ctx.user!.preferences_json);
    const activeSnap = currentState.activeTemplate;
    const removedCount = activeSnap ? await softDeleteTplSnapshots([activeSnap]) : 0;
    const remainingHistory = (currentState.appliedHistory || []).filter(
      (s) =>
        !activeSnap || !(s.templateId === activeSnap.templateId && s.appliedAt === activeSnap.appliedAt)
    );

    let nextActive: AppliedTemplateSnapshot | null = null;
    if (currentState.previousTemplateId && currentState.previousTemplateId !== 'clean') {
      const prevFromHistory = [...remainingHistory]
        .reverse()
        .find((s) => s.templateId === currentState.previousTemplateId);
      if (prevFromHistory) {
        nextActive = prevFromHistory;
      } else {
        const prevTpl = await db
          .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
          .bind(currentState.previousTemplateId)
          .first<CloudflareTemplateRow>();
        if (prevTpl) {
          const applied = await applyTplPayload(prevTpl);
          nextActive = applied.snapshot;
          remainingHistory.push(nextActive);
        }
      }
    }

    const nextState: UserTemplateState = {
      ...currentState,
      activeTemplate: nextActive,
      previousTemplateId: null,
      previousTemplateTitle: null,
      appliedHistory: remainingHistory,
    };
    await writeTplState(nextState);
    return jsonResponse({ok: true, removedCount, templateState: nextState});
  }

  // ---------- SYNC PULL ----------
  if (subPath === '/sync/pull' && method === 'GET') {
    const [tasks, ideas, projects, goals, habits, notes, journal, calendar] = await Promise.all([
      db.prepare('SELECT * FROM tasks WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM ideas WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM projects WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM goals WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM habits WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM notes WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM journal_entries WHERE user_id = ?').bind(userId).all(),
      db.prepare('SELECT * FROM calendar_events WHERE user_id = ?').bind(userId).all(),
    ]);

    return jsonResponse({
      syncedAt: new Date().toISOString(),
      tasks: tasks.results.map(mapTaskRow),
      ideas: ideas.results.map(mapIdeaRow),
      projects: projects.results.map(mapProjectRow),
      goals: goals.results.map(mapGoalRow),
      habits: habits.results.map(mapHabitRow),
      notes: notes.results.map(mapNoteRow),
      journal: journal.results.map(mapJournalRow),
      calendar: calendar.results.map(mapEventRow),
    });
  }

  return null;
}

function mapTaskRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    description: String(r.description || ''),
    category: String(r.category || 'General'),
    tags: JSON.parse(String(r.tags_json || '[]')),
    priority: String(r.priority),
    status: String(r.status),
    startDate: r.start_date ? String(r.start_date) : null,
    dueDate: r.due_date ? String(r.due_date) : null,
    scheduledTime: r.scheduled_time ? String(r.scheduled_time) : null,
    estimatedMinutes:
      r.estimated_minutes !== null && r.estimated_minutes !== undefined
        ? Number(r.estimated_minutes)
        : 30,
    actualMinutes: Number(r.actual_minutes || 0),
    subtasks: JSON.parse(String(r.subtasks_json || '[]')),
    dependencies: JSON.parse(String(r.dependencies_json || '[]')),
    notes: String(r.notes || ''),
    linkedIdeaId: r.linked_idea_id ? String(r.linked_idea_id) : null,
    linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
    linkedGoalId: r.linked_goal_id ? String(r.linked_goal_id) : null,
    recurrenceRule: r.recurrence_rule ? String(r.recurrence_rule) : null,
    reminderAt: r.reminder_at ? String(r.reminder_at) : null,
    isTopPriority: Number(r.is_top_priority) === 1,
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

function mapIdeaRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    rawText: String(r.raw_text),
    description: String(r.description || ''),
    problemIdentified: String(r.problem_identified || ''),
    proposedSolution: String(r.proposed_solution || ''),
    targetAudience: String(r.target_audience || ''),
    inspirationSource: String(r.inspiration_source || ''),
    category: String(r.category || 'Other'),
    tags: JSON.parse(String(r.tags_json || '[]')),
    stage: String(r.stage || 'Captured'),
    priority: String(r.priority || 'medium'),
    importanceScore: Number(r.importance_score || 3),
    feasibilityScore: Number(r.feasibility_score || 3),
    uniquenessScore: Number(r.uniqueness_score || 3),
    impactScore: Number(r.impact_score || 3),
    interestScore: Number(r.interest_score || 3),
    estimatedCost: String(r.estimated_cost || ''),
    potentialRevenue: String(r.potential_revenue || ''),
    requiredResources: String(r.required_resources || ''),
    challenges: String(r.challenges || ''),
    researchNotes: String(r.research_notes || ''),
    referenceLinks: JSON.parse(String(r.reference_links_json || '[]')),
    implementationSteps: JSON.parse(String(r.implementation_steps_json || '[]')),
    relatedIdeaIds: JSON.parse(String(r.related_idea_ids_json || '[]')),
    isFavorite: Number(r.is_favorite) === 1,
    isPinned: Number(r.is_pinned) === 1,
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapProjectRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    description: String(r.description || ''),
    objectives: String(r.objectives || ''),
    startDate: r.start_date ? String(r.start_date) : null,
    deadline: r.deadline ? String(r.deadline) : null,
    priority: String(r.priority || 'medium'),
    status: String(r.status || 'active'),
    milestones: JSON.parse(String(r.milestones_json || '[]')),
    deliverables: JSON.parse(String(r.deliverables_json || '[]')),
    resources: String(r.resources || ''),
    notes: String(r.notes || ''),
    referenceLinks: JSON.parse(String(r.reference_links_json || '[]')),
    linkedIdeaId: r.linked_idea_id ? String(r.linked_idea_id) : null,
    linkedGoalId: r.linked_goal_id ? String(r.linked_goal_id) : null,
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapGoalRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    description: String(r.description || ''),
    category: String(r.category || 'Personal Development'),
    timeframe: String(r.timeframe || 'monthly'),
    targetDate: r.target_date ? String(r.target_date) : null,
    numericTarget: Number(r.numeric_target || 100),
    numericCurrent: Number(r.numeric_current || 0),
    unitLabel: String(r.unit_label || '%'),
    milestones: JSON.parse(String(r.milestones_json || '[]')),
    status: String(r.status || 'active'),
    linkedIdeaId: r.linked_idea_id ? String(r.linked_idea_id) : null,
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapHabitRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    category: String(r.category || 'Health & Focus'),
    scheduleType: String(r.schedule_type || 'daily'),
    scheduledDays: JSON.parse(String(r.scheduled_days_json || '[0,1,2,3,4,5,6]')),
    weeklyTarget: Number(r.weekly_target || 7),
    reminderTime: r.reminder_time ? String(r.reminder_time) : null,
    isPaused: Number(r.is_paused) === 1,
    isArchived: Number(r.is_archived) === 1,
    completedDates: JSON.parse(String(r.completed_dates_json || '[]')),
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapNoteRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    contentHtml: String(r.content_html || ''),
    category: String(r.category || 'General'),
    tags: JSON.parse(String(r.tags_json || '[]')),
    isPinned: Number(r.is_pinned) === 1,
    isFavorite: Number(r.is_favorite) === 1,
    linkedIdeaId: r.linked_idea_id ? String(r.linked_idea_id) : null,
    linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
    linkedTaskId: r.linked_task_id ? String(r.linked_task_id) : null,
    linkedGoalId: r.linked_goal_id ? String(r.linked_goal_id) : null,
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapJournalRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    entryDate: String(r.entry_date),
    period: String(r.period || 'daily'),
    mood: String(r.mood || ''),
    achievements: String(r.achievements || ''),
    challenges: String(r.challenges || ''),
    lessons: String(r.lessons || ''),
    reflection: String(r.reflection || ''),
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapEventRow(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    title: String(r.title),
    description: String(r.description || ''),
    location: String(r.location || ''),
    startAt: String(r.start_at),
    endAt: String(r.end_at),
    allDay: Number(r.all_day) === 1,
    category: String(r.category || 'Schedule'),
    recurrenceRule: r.recurrence_rule ? String(r.recurrence_rule) : null,
    linkedTaskId: r.linked_task_id ? String(r.linked_task_id) : null,
    linkedProjectId: r.linked_project_id ? String(r.linked_project_id) : null,
    linkedIdeaId: r.linked_idea_id ? String(r.linked_idea_id) : null,
    revision: Number(r.revision || 1),
    deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
