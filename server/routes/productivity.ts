import {Router} from 'express';
import {z} from 'zod';
import type {AppliedTemplateSnapshot, UserTemplateState} from '../../shared/types.ts';
import {getDb, trackAnalyticsEvent} from '../db.ts';
import type {AuthedRequest} from '../middleware.ts';
import {requireAuth, requireProductivityAccess} from '../middleware.ts';
import {generateId, sanitizeRichHtml} from '../security.ts';

export const productivityRouter = Router();

productivityRouter.use(requireAuth);
productivityRouter.use(requireProductivityAccess);

function checkLimit(
  table: 'projects' | 'goals' | 'habits',
  userId: string,
  limit: number
): boolean {
  const db = getDb();
  const extra = table === 'habits' ? 'AND is_archived = 0' : "AND status != 'archived'";
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM ${table} WHERE user_id = ? AND deleted_at IS NULL ${extra}`
    )
    .get(userId) as {cnt: number};
  return row.cnt < limit;
}

// ---------- TASKS ----------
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

productivityRouter.get('/tasks', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_top_priority DESC, due_date ASC, created_at DESC'
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({
    tasks: rows.map(mapTaskRow),
  });
});

productivityRouter.post('/tasks', (req: AuthedRequest, res) => {
  const parsed = taskSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({error: 'INVALID_INPUT', issues: parsed.error.issues});
  }
  const db = getDb();
  const d = parsed.data;
  const id = d.id || generateId('tsk');
  if (d.id) {
    const existing = db
      .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;
    if (existing) {
      return res.status(200).json({task: mapTaskRow(existing)});
    }
  }
  const now = new Date().toISOString();
  const completedAt = d.status === 'completed' ? now : null;

  db.prepare(`
    INSERT INTO tasks (
      id, user_id, title, description, category, tags_json, priority, status,
      start_date, due_date, scheduled_time, estimated_minutes, actual_minutes,
      subtasks_json, dependencies_json, notes, linked_idea_id, linked_project_id,
      linked_goal_id, recurrence_rule, reminder_at, is_top_priority, revision,
      created_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );

  trackAnalyticsEvent('task_created', req.user!.id);
  const created = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({task: mapTaskRow(created)});
});

productivityRouter.patch('/tasks/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});

  const current = mapTaskRow(existing);
  const parsed = taskSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({error: 'INVALID_INPUT', issues: parsed.error.issues});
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

  db.prepare(`
    UPDATE tasks SET
      title = ?, description = ?, category = ?, tags_json = ?, priority = ?, status = ?,
      start_date = ?, due_date = ?, scheduled_time = ?, estimated_minutes = ?, actual_minutes = ?,
      subtasks_json = ?, dependencies_json = ?, notes = ?, linked_idea_id = ?,
      linked_project_id = ?, linked_goal_id = ?, recurrence_rule = ?, reminder_at = ?,
      is_top_priority = ?, revision = revision + 1, updated_at = ?, completed_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );

  // If recurring task just completed, spawn next occurrence safely (duplicate-protected by date check)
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
    const dup = db
      .prepare(
        'SELECT id FROM tasks WHERE user_id = ? AND title = ? AND due_date = ? AND deleted_at IS NULL'
      )
      .get(req.user!.id, current.title, nextDue);
    if (!dup) {
      db.prepare(`
        INSERT INTO tasks (
          id, user_id, title, description, category, tags_json, priority, status,
          due_date, scheduled_time, estimated_minutes, linked_project_id, linked_goal_id,
          recurrence_rule, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        generateId('tsk'),
        req.user!.id,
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
      );
    }
  }

  const updated = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({task: mapTaskRow(updated)});
});

productivityRouter.delete('/tasks/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE tasks SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

// ---------- IDEAS (SIGNATURE IDEA VAULT) ----------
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

function deriveLocalIdeaTitle(rawText: string, explicitTitle?: string): string {
  if (explicitTitle && explicitTitle.trim()) return explicitTitle.trim();
  const firstLine = rawText.split(/\r?\n/)[0].trim();
  if (firstLine.length <= 64) return firstLine || 'Untitled Idea';
  return firstLine.slice(0, 61).trim() + '...';
}

productivityRouter.get('/ideas', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM ideas WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_pinned DESC, updated_at DESC'
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({ideas: rows.map(mapIdeaRow)});
});

productivityRouter.post('/ideas', (req: AuthedRequest, res) => {
  const parsed = ideaSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({error: 'INVALID_INPUT', issues: parsed.error.issues});
  }
  const db = getDb();
  const d = parsed.data;
  const id = d.id || generateId('idea');
  if (d.id) {
    const existing = db
      .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;
    if (existing) {
      return res.status(200).json({idea: mapIdeaRow(existing)});
    }
  }
  const now = new Date().toISOString();
  const title = deriveLocalIdeaTitle(d.rawText, d.title);

  db.prepare(`
    INSERT INTO ideas (
      id, user_id, title, raw_text, description, problem_identified, proposed_solution,
      target_audience, inspiration_source, category, tags_json, stage, priority,
      importance_score, feasibility_score, uniqueness_score, impact_score, interest_score,
      estimated_cost, potential_revenue, required_resources, challenges, research_notes,
      reference_links_json, implementation_steps_json, related_idea_ids_json,
      is_favorite, is_pinned, revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );

  trackAnalyticsEvent('idea_captured', req.user!.id, {category: d.category});
  const created = db.prepare('SELECT * FROM ideas WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({idea: mapIdeaRow(created)});
});

productivityRouter.patch('/ideas/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const current = mapIdeaRow(existing);

  const parsed = ideaSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({error: 'INVALID_INPUT', issues: parsed.error.issues});
  }
  const u = parsed.data;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE ideas SET
      title = ?, raw_text = ?, description = ?, problem_identified = ?, proposed_solution = ?,
      target_audience = ?, inspiration_source = ?, category = ?, tags_json = ?, stage = ?,
      priority = ?, importance_score = ?, feasibility_score = ?, uniqueness_score = ?,
      impact_score = ?, interest_score = ?, estimated_cost = ?, potential_revenue = ?,
      required_resources = ?, challenges = ?, research_notes = ?, reference_links_json = ?,
      implementation_steps_json = ?, related_idea_ids_json = ?, is_favorite = ?, is_pinned = ?,
      revision = revision + 1, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );

  const updated = db.prepare('SELECT * FROM ideas WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({idea: mapIdeaRow(updated)});
});

productivityRouter.delete('/ideas/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE ideas SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

// Convert Idea -> Project / Task / Goal / Calendar Event while preserving original idea & links
productivityRouter.post('/ideas/:id/convert', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM ideas WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const idea = mapIdeaRow(existing);

  const target = z.enum(['project', 'task', 'goal', 'event']).safeParse(req.body?.target);
  if (!target.success) return res.status(400).json({error: 'INVALID_TARGET'});

  const now = new Date().toISOString();

  if (target.data === 'project') {
    if (!checkLimit('projects', req.user!.id, req.entitlement!.projectLimit)) {
      return res.status(403).json({
        error: 'PLAN_LIMIT_REACHED',
        message: `Your plan allows up to ${req.entitlement!.projectLimit} active projects.`,
      });
    }
    const projectId = generateId('prj');
    const milestones = idea.implementationSteps.map((step: string) => ({
      id: generateId('ms'),
      title: step,
      dueDate: null,
      completed: false,
    }));
    db.prepare(`
      INSERT INTO projects (
        id, user_id, name, description, objectives, priority, status,
        milestones_json, resources, notes, reference_links_json, linked_idea_id,
        revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      projectId,
      req.user!.id,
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
    );

    // Also spawn linked tasks for implementation steps if present
    for (const step of idea.implementationSteps.slice(0, 10)) {
      db.prepare(`
        INSERT INTO tasks (
          id, user_id, title, category, priority, status, linked_idea_id, linked_project_id,
          revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?)
      `).run(
        generateId('tsk'),
        req.user!.id,
        step,
        idea.category,
        idea.priority,
        idea.id,
        projectId,
        now,
        now
      );
    }

    db.prepare(
      "UPDATE ideas SET stage = 'In Development', updated_at = ?, revision = revision + 1 WHERE id = ?"
    ).run(now, idea.id);
    trackAnalyticsEvent('project_created', req.user!.id, {fromIdeaId: idea.id});
    return res.status(201).json({createdType: 'project', id: projectId});
  }

  if (target.data === 'task') {
    const taskId = generateId('tsk');
    db.prepare(`
      INSERT INTO tasks (
        id, user_id, title, description, category, priority, status, due_date,
        linked_idea_id, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, 1, ?, ?)
    `).run(
      taskId,
      req.user!.id,
      idea.title,
      idea.description || idea.rawText,
      idea.category,
      idea.priority,
      now.slice(0, 10),
      idea.id,
      now,
      now
    );
    return res.status(201).json({createdType: 'task', id: taskId});
  }

  if (target.data === 'goal') {
    if (!checkLimit('goals', req.user!.id, req.entitlement!.goalLimit)) {
      return res.status(403).json({
        error: 'PLAN_LIMIT_REACHED',
        message: `Your plan allows up to ${req.entitlement!.goalLimit} active goals.`,
      });
    }
    const goalId = generateId('gol');
    db.prepare(`
      INSERT INTO goals (
        id, user_id, title, description, category, timeframe, status, linked_idea_id,
        revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'quarterly', 'active', ?, 1, ?, ?)
    `).run(
      goalId,
      req.user!.id,
      idea.title,
      idea.proposedSolution || idea.description || idea.rawText,
      idea.category,
      idea.id,
      now,
      now
    );
    return res.status(201).json({createdType: 'goal', id: goalId});
  }

  const eventId = generateId('evt');
  const startAt = new Date(Date.now() + 3600 * 1000).toISOString();
  const endAt = new Date(Date.now() + 7200 * 1000).toISOString();
  db.prepare(`
    INSERT INTO calendar_events (
      id, user_id, title, description, start_at, end_at, category, linked_idea_id,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    eventId,
    req.user!.id,
    `Work on: ${idea.title}`,
    idea.rawText,
    startAt,
    endAt,
    idea.category,
    idea.id,
    now,
    now
  );
  return res.status(201).json({createdType: 'event', id: eventId});
});

// ---------- PROJECTS ----------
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

productivityRouter.get('/projects', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({projects: rows.map(mapProjectRow)});
});

productivityRouter.post('/projects', (req: AuthedRequest, res) => {
  if (!checkLimit('projects', req.user!.id, req.entitlement!.projectLimit)) {
    return res.status(403).json({
      error: 'PLAN_LIMIT_REACHED',
      message: `Your plan allows up to ${req.entitlement!.projectLimit} active projects.`,
    });
  }
  const parsed = projectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const id = generateId('prj');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO projects (
      id, user_id, name, description, objectives, start_date, deadline, priority, status,
      milestones_json, deliverables_json, resources, notes, reference_links_json,
      linked_idea_id, linked_goal_id, revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );

  trackAnalyticsEvent('project_created', req.user!.id);
  const created = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({project: mapProjectRow(created)});
});

productivityRouter.patch('/projects/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const current = mapProjectRow(existing);
  const parsed = projectSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const u = parsed.data;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE projects SET
      name = ?, description = ?, objectives = ?, start_date = ?, deadline = ?,
      priority = ?, status = ?, milestones_json = ?, deliverables_json = ?,
      resources = ?, notes = ?, reference_links_json = ?, linked_idea_id = ?,
      linked_goal_id = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );
  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({project: mapProjectRow(updated)});
});

productivityRouter.delete('/projects/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE projects SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

// ---------- GOALS ----------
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

productivityRouter.get('/goals', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM goals WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({goals: rows.map(mapGoalRow)});
});

productivityRouter.post('/goals', (req: AuthedRequest, res) => {
  if (!checkLimit('goals', req.user!.id, req.entitlement!.goalLimit)) {
    return res.status(403).json({
      error: 'PLAN_LIMIT_REACHED',
      message: `Your plan allows up to ${req.entitlement!.goalLimit} active goals.`,
    });
  }
  const parsed = goalSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const id = generateId('gol');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO goals (
      id, user_id, title, description, category, timeframe, target_date,
      numeric_target, numeric_current, unit_label, milestones_json, status,
      linked_idea_id, revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );
  const created = db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({goal: mapGoalRow(created)});
});

productivityRouter.patch('/goals/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM goals WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const current = mapGoalRow(existing);
  const parsed = goalSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const u = parsed.data;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE goals SET
      title = ?, description = ?, category = ?, timeframe = ?, target_date = ?,
      numeric_target = ?, numeric_current = ?, unit_label = ?, milestones_json = ?,
      status = ?, linked_idea_id = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );
  const updated = db.prepare('SELECT * FROM goals WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({goal: mapGoalRow(updated)});
});

productivityRouter.delete('/goals/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE goals SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

// ---------- HABITS ----------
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

productivityRouter.get('/habits', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM habits WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({habits: rows.map(mapHabitRow)});
});

productivityRouter.post('/habits', (req: AuthedRequest, res) => {
  if (!checkLimit('habits', req.user!.id, req.entitlement!.habitLimit)) {
    return res.status(403).json({
      error: 'PLAN_LIMIT_REACHED',
      message: `Your plan allows up to ${req.entitlement!.habitLimit} active habits.`,
    });
  }
  const parsed = habitSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const id = d.id || generateId('hab');
  if (d.id) {
    const existing = db
      .prepare('SELECT * FROM habits WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as Record<string, unknown> | undefined;
    if (existing) {
      return res.status(200).json({habit: mapHabitRow(existing)});
    }
  }
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO habits (
      id, user_id, title, category, schedule_type, scheduled_days_json,
      weekly_target, reminder_time, is_paused, is_archived, completed_dates_json,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );
  const created = db.prepare('SELECT * FROM habits WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({habit: mapHabitRow(created)});
});

productivityRouter.patch('/habits/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM habits WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const current = mapHabitRow(existing);
  const parsed = habitSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const u = parsed.data;
  const now = new Date().toISOString();

  // Never allow future dates to be logged prematurely beyond today
  const today = now.slice(0, 10);
  const dates = (u.completedDates ?? current.completedDates).filter((dt: string) => dt <= today);

  db.prepare(`
    UPDATE habits SET
      title = ?, category = ?, schedule_type = ?, scheduled_days_json = ?,
      weekly_target = ?, reminder_time = ?, is_paused = ?, is_archived = ?,
      completed_dates_json = ?, revision = revision + 1, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );
  const updated = db.prepare('SELECT * FROM habits WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({habit: mapHabitRow(updated)});
});

productivityRouter.delete('/habits/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE habits SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

// ---------- NOTES & JOURNAL ----------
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

productivityRouter.get('/notes', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM notes WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_pinned DESC, updated_at DESC'
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({notes: rows.map(mapNoteRow)});
});

productivityRouter.post('/notes', (req: AuthedRequest, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const id = generateId('nte');
  const now = new Date().toISOString();
  const safeHtml = sanitizeRichHtml(d.contentHtml);

  db.prepare(`
    INSERT INTO notes (
      id, user_id, title, content_html, category, tags_json, is_pinned, is_favorite,
      linked_idea_id, linked_project_id, linked_task_id, linked_goal_id,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );
  const created = db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({note: mapNoteRow(created)});
});

productivityRouter.patch('/notes/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM notes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const current = mapNoteRow(existing);
  const parsed = noteSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const u = parsed.data;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE notes SET
      title = ?, content_html = ?, category = ?, tags_json = ?, is_pinned = ?, is_favorite = ?,
      linked_idea_id = ?, linked_project_id = ?, linked_task_id = ?, linked_goal_id = ?,
      revision = revision + 1, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );
  const updated = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({note: mapNoteRow(updated)});
});

productivityRouter.delete('/notes/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE notes SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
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

productivityRouter.get('/journal', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM journal_entries WHERE user_id = ? AND deleted_at IS NULL ORDER BY entry_date DESC, created_at DESC'
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({entries: rows.map(mapJournalRow)});
});

productivityRouter.post('/journal', (req: AuthedRequest, res) => {
  const parsed = journalSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const id = generateId('jrn');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO journal_entries (
      id, user_id, entry_date, period, mood, achievements, challenges, lessons, reflection,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
    d.entryDate,
    d.period,
    d.mood,
    d.achievements,
    d.challenges,
    d.lessons,
    d.reflection,
    now,
    now
  );
  const created = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json({entry: mapJournalRow(created)});
});

productivityRouter.delete('/journal/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE journal_entries SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

// ---------- CALENDAR & ICS EXPORT ----------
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

productivityRouter.get('/calendar', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      'SELECT * FROM calendar_events WHERE user_id = ? AND deleted_at IS NULL ORDER BY start_at ASC'
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({events: rows.map(mapEventRow)});
});

productivityRouter.post('/calendar', (req: AuthedRequest, res) => {
  const parsed = eventSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const db = getDb();
  const d = parsed.data;
  const id = generateId('evt');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO calendar_events (
      id, user_id, title, description, location, start_at, end_at, all_day, category,
      recurrence_rule, linked_task_id, linked_project_id, linked_idea_id,
      revision, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );
  const created = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json({event: mapEventRow(created)});
});

productivityRouter.patch('/calendar/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM calendar_events WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) return res.status(404).json({error: 'NOT_FOUND'});
  const current = mapEventRow(existing);
  const parsed = eventSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const u = parsed.data;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE calendar_events SET
      title = ?, description = ?, location = ?, start_at = ?, end_at = ?, all_day = ?, category = ?,
      recurrence_rule = ?, linked_task_id = ?, linked_project_id = ?, linked_idea_id = ?,
      revision = revision + 1, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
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
    req.params.id,
    req.user!.id
  );
  const updated = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id) as Record<
    string,
    unknown
  >;
  res.json({event: mapEventRow(updated)});
});

productivityRouter.delete('/calendar/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE calendar_events SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ?'
  ).run(now, now, req.params.id, req.user!.id);
  res.json({ok: true});
});

productivityRouter.get('/calendar/export.ics', (req: AuthedRequest, res) => {
  const db = getDb();
  const events = db
    .prepare('SELECT * FROM calendar_events WHERE user_id = ? AND deleted_at IS NULL')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  const tasks = db
    .prepare(
      "SELECT * FROM tasks WHERE user_id = ? AND deleted_at IS NULL AND due_date IS NOT NULL AND status != 'completed'"
    )
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const fmtIcs = (iso: string) =>
    iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NexaFlow Technologies//NexaDay//EN',
    'CALSCALE:GREGORIAN',
  ];

  for (const e of events) {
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
  for (const t of tasks) {
    const dt = String(t.due_date).replace(/-/g, '');
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:task-${t.id}@nexaday.app`);
    lines.push(`DTSTART;VALUE=DATE:${dt}`);
    lines.push(`SUMMARY:[Task] ${String(t.title).replace(/\n/g, ' ')}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="nexaday-calendar.ics"');
  res.send(lines.join('\r\n'));
});

// ---------- FOCUS SESSIONS ----------
productivityRouter.get('/focus', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM focus_sessions WHERE user_id = ? ORDER BY started_at DESC LIMIT 100')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({
    sessions: rows.map((r) => ({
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
});

productivityRouter.post('/focus', (req: AuthedRequest, res) => {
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
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});
  const d = parsed.data;
  const db = getDb();
  const id = generateId('foc');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO focus_sessions (
      id, user_id, mode, planned_minutes, actual_minutes, category,
      linked_task_id, linked_project_id, started_at, ended_at, completed, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user!.id,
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
  );
  res.status(201).json({id});
});

// ---------- NOTIFICATIONS ----------
productivityRouter.get('/notifications', (req: AuthedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(req.user!.id);
  res.json({notifications: rows});
});

productivityRouter.post('/notifications/:id/read', (req: AuthedRequest, res) => {
  const db = getDb();
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    req.params.id,
    req.user!.id
  );
  res.json({ok: true});
});

// ---------- TEMPLATES: APPLY, DEFAULT & REVERT ----------
interface TemplateDbRow {
  id: string;
  title: string;
  category: string;
  included_in_plan: string;
  payload_json: string;
}

function readUserTemplateState(preferencesJson: string): UserTemplateState {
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
}

function writeUserTemplateState(userId: string, state: UserTemplateState): UserTemplateState {
  const db = getDb();
  const row = db.prepare('SELECT preferences_json FROM users WHERE id = ?').get(userId) as
    | {preferences_json: string}
    | undefined;
  let currentPrefs: Record<string, unknown> = {};
  try {
    currentPrefs = JSON.parse(row?.preferences_json || '{}') as Record<string, unknown>;
  } catch {
    currentPrefs = {};
  }
  const nextPrefs = {...currentPrefs, templateState: state};
  db.prepare('UPDATE users SET preferences_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(nextPrefs),
    new Date().toISOString(),
    userId
  );
  return state;
}

function softDeleteTemplateSnapshots(userId: string, snapshots: AppliedTemplateSnapshot[]): number {
  const db = getDb();
  const now = new Date().toISOString();
  const projectIds = new Set<string>();
  const taskIds = new Set<string>();
  const habitIds = new Set<string>();

  for (const snap of snapshots) {
    for (const id of snap.projectIds || []) projectIds.add(id);
    for (const id of snap.taskIds || []) taskIds.add(id);
    for (const id of snap.habitIds || []) habitIds.add(id);
  }

  let removedCount = 0;
  for (const pid of projectIds) {
    const info = db
      .prepare(
        'UPDATE projects SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
      )
      .run(now, now, pid, userId);
    removedCount += Number(info.changes || 0);
  }
  for (const tid of taskIds) {
    const info = db
      .prepare(
        'UPDATE tasks SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
      )
      .run(now, now, tid, userId);
    removedCount += Number(info.changes || 0);
  }
  for (const hid of habitIds) {
    const info = db
      .prepare(
        'UPDATE habits SET deleted_at = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND user_id = ? AND deleted_at IS NULL'
      )
      .run(now, now, hid, userId);
    removedCount += Number(info.changes || 0);
  }
  return removedCount;
}

function applyTemplatePayload(
  userId: string,
  entitlement: NonNullable<AuthedRequest['entitlement']>,
  tpl: TemplateDbRow
): {snapshot: AppliedTemplateSnapshot; projectId: string | null} {
  const db = getDb();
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

  if (payload.project) {
    if (!checkLimit('projects', userId, entitlement.projectLimit)) {
      throw Object.assign(new Error('PLAN_LIMIT_REACHED'), {statusCode: 403, code: 'PLAN_LIMIT_REACHED'});
    }
    createdProjectId = generateId('prj');
    projectIds.push(createdProjectId);
    const ms = (payload.project.milestones || []).map((m) => ({
      id: generateId('ms'),
      title: m.title,
      dueDate: null,
      completed: Boolean(m.completed),
    }));
    db.prepare(`
      INSERT INTO projects (
        id, user_id, name, objectives, status, milestones_json, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, 1, ?, ?)
    `).run(
      createdProjectId,
      userId,
      payload.project.name,
      payload.project.objectives,
      JSON.stringify(ms),
      now,
      now
    );
  }

  for (const t of payload.tasks || []) {
    const tid = generateId('tsk');
    taskIds.push(tid);
    db.prepare(`
      INSERT INTO tasks (
        id, user_id, title, category, priority, status, due_date, estimated_minutes,
        linked_project_id, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, 1, ?, ?)
    `).run(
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
    );
  }

  for (const h of payload.habits || []) {
    if (checkLimit('habits', userId, entitlement.habitLimit)) {
      const hid = generateId('hab');
      habitIds.push(hid);
      db.prepare(`
        INSERT INTO habits (
          id, user_id, title, category, schedule_type, scheduled_days_json,
          weekly_target, completed_dates_json, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'daily', '[0,1,2,3,4,5,6]', 7, '[]', 1, ?, ?)
      `).run(hid, userId, h.title, h.category, now, now);
    }
  }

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
}

function assertTemplateAccessible(
  userRole: string,
  planCode: string,
  tpl: TemplateDbRow
): {error: string; message: string} | null {
  const isAdmin = userRole !== 'customer';
  if (!isAdmin && tpl.included_in_plan === 'pro' && planCode !== 'pro') {
    return {
      error: 'UPGRADE_REQUIRED',
      message: 'This template requires NexaDay Pro.',
    };
  }
  if (!isAdmin && tpl.included_in_plan === 'plus' && planCode === 'trial') {
    return {
      error: 'UPGRADE_REQUIRED',
      message: 'This template is included in NexaDay Plus and Pro.',
    };
  }
  return null;
}

productivityRouter.get('/templates/state', (req: AuthedRequest, res) => {
  const state = readUserTemplateState(req.user!.preferences_json);
  res.json({templateState: state});
});

productivityRouter.post('/templates/default', (req: AuthedRequest, res) => {
  const parsed = z.object({templateId: z.string().min(1).max(100)}).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error: 'INVALID_INPUT'});

  const {templateId} = parsed.data;
  const currentState = readUserTemplateState(req.user!.preferences_json);

  if (templateId === 'clean') {
    const nextState: UserTemplateState = {
      ...currentState,
      defaultTemplateId: 'clean',
      defaultTemplateTitle: 'Clean Default Workspace',
    };
    writeUserTemplateState(req.user!.id, nextState);
    return res.json({ok: true, templateState: nextState});
  }

  const db = getDb();
  const tpl = db
    .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
    .get(templateId) as TemplateDbRow | undefined;
  if (!tpl) return res.status(404).json({error: 'TEMPLATE_NOT_FOUND'});

  const denied = assertTemplateAccessible(req.user!.role, req.entitlement!.planCode, tpl);
  if (denied) return res.status(403).json(denied);

  const nextState: UserTemplateState = {
    ...currentState,
    defaultTemplateId: tpl.id,
    defaultTemplateTitle: tpl.title,
  };
  writeUserTemplateState(req.user!.id, nextState);
  return res.json({ok: true, templateState: nextState});
});

productivityRouter.post('/templates/apply/:id', (req: AuthedRequest, res) => {
  const db = getDb();
  const tpl = db
    .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
    .get(req.params.id) as TemplateDbRow | undefined;
  if (!tpl) return res.status(404).json({error: 'TEMPLATE_NOT_FOUND'});

  const denied = assertTemplateAccessible(req.user!.role, req.entitlement!.planCode, tpl);
  if (denied) return res.status(403).json(denied);

  try {
    const {projectId, snapshot} = applyTemplatePayload(req.user!.id, req.entitlement!, tpl);
    const currentState = readUserTemplateState(req.user!.preferences_json);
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
    writeUserTemplateState(req.user!.id, nextState);
    return res.status(201).json({ok: true, projectId, templateState: nextState});
  } catch (err) {
    const status = (err as {statusCode?: number}).statusCode || 400;
    const code = (err as {code?: string}).code || 'TEMPLATE_APPLY_FAILED';
    return res.status(status).json({error: code});
  }
});

productivityRouter.post('/templates/revert-default', (req: AuthedRequest, res) => {
  const db = getDb();
  const currentState = readUserTemplateState(req.user!.preferences_json);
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
    const removedCount = softDeleteTemplateSnapshots(req.user!.id, allSnapshots);
    const nextState: UserTemplateState = {
      defaultTemplateId: 'clean',
      defaultTemplateTitle: 'Clean Default Workspace',
      activeTemplate: null,
      previousTemplateId: null,
      previousTemplateTitle: null,
      appliedHistory: [],
    };
    writeUserTemplateState(req.user!.id, nextState);
    return res.json({ok: true, removedCount, templateState: nextState});
  }

  // Keep the most recent matching snapshot of the default template if intact, otherwise re-apply it
  const defaultSnaps = allSnapshots.filter((s) => s.templateId === currentState.defaultTemplateId);
  const keptDefaultSnap = defaultSnaps.length > 0 ? defaultSnaps[defaultSnaps.length - 1] : null;
  const snapshotsToRemove = allSnapshots.filter((s) => s !== keptDefaultSnap);
  const removedCount = softDeleteTemplateSnapshots(req.user!.id, snapshotsToRemove);

  let restoredActive = keptDefaultSnap;
  if (!restoredActive) {
    const defaultTpl = db
      .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
      .get(currentState.defaultTemplateId) as TemplateDbRow | undefined;
    if (defaultTpl) {
      const applied = applyTemplatePayload(req.user!.id, req.entitlement!, defaultTpl);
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
  writeUserTemplateState(req.user!.id, nextState);
  return res.json({ok: true, removedCount, templateState: nextState});
});

productivityRouter.post('/templates/revert-previous', (req: AuthedRequest, res) => {
  const db = getDb();
  const currentState = readUserTemplateState(req.user!.preferences_json);
  const activeSnap = currentState.activeTemplate;
  const removedCount = activeSnap ? softDeleteTemplateSnapshots(req.user!.id, [activeSnap]) : 0;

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
      const prevTpl = db
        .prepare('SELECT * FROM templates WHERE id = ? AND is_published = 1')
        .get(currentState.previousTemplateId) as TemplateDbRow | undefined;
      if (prevTpl) {
        const applied = applyTemplatePayload(req.user!.id, req.entitlement!, prevTpl);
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
  writeUserTemplateState(req.user!.id, nextState);
  return res.json({ok: true, removedCount, templateState: nextState});
});

// ---------- CLOUD SYNC PULL ----------
productivityRouter.get('/sync/pull', (req: AuthedRequest, res) => {
  const db = getDb();
  const uid = req.user!.id;
  res.json({
    syncedAt: new Date().toISOString(),
    tasks: (db.prepare('SELECT * FROM tasks WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapTaskRow),
    ideas: (db.prepare('SELECT * FROM ideas WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapIdeaRow),
    projects: (db.prepare('SELECT * FROM projects WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapProjectRow),
    goals: (db.prepare('SELECT * FROM goals WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapGoalRow),
    habits: (db.prepare('SELECT * FROM habits WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapHabitRow),
    notes: (db.prepare('SELECT * FROM notes WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapNoteRow),
    journal: (db.prepare('SELECT * FROM journal_entries WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapJournalRow),
    calendar: (db.prepare('SELECT * FROM calendar_events WHERE user_id = ?').all(uid) as Array<Record<string, unknown>>).map(mapEventRow),
  });
});

// ---------- ROW MAPPERS ----------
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
