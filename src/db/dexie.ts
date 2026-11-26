import Dexie, {type Table} from 'dexie';
import type {
  CalendarEventRecord,
  FocusSessionRecord,
  GoalRecord,
  HabitRecord,
  IdeaRecord,
  JournalRecord,
  NoteRecord,
  ProjectRecord,
  TaskRecord,
} from '../../shared/types';

export interface OfflineMeta {
  key: string;
  value: unknown;
}

export interface PendingMutation {
  id: string;
  entityType:
    | 'task'
    | 'idea'
    | 'project'
    | 'goal'
    | 'habit'
    | 'note'
    | 'journal'
    | 'calendar';
  action: 'create' | 'update' | 'delete';
  entityId: string;
  payload: unknown;
  createdAt: string;
}

export class NexaDayAccountDB extends Dexie {
  tasks!: Table<TaskRecord, string>;
  ideas!: Table<IdeaRecord, string>;
  projects!: Table<ProjectRecord, string>;
  goals!: Table<GoalRecord, string>;
  habits!: Table<HabitRecord, string>;
  notes!: Table<NoteRecord, string>;
  journal!: Table<JournalRecord, string>;
  calendar!: Table<CalendarEventRecord, string>;
  focusSessions!: Table<FocusSessionRecord, string>;
  mutations!: Table<PendingMutation, string>;
  meta!: Table<OfflineMeta, string>;

  constructor(userId: string) {
    // Isolate local IndexedDB strictly per authenticated account
    super(`NexaDayDB_${userId}`);
    this.version(1).stores({
      tasks: 'id, status, priority, dueDate, linkedProjectId, updatedAt',
      ideas: 'id, stage, category, isPinned, isFavorite, updatedAt',
      projects: 'id, status, deadline, updatedAt',
      goals: 'id, timeframe, status, updatedAt',
      habits: 'id, isArchived, updatedAt',
      notes: 'id, category, isPinned, updatedAt',
      journal: 'id, entryDate, period, updatedAt',
      calendar: 'id, startAt, updatedAt',
      focusSessions: 'id, startedAt, mode',
      mutations: 'id, entityType, createdAt',
      meta: 'key',
    });
  }
}

let activeDb: NexaDayAccountDB | null = null;
let activeDbUserId: string | null = null;

export function getAccountDexie(userId: string): NexaDayAccountDB {
  if (activeDb && activeDbUserId === userId) {
    return activeDb;
  }
  if (activeDb) {
    activeDb.close();
  }
  activeDb = new NexaDayAccountDB(userId);
  activeDbUserId = userId;
  return activeDb;
}

export function closeAccountDexie() {
  if (activeDb) {
    activeDb.close();
    activeDb = null;
    activeDbUserId = null;
  }
}
