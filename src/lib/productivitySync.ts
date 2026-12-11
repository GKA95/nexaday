import type {HabitRecord, IdeaRecord, TaskPriority, TaskRecord, TaskStatus} from '../../shared/types';
import {useAppStore} from '../store/useAppStore';
import {apiFetch, ApiError} from './api';
import {queueProductivityMutation} from './backgroundSync';
import {generateOfflineEntityId} from './syncDb';

function isOfflineOrTransientError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof ApiError) {
    return err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500;
  }
  return true;
}

function deriveLocalIdeaTitle(rawText: string, explicitTitle?: string): string {
  if (explicitTitle && explicitTitle.trim()) return explicitTitle.trim();
  const firstLine = rawText.split(/\r?\n/)[0].trim();
  if (firstLine.length <= 64) return firstLine || 'Untitled Idea';
  return `${firstLine.slice(0, 61).trim()}...`;
}

// ---------- TASKS ----------

export interface CreateTaskInput {
  title: string;
  description?: string;
  category?: string;
  tags?: string[];
  priority?: TaskPriority;
  status?: TaskStatus;
  startDate?: string | null;
  dueDate?: string | null;
  scheduledTime?: string | null;
  estimatedMinutes?: number;
  actualMinutes?: number;
  subtasks?: Array<{id: string; title: string; completed: boolean}>;
  dependencies?: string[];
  notes?: string;
  linkedIdeaId?: string | null;
  linkedProjectId?: string | null;
  linkedGoalId?: string | null;
  recurrenceRule?: string | null;
  reminderAt?: string | null;
  isTopPriority?: boolean;
}

export async function createTaskOfflineFirst(
  input: CreateTaskInput
): Promise<{task: TaskRecord; queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const id = generateOfflineEntityId('tsk');
  const now = new Date().toISOString();

  const optimistic: TaskRecord = {
    id,
    userId,
    title: input.title.trim(),
    description: input.description ?? '',
    category: input.category ?? 'General',
    tags: input.tags ?? [],
    priority: input.priority ?? 'medium',
    status: input.status ?? 'pending',
    startDate: input.startDate ?? null,
    dueDate: input.dueDate ?? null,
    scheduledTime: input.scheduledTime ?? null,
    estimatedMinutes: input.estimatedMinutes ?? 30,
    actualMinutes: input.actualMinutes ?? 0,
    subtasks: input.subtasks ?? [],
    dependencies: input.dependencies ?? [],
    notes: input.notes ?? '',
    linkedIdeaId: input.linkedIdeaId ?? null,
    linkedProjectId: input.linkedProjectId ?? null,
    linkedGoalId: input.linkedGoalId ?? null,
    recurrenceRule: input.recurrenceRule ?? null,
    reminderAt: input.reminderAt ?? null,
    isTopPriority: input.isTopPriority ?? false,
    revision: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    completedAt: input.status === 'completed' ? now : null,
  };

  store.upsertTaskLocal(optimistic);
  const payload = {...input, id, title: optimistic.title};

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'task',
      action: 'create',
      entityId: id,
      endpoint: '/api/productivity/tasks',
      method: 'POST',
      payload,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {task: optimistic, queued: true};
  }

  try {
    const res = await apiFetch<{task: TaskRecord}>('/api/productivity/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.task) {
      store.upsertTaskLocal(res.task);
      return {task: res.task, queued: false};
    }
    return {task: optimistic, queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      store.removeTaskLocal(id);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'task',
      action: 'create',
      entityId: id,
      endpoint: '/api/productivity/tasks',
      method: 'POST',
      payload,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {task: optimistic, queued: true};
  }
}

export async function updateTaskOfflineFirst(
  id: string,
  patch: Partial<TaskRecord> & Record<string, unknown>
): Promise<{task: TaskRecord | null; queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const existing = store.tasks.find((t) => t.id === id);
  const now = new Date().toISOString();

  const optimistic: TaskRecord | null = existing
    ? {
        ...existing,
        ...patch,
        completedAt:
          patch.status === 'completed'
            ? existing.completedAt || now
            : patch.status
              ? null
              : existing.completedAt,
        updatedAt: now,
      }
    : null;

  if (optimistic) {
    store.upsertTaskLocal(optimistic);
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'task',
      action: 'update',
      entityId: id,
      endpoint: `/api/productivity/tasks/${id}`,
      method: 'PATCH',
      payload: patch,
      snapshot: optimistic as unknown as Record<string, unknown> | null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {task: optimistic, queued: true};
  }

  try {
    const res = await apiFetch<{task: TaskRecord}>(`/api/productivity/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.task) {
      store.upsertTaskLocal(res.task);
      return {task: res.task, queued: false};
    }
    return {task: optimistic, queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      if (existing) store.upsertTaskLocal(existing);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'task',
      action: 'update',
      entityId: id,
      endpoint: `/api/productivity/tasks/${id}`,
      method: 'PATCH',
      payload: patch,
      snapshot: optimistic as unknown as Record<string, unknown> | null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {task: optimistic, queued: true};
  }
}

export async function deleteTaskOfflineFirst(id: string): Promise<{queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const existing = store.tasks.find((t) => t.id === id);
  store.removeTaskLocal(id);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'task',
      action: 'delete',
      entityId: id,
      endpoint: `/api/productivity/tasks/${id}`,
      method: 'DELETE',
      payload: null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {queued: true};
  }

  try {
    await apiFetch(`/api/productivity/tasks/${id}`, {method: 'DELETE'});
    return {queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      if (existing) store.upsertTaskLocal(existing);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'task',
      action: 'delete',
      entityId: id,
      endpoint: `/api/productivity/tasks/${id}`,
      method: 'DELETE',
      payload: null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {queued: true};
  }
}

// ---------- HABITS ----------

export interface CreateHabitInput {
  title: string;
  category?: string;
  scheduleType?: 'daily' | 'weekdays' | 'weekly_target';
  scheduledDays?: number[];
  weeklyTarget?: number;
  reminderTime?: string | null;
  isPaused?: boolean;
  isArchived?: boolean;
  completedDates?: string[];
}

export async function createHabitOfflineFirst(
  input: CreateHabitInput
): Promise<{habit: HabitRecord; queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const id = generateOfflineEntityId('hab');
  const now = new Date().toISOString();

  const optimistic: HabitRecord = {
    id,
    userId,
    title: input.title.trim(),
    category: input.category ?? 'Health & Focus',
    scheduleType: input.scheduleType ?? 'daily',
    scheduledDays: input.scheduledDays ?? [0, 1, 2, 3, 4, 5, 6],
    weeklyTarget: input.weeklyTarget ?? 7,
    reminderTime: input.reminderTime ?? null,
    isPaused: input.isPaused ?? false,
    isArchived: input.isArchived ?? false,
    completedDates: input.completedDates ?? [],
    revision: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  store.upsertHabitLocal(optimistic);
  const payload = {...input, id, title: optimistic.title};

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'habit',
      action: 'create',
      entityId: id,
      endpoint: '/api/productivity/habits',
      method: 'POST',
      payload,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {habit: optimistic, queued: true};
  }

  try {
    const res = await apiFetch<{habit: HabitRecord}>('/api/productivity/habits', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.habit) {
      store.upsertHabitLocal(res.habit);
      return {habit: res.habit, queued: false};
    }
    return {habit: optimistic, queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      store.removeHabitLocal(id);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'habit',
      action: 'create',
      entityId: id,
      endpoint: '/api/productivity/habits',
      method: 'POST',
      payload,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {habit: optimistic, queued: true};
  }
}

export async function updateHabitOfflineFirst(
  id: string,
  patch: Partial<HabitRecord> & Record<string, unknown>
): Promise<{habit: HabitRecord | null; queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const existing = store.habits.find((h) => h.id === id);
  const now = new Date().toISOString();

  const optimistic: HabitRecord | null = existing
    ? {
        ...existing,
        ...patch,
        updatedAt: now,
      }
    : null;

  if (optimistic) {
    store.upsertHabitLocal(optimistic);
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'habit',
      action: 'update',
      entityId: id,
      endpoint: `/api/productivity/habits/${id}`,
      method: 'PATCH',
      payload: patch,
      snapshot: optimistic as unknown as Record<string, unknown> | null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {habit: optimistic, queued: true};
  }

  try {
    const res = await apiFetch<{habit: HabitRecord}>(`/api/productivity/habits/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.habit) {
      store.upsertHabitLocal(res.habit);
      return {habit: res.habit, queued: false};
    }
    return {habit: optimistic, queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      if (existing) store.upsertHabitLocal(existing);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'habit',
      action: 'update',
      entityId: id,
      endpoint: `/api/productivity/habits/${id}`,
      method: 'PATCH',
      payload: patch,
      snapshot: optimistic as unknown as Record<string, unknown> | null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {habit: optimistic, queued: true};
  }
}

export async function deleteHabitOfflineFirst(id: string): Promise<{queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const existing = store.habits.find((h) => h.id === id);
  store.removeHabitLocal(id);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'habit',
      action: 'delete',
      entityId: id,
      endpoint: `/api/productivity/habits/${id}`,
      method: 'DELETE',
      payload: null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {queued: true};
  }

  try {
    await apiFetch(`/api/productivity/habits/${id}`, {method: 'DELETE'});
    return {queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      if (existing) store.upsertHabitLocal(existing);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'habit',
      action: 'delete',
      entityId: id,
      endpoint: `/api/productivity/habits/${id}`,
      method: 'DELETE',
      payload: null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {queued: true};
  }
}

// ---------- IDEAS ----------

export interface CreateIdeaInput {
  title?: string;
  rawText: string;
  description?: string;
  problemIdentified?: string;
  proposedSolution?: string;
  targetAudience?: string;
  challenges?: string;
  category?: string;
  priority?: TaskPriority;
  stage?: string;
  implementationSteps?: string[];
  researchNotes?: string;
}

export async function createIdeaOfflineFirst(
  input: CreateIdeaInput
): Promise<{idea: IdeaRecord; queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const id = generateOfflineEntityId('idea');
  const now = new Date().toISOString();
  const title = deriveLocalIdeaTitle(input.rawText, input.title);

  const optimistic: IdeaRecord = {
    id,
    userId,
    title,
    rawText: input.rawText.trim(),
    description: input.description || input.rawText.trim(),
    problemIdentified: input.problemIdentified ?? '',
    proposedSolution: input.proposedSolution ?? '',
    targetAudience: input.targetAudience ?? '',
    inspirationSource: '',
    category: input.category ?? 'Other',
    tags: [],
    stage: input.stage ?? 'Captured',
    priority: input.priority ?? 'medium',
    importanceScore: 3,
    feasibilityScore: 3,
    uniquenessScore: 3,
    impactScore: 3,
    interestScore: 3,
    estimatedCost: '',
    potentialRevenue: '',
    requiredResources: '',
    challenges: input.challenges ?? '',
    researchNotes: input.researchNotes ?? '',
    referenceLinks: [],
    implementationSteps: input.implementationSteps ?? [],
    relatedIdeaIds: [],
    isFavorite: false,
    isPinned: false,
    revision: 1,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  store.upsertIdeaLocal(optimistic);
  const payload = {
    ...input,
    id,
    title: input.title?.trim() || undefined,
    rawText: optimistic.rawText,
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'idea',
      action: 'create',
      entityId: id,
      endpoint: '/api/productivity/ideas',
      method: 'POST',
      payload,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {idea: optimistic, queued: true};
  }

  try {
    const res = await apiFetch<{idea: IdeaRecord}>('/api/productivity/ideas', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.idea) {
      store.upsertIdeaLocal(res.idea);
      return {idea: res.idea, queued: false};
    }
    return {idea: optimistic, queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      store.removeIdeaLocal(id);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'idea',
      action: 'create',
      entityId: id,
      endpoint: '/api/productivity/ideas',
      method: 'POST',
      payload,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {idea: optimistic, queued: true};
  }
}

export async function updateIdeaOfflineFirst(
  idea: IdeaRecord
): Promise<{idea: IdeaRecord; queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const existing = store.ideas.find((i) => i.id === idea.id);
  const optimistic: IdeaRecord = {
    ...idea,
    updatedAt: new Date().toISOString(),
  };

  store.upsertIdeaLocal(optimistic);

  const patch = {
    title: optimistic.title,
    rawText: optimistic.rawText,
    description: optimistic.description,
    problemIdentified: optimistic.problemIdentified,
    proposedSolution: optimistic.proposedSolution,
    targetAudience: optimistic.targetAudience,
    category: optimistic.category,
    stage: optimistic.stage,
    importanceScore: optimistic.importanceScore,
    feasibilityScore: optimistic.feasibilityScore,
    uniquenessScore: optimistic.uniquenessScore,
    impactScore: optimistic.impactScore,
    interestScore: optimistic.interestScore,
    estimatedCost: optimistic.estimatedCost,
    potentialRevenue: optimistic.potentialRevenue,
    requiredResources: optimistic.requiredResources,
    challenges: optimistic.challenges,
    researchNotes: optimistic.researchNotes,
    implementationSteps: optimistic.implementationSteps,
    isFavorite: optimistic.isFavorite,
    isPinned: optimistic.isPinned,
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'idea',
      action: 'update',
      entityId: optimistic.id,
      endpoint: `/api/productivity/ideas/${optimistic.id}`,
      method: 'PATCH',
      payload: patch,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {idea: optimistic, queued: true};
  }

  try {
    const res = await apiFetch<{idea: IdeaRecord}>(`/api/productivity/ideas/${optimistic.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (res.idea) {
      store.upsertIdeaLocal(res.idea);
      return {idea: res.idea, queued: false};
    }
    return {idea: optimistic, queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      if (existing) store.upsertIdeaLocal(existing);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'idea',
      action: 'update',
      entityId: optimistic.id,
      endpoint: `/api/productivity/ideas/${optimistic.id}`,
      method: 'PATCH',
      payload: patch,
      snapshot: optimistic as unknown as Record<string, unknown>,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {idea: optimistic, queued: true};
  }
}

export async function deleteIdeaOfflineFirst(id: string): Promise<{queued: boolean}> {
  const store = useAppStore.getState();
  const userId = store.user?.id || 'local';
  const existing = store.ideas.find((i) => i.id === id);
  store.removeIdeaLocal(id);

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const q = await queueProductivityMutation({
      userId,
      entityType: 'idea',
      action: 'delete',
      entityId: id,
      endpoint: `/api/productivity/ideas/${id}`,
      method: 'DELETE',
      payload: null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {queued: true};
  }

  try {
    await apiFetch(`/api/productivity/ideas/${id}`, {method: 'DELETE'});
    return {queued: false};
  } catch (err) {
    if (!isOfflineOrTransientError(err)) {
      if (existing) store.upsertIdeaLocal(existing);
      throw err;
    }
    const q = await queueProductivityMutation({
      userId,
      entityType: 'idea',
      action: 'delete',
      entityId: id,
      endpoint: `/api/productivity/ideas/${id}`,
      method: 'DELETE',
      payload: null,
    });
    store.setPendingSyncCount(q.pendingCount);
    return {queued: true};
  }
}
