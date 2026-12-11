import {create} from 'zustand';
import type {
  CalendarEventRecord,
  DailyFocusHistoryItem,
  DailyFocusRecord,
  EntitlementSummary,
  FocusSessionRecord,
  GoalRecord,
  HabitRecord,
  IdeaRecord,
  JournalRecord,
  NoteRecord,
  ProjectRecord,
  TaskRecord,
} from '../../shared/types';
import {closeAccountDexie, getAccountDexie} from '../db/dexie';
import {apiFetch, ApiError, setMemoryAuthToken} from '../lib/api';
import {flushProductivityOutbox, notifyServiceWorkerSyncUser} from '../lib/backgroundSync';
import {applyPendingOutboxToArrays, getPendingOutboxCount} from '../lib/syncDb';

export interface ClientUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: string;
  occupation: string;
  objectives: string;
  workingHoursStart: string;
  workingHoursEnd: string;
  timezone: string;
  theme: 'light' | 'dark' | 'system';
  onboardingCompleted: boolean;
  referralCode: string | null;
  preferences: Record<string, unknown>;
  createdAt: string;
}

interface AppState {
  authLoading: boolean;
  authenticated: boolean;
  user: ClientUser | null;
  entitlement: EntitlementSummary | null;
  theme: 'light' | 'dark' | 'system';
  isDark: boolean;
  lastSyncAt: string | null;
  syncing: boolean;
  pendingSyncCount: number;
  setPendingSyncCount: (count: number) => void;
  refreshPendingSyncCount: () => Promise<void>;
  tasks: TaskRecord[];
  ideas: IdeaRecord[];
  projects: ProjectRecord[];
  goals: GoalRecord[];
  habits: HabitRecord[];
  notes: NoteRecord[];
  journal: JournalRecord[];
  calendar: CalendarEventRecord[];
  focusSessions: FocusSessionRecord[];
  toastMessage: string | null;
  setTheme: (theme: 'light' | 'dark' | 'system') => void;
  toggleTheme: () => void;
  showToast: (msg: string) => void;
  clearToast: () => void;
  bootstrapAuth: (opts?: {silent?: boolean}) => Promise<void>;
  setSessionFromAuth: (user: ClientUser, entitlement: EntitlementSummary, token?: string) => Promise<void>;
  setAiCreditsBalance: (balance: number) => void;
  logout: () => Promise<void>;
  refreshWorkspaceData: (opts?: {silent?: boolean}) => Promise<void>;
  setDailyFocus: (focus: DailyFocusRecord | null) => Promise<void>;
  removeDailyFocusHistoryItem: (date: string) => Promise<void>;
  upsertTaskLocal: (task: TaskRecord) => void;
  removeTaskLocal: (id: string) => void;
  upsertIdeaLocal: (idea: IdeaRecord) => void;
  removeIdeaLocal: (id: string) => void;
  upsertProjectLocal: (project: ProjectRecord) => void;
  removeProjectLocal: (id: string) => void;
  upsertGoalLocal: (goal: GoalRecord) => void;
  removeGoalLocal: (id: string) => void;
  upsertHabitLocal: (habit: HabitRecord) => void;
  removeHabitLocal: (id: string) => void;
  upsertNoteLocal: (note: NoteRecord) => void;
  removeNoteLocal: (id: string) => void;
  upsertJournalLocal: (entry: JournalRecord) => void;
  removeJournalLocal: (id: string) => void;
  upsertEventLocal: (ev: CalendarEventRecord) => void;
  removeEventLocal: (id: string) => void;
  addFocusSessionLocal: (session: FocusSessionRecord) => void;
  setTasks: (tasks: TaskRecord[]) => void;
  setIdeas: (ideas: IdeaRecord[]) => void;
  setProjects: (projects: ProjectRecord[]) => void;
  setGoals: (goals: GoalRecord[]) => void;
  setHabits: (habits: HabitRecord[]) => void;
  setNotes: (notes: NoteRecord[]) => void;
  setJournal: (journal: JournalRecord[]) => void;
  setCalendar: (calendar: CalendarEventRecord[]) => void;
  setFocusSessions: (sessions: FocusSessionRecord[]) => void;
}

export function resolveIsDark(theme: 'light' | 'dark' | 'system'): boolean {
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  return theme === 'dark' || (theme === 'system' && prefersDark);
}

function applyThemeToDom(theme: 'light' | 'dark' | 'system'): boolean {
  const shouldDark = resolveIsDark(theme);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', shouldDark);
    root.style.colorScheme = shouldDark ? 'dark' : 'light';
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', shouldDark ? '#0B1220' : '#F8FAFC');
    }
  }
  try {
    localStorage.setItem('nexaday_theme', theme);
  } catch {
    // ignore storage restriction
  }
  return shouldDark;
}

const initialTheme = (() => {
  try {
    const saved = localStorage.getItem('nexaday_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore
  }
  return 'system';
})();

const initialIsDark = typeof document !== 'undefined' ? applyThemeToDom(initialTheme) : false;
let inFlightPull: Promise<void> | null = null;

export const useAppStore = create<AppState>((set, get) => ({
  authLoading: true,
  authenticated: false,
  user: null,
  entitlement: null,
  theme: initialTheme,
  isDark: initialIsDark,
  lastSyncAt: null,
  syncing: false,
  pendingSyncCount: 0,
  setPendingSyncCount: (count) => set({pendingSyncCount: Math.max(0, count)}),
  refreshPendingSyncCount: async () => {
    const uid = get().user?.id;
    const count = await getPendingOutboxCount(uid).catch(() => 0);
    set({pendingSyncCount: count});
  },
  tasks: [],
  ideas: [],
  projects: [],
  goals: [],
  habits: [],
  notes: [],
  journal: [],
  calendar: [],
  focusSessions: [],
  toastMessage: null,

  setTheme: (theme) => {
    const isDark = applyThemeToDom(theme);
    set({theme, isDark});
    if (get().authenticated) {
      apiFetch('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({theme}),
      }).catch(() => {});
    }
  },

  toggleTheme: () => {
    const currentlyDark = resolveIsDark(get().theme);
    get().setTheme(currentlyDark ? 'light' : 'dark');
  },

  showToast: (msg) => {
    set({toastMessage: msg});
    setTimeout(() => {
      if (get().toastMessage === msg) {
        set({toastMessage: null});
      }
    }, 4000);
  },

  clearToast: () => set({toastMessage: null}),

  bootstrapAuth: async (opts) => {
    const wasAuthenticated = get().authenticated;
    if (!opts?.silent && !wasAuthenticated) {
      set({authLoading: true});
    }
    try {
      const data = await apiFetch<{
        authenticated: boolean;
        user: ClientUser | null;
        entitlement: EntitlementSummary | null;
      }>('/api/auth/me');

      if (data.authenticated && data.user && data.entitlement) {
        const localSaved = (() => {
          try {
            return localStorage.getItem('nexaday_theme');
          } catch {
            return null;
          }
        })();
        const effectiveTheme =
          data.user.theme && data.user.theme !== 'system'
            ? data.user.theme
            : localSaved === 'light' || localSaved === 'dark'
              ? localSaved
              : data.user.theme || get().theme;
        const isDark = applyThemeToDom(effectiveTheme);
        try {
          localStorage.setItem('nexaday_last_uid', data.user.id);
        } catch {
          // ignore storage restriction
        }
        set({
          authenticated: true,
          user: data.user,
          entitlement: data.entitlement,
          theme: effectiveTheme,
          isDark,
          authLoading: false,
        });

        // Cache offline user & entitlement in Dexie for offline mobile PWA launches
        const dexie = getAccountDexie(data.user.id);
        await Promise.all([
          dexie.meta.put({key: 'offlineUser', value: data.user}),
          dexie.meta.put({key: 'entitlement', value: data.entitlement}),
          notifyServiceWorkerSyncUser(data.user.id),
        ]);
        await get().refreshPendingSyncCount();

        if (!opts?.silent && !wasAuthenticated && data.entitlement.hasProductivityAccess) {
          await get().refreshWorkspaceData();
        }
      } else {
        try {
          localStorage.removeItem('nexaday_last_uid');
        } catch {
          // ignore
        }
        set({authenticated: false, user: null, entitlement: null, authLoading: false});
      }
    } catch {
      // Offline fallback: hydrate installed PWA directly from per-account IndexedDB cache
      try {
        const lastUid = localStorage.getItem('nexaday_last_uid');
        if (lastUid) {
          const dexie = getAccountDexie(lastUid);
          const [cachedUserMeta, cachedEntitlementMeta] = await Promise.all([
            dexie.meta.get('offlineUser'),
            dexie.meta.get('entitlement'),
          ]);
          const cachedUser = cachedUserMeta?.value as ClientUser | undefined;
          const cachedEntitlement = cachedEntitlementMeta?.value as EntitlementSummary | undefined;
          const notExpired =
            !cachedEntitlement?.offlineTokenExpiresAt ||
            new Date(cachedEntitlement.offlineTokenExpiresAt).getTime() > Date.now();

          if (cachedUser && cachedEntitlement?.hasProductivityAccess && notExpired) {
            const effectiveTheme = cachedUser.theme || get().theme;
            const isDark = applyThemeToDom(effectiveTheme);
            set({
              authenticated: true,
              user: cachedUser,
              entitlement: cachedEntitlement,
              theme: effectiveTheme,
              isDark,
              authLoading: false,
            });
            await notifyServiceWorkerSyncUser(cachedUser.id);
            await get().refreshPendingSyncCount();
            await get().refreshWorkspaceData();
            return;
          }
        }
      } catch {
        // ignore offline fallback read errors
      }
      set({authLoading: false});
    }
  },

  setSessionFromAuth: async (user, entitlement, token) => {
    if (token) setMemoryAuthToken(token);
    const localSaved = (() => {
      try {
        return localStorage.getItem('nexaday_theme');
      } catch {
        return null;
      }
    })();
    const effectiveTheme =
      user.theme && user.theme !== 'system'
        ? user.theme
        : localSaved === 'light' || localSaved === 'dark'
          ? localSaved
          : user.theme || get().theme;
    const isDark = applyThemeToDom(effectiveTheme);
    try {
      localStorage.setItem('nexaday_last_uid', user.id);
    } catch {
      // ignore storage restriction
    }
    set({
      authenticated: true,
      user,
      entitlement,
      theme: effectiveTheme,
      isDark,
      authLoading: false,
    });
    const dexie = getAccountDexie(user.id);
    await Promise.all([
      dexie.meta.put({key: 'offlineUser', value: user}),
      dexie.meta.put({key: 'entitlement', value: entitlement}),
      notifyServiceWorkerSyncUser(user.id),
    ]);
    await get().refreshPendingSyncCount();
    if (entitlement.hasProductivityAccess) {
      await get().refreshWorkspaceData();
    }
  },

  setAiCreditsBalance: (balance) => {
    set((s) =>
      s.entitlement
        ? {entitlement: {...s.entitlement, aiCreditsBalance: Math.max(0, balance)}}
        : s
    );
  },

  logout: async () => {
    try {
      await apiFetch('/api/auth/logout', {method: 'POST'});
    } catch {
      // ignore
    }
    try {
      localStorage.removeItem('nexaday_last_uid');
    } catch {
      // ignore
    }
    setMemoryAuthToken(null);
    await notifyServiceWorkerSyncUser(null);
    closeAccountDexie();
    set({
      authenticated: false,
      user: null,
      entitlement: null,
      pendingSyncCount: 0,
      tasks: [],
      ideas: [],
      projects: [],
      goals: [],
      habits: [],
      notes: [],
      journal: [],
      calendar: [],
      focusSessions: [],
      lastSyncAt: null,
    });
  },

  refreshWorkspaceData: async (opts) => {
    const {user, entitlement} = get();
    if (!user || !entitlement?.hasProductivityAccess) return;

    const dexie = getAccountDexie(user.id);
    if (!opts?.silent) {
      // Load local IndexedDB records first for instant offline-first UI responsiveness
      const [
        localTasks,
        localIdeas,
        localProjects,
        localGoals,
        localHabits,
        localNotes,
        localJournal,
        localCalendar,
        localFocus,
        localDailyFocusMeta,
        localDailyFocusHistoryMeta,
      ] = await Promise.all([
        dexie.tasks.toArray(),
        dexie.ideas.toArray(),
        dexie.projects.toArray(),
        dexie.goals.toArray(),
        dexie.habits.toArray(),
        dexie.notes.toArray(),
        dexie.journal.toArray(),
        dexie.calendar.toArray(),
        dexie.focusSessions.toArray(),
        dexie.meta.get('dailyFocus'),
        dexie.meta.get('dailyFocusHistory'),
      ]);

      const localDailyFocus = (localDailyFocusMeta?.value as DailyFocusRecord | null | undefined) ?? undefined;
      const serverDailyFocus = (user.preferences?.dailyFocus as DailyFocusRecord | null | undefined) ?? undefined;
      const mergedDailyFocus =
        localDailyFocus &&
        (!serverDailyFocus || localDailyFocus.updatedAt > serverDailyFocus.updatedAt)
          ? localDailyFocus
          : serverDailyFocus;

      const localHistory = Array.isArray(localDailyFocusHistoryMeta?.value)
        ? (localDailyFocusHistoryMeta.value as DailyFocusHistoryItem[])
        : [];
      const serverHistory = Array.isArray(user.preferences?.dailyFocusHistory)
        ? (user.preferences.dailyFocusHistory as DailyFocusHistoryItem[])
        : [];

      const historyByDate = new Map<string, DailyFocusHistoryItem>();
      for (const item of [...serverHistory, ...localHistory]) {
        if (!item?.date || !item?.text?.trim()) continue;
        const existing = historyByDate.get(item.date);
        if (!existing || item.completedAt > existing.completedAt) {
          historyByDate.set(item.date, item);
        }
      }
      if (mergedDailyFocus?.completed && mergedDailyFocus.text?.trim()) {
        const existing = historyByDate.get(mergedDailyFocus.date);
        if (!existing || mergedDailyFocus.updatedAt > existing.completedAt) {
          historyByDate.set(mergedDailyFocus.date, {
            date: mergedDailyFocus.date,
            text: mergedDailyFocus.text,
            completedAt: mergedDailyFocus.updatedAt,
          });
        }
      }
      const mergedHistory = Array.from(historyByDate.values())
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 180);

      const mergedUser = {
        ...user,
        preferences: {
          ...user.preferences,
          ...(mergedDailyFocus !== undefined ? {dailyFocus: mergedDailyFocus} : {}),
          ...(mergedHistory.length > 0 ? {dailyFocusHistory: mergedHistory} : {}),
        },
      };

      set({
        user: mergedUser,
        tasks: localTasks.filter((r) => !r.deletedAt),
        ideas: localIdeas.filter((r) => !r.deletedAt),
        projects: localProjects.filter((r) => !r.deletedAt),
        goals: localGoals.filter((r) => !r.deletedAt),
        habits: localHabits.filter((r) => !r.deletedAt),
        notes: localNotes.filter((r) => !r.deletedAt),
        journal: localJournal.filter((r) => !r.deletedAt),
        calendar: localCalendar.filter((r) => !r.deletedAt),
        focusSessions: localFocus,
      });
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (inFlightPull) return inFlightPull;

    if (!opts?.silent) set({syncing: true});
    inFlightPull = (async () => {
      try {
        // Flush any queued offline mutations before pulling canonical state
        const replayRes = await flushProductivityOutbox(user.id);
        set({pendingSyncCount: replayRes.remainingCount});

        const [pull, focusRes] = await Promise.all([
          apiFetch<{
            syncedAt: string;
            tasks: TaskRecord[];
            ideas: IdeaRecord[];
            projects: ProjectRecord[];
            goals: GoalRecord[];
            habits: HabitRecord[];
            notes: NoteRecord[];
            journal: JournalRecord[];
            calendar: CalendarEventRecord[];
          }>('/api/productivity/sync/pull'),
          apiFetch<{sessions: FocusSessionRecord[]}>('/api/productivity/focus'),
        ]);

        // Reconcile any un-synced/offline mutations onto pulled arrays so offline edits are never clobbered
        const reconciled = await applyPendingOutboxToArrays(user.id, {
          tasks: pull.tasks,
          ideas: pull.ideas,
          habits: pull.habits,
        });

        await dexie.transaction(
          'rw',
          [
            dexie.tasks,
            dexie.ideas,
            dexie.projects,
            dexie.goals,
            dexie.habits,
            dexie.notes,
            dexie.journal,
            dexie.calendar,
            dexie.focusSessions,
          ],
          async () => {
            await Promise.all([
              dexie.tasks.clear(),
              dexie.ideas.clear(),
              dexie.projects.clear(),
              dexie.goals.clear(),
              dexie.habits.clear(),
              dexie.notes.clear(),
              dexie.journal.clear(),
              dexie.calendar.clear(),
              dexie.focusSessions.clear(),
            ]);
            await Promise.all([
              dexie.tasks.bulkPut(reconciled.tasks),
              dexie.ideas.bulkPut(reconciled.ideas),
              dexie.projects.bulkPut(pull.projects),
              dexie.goals.bulkPut(pull.goals),
              dexie.habits.bulkPut(reconciled.habits),
              dexie.notes.bulkPut(pull.notes),
              dexie.journal.bulkPut(pull.journal),
              dexie.calendar.bulkPut(pull.calendar),
              dexie.focusSessions.bulkPut(focusRes.sessions),
            ]);
          }
        );

        set({
          tasks: reconciled.tasks.filter((r) => !r.deletedAt),
          ideas: reconciled.ideas.filter((r) => !r.deletedAt),
          projects: pull.projects.filter((r) => !r.deletedAt),
          goals: pull.goals.filter((r) => !r.deletedAt),
          habits: reconciled.habits.filter((r) => !r.deletedAt),
          notes: pull.notes.filter((r) => !r.deletedAt),
          journal: pull.journal.filter((r) => !r.deletedAt),
          calendar: pull.calendar.filter((r) => !r.deletedAt),
          focusSessions: focusRes.sessions,
          lastSyncAt: pull.syncedAt,
          syncing: false,
        });
      } catch (err) {
        set({syncing: false});
        if (err instanceof ApiError && err.code === 'SUBSCRIPTION_REQUIRED') {
          await get().bootstrapAuth({silent: true});
        }
      } finally {
        inFlightPull = null;
      }
    })();

    return inFlightPull;
  },

  setDailyFocus: async (focus) => {
    const currentUser = get().user;
    if (!currentUser) return;

    const currentFocus = currentUser.preferences?.dailyFocus as DailyFocusRecord | null | undefined;
    const existingHistory = Array.isArray(currentUser.preferences?.dailyFocusHistory)
      ? (currentUser.preferences.dailyFocusHistory as DailyFocusHistoryItem[])
      : [];

    let nextHistory = [...existingHistory];
    if (focus && focus.text.trim()) {
      if (focus.completed) {
        nextHistory = [
          {date: focus.date, text: focus.text.trim(), completedAt: focus.updatedAt},
          ...nextHistory.filter((item) => item.date !== focus.date),
        ];
      } else {
        nextHistory = nextHistory.filter((item) => item.date !== focus.date);
      }
    } else if (focus === null && currentFocus?.date) {
      nextHistory = nextHistory.filter((item) => item.date !== currentFocus.date);
    }

    nextHistory = nextHistory.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 180);

    const optimisticUser: ClientUser = {
      ...currentUser,
      preferences: {
        ...currentUser.preferences,
        dailyFocus: focus,
        dailyFocusHistory: nextHistory,
      },
    };
    set({user: optimisticUser});

    const dexie = getAccountDexie(currentUser.id);
    await Promise.all([
      dexie.meta.put({key: 'dailyFocus', value: focus}),
      dexie.meta.put({key: 'dailyFocusHistory', value: nextHistory}),
      dexie.meta.put({key: 'offlineUser', value: optimisticUser}),
    ]);

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    try {
      const res = await apiFetch<{user: ClientUser}>('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          preferences: {dailyFocus: focus, dailyFocusHistory: nextHistory},
        }),
      });
      set({user: res.user});
      await dexie.meta.put({key: 'offlineUser', value: res.user});
    } catch {
      // Offline or transient failure remains saved in Dexie meta for this session
    }
  },

  removeDailyFocusHistoryItem: async (date) => {
    const currentUser = get().user;
    if (!currentUser) return;

    const existingHistory = Array.isArray(currentUser.preferences?.dailyFocusHistory)
      ? (currentUser.preferences.dailyFocusHistory as DailyFocusHistoryItem[])
      : [];
    const nextHistory = existingHistory.filter((item) => item.date !== date);
    const currentFocus = currentUser.preferences?.dailyFocus as DailyFocusRecord | null | undefined;
    const nextFocus =
      currentFocus && currentFocus.date === date
        ? {...currentFocus, completed: false, updatedAt: new Date().toISOString()}
        : currentFocus;

    const optimisticUser: ClientUser = {
      ...currentUser,
      preferences: {
        ...currentUser.preferences,
        ...(nextFocus !== undefined ? {dailyFocus: nextFocus} : {}),
        dailyFocusHistory: nextHistory,
      },
    };
    set({user: optimisticUser});

    const dexie = getAccountDexie(currentUser.id);
    await Promise.all([
      ...(nextFocus !== undefined ? [dexie.meta.put({key: 'dailyFocus', value: nextFocus})] : []),
      dexie.meta.put({key: 'dailyFocusHistory', value: nextHistory}),
    ]);

    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    try {
      const res = await apiFetch<{user: ClientUser}>('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          preferences: {
            ...(nextFocus !== undefined ? {dailyFocus: nextFocus} : {}),
            dailyFocusHistory: nextHistory,
          },
        }),
      });
      set({user: res.user});
    } catch {
      // Saved in Dexie meta
    }
  },

  upsertTaskLocal: (task) => {
    set((s) => ({
      tasks: [task, ...s.tasks.filter((t) => t.id !== task.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).tasks.put(task).catch(() => {});
  },
  removeTaskLocal: (id) => {
    set((s) => ({tasks: s.tasks.filter((t) => t.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).tasks.delete(id).catch(() => {});
  },
  upsertIdeaLocal: (idea) => {
    set((s) => ({
      ideas: [idea, ...s.ideas.filter((i) => i.id !== idea.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).ideas.put(idea).catch(() => {});
  },
  removeIdeaLocal: (id) => {
    set((s) => ({ideas: s.ideas.filter((i) => i.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).ideas.delete(id).catch(() => {});
  },
  upsertProjectLocal: (project) => {
    set((s) => ({
      projects: [project, ...s.projects.filter((p) => p.id !== project.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).projects.put(project).catch(() => {});
  },
  removeProjectLocal: (id) => {
    set((s) => ({projects: s.projects.filter((p) => p.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).projects.delete(id).catch(() => {});
  },
  upsertGoalLocal: (goal) => {
    set((s) => ({
      goals: [goal, ...s.goals.filter((g) => g.id !== goal.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).goals.put(goal).catch(() => {});
  },
  removeGoalLocal: (id) => {
    set((s) => ({goals: s.goals.filter((g) => g.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).goals.delete(id).catch(() => {});
  },
  upsertHabitLocal: (habit) => {
    set((s) => ({
      habits: [habit, ...s.habits.filter((h) => h.id !== habit.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).habits.put(habit).catch(() => {});
  },
  removeHabitLocal: (id) => {
    set((s) => ({habits: s.habits.filter((h) => h.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).habits.delete(id).catch(() => {});
  },
  upsertNoteLocal: (note) => {
    set((s) => ({
      notes: [note, ...s.notes.filter((n) => n.id !== note.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).notes.put(note).catch(() => {});
  },
  removeNoteLocal: (id) => {
    set((s) => ({notes: s.notes.filter((n) => n.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).notes.delete(id).catch(() => {});
  },
  upsertJournalLocal: (entry) => {
    set((s) => ({
      journal: [entry, ...s.journal.filter((j) => j.id !== entry.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).journal.put(entry).catch(() => {});
  },
  removeJournalLocal: (id) => {
    set((s) => ({journal: s.journal.filter((j) => j.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).journal.delete(id).catch(() => {});
  },
  upsertEventLocal: (ev) => {
    set((s) => ({
      calendar: [...s.calendar.filter((c) => c.id !== ev.id), ev].sort((a, b) =>
        a.startAt.localeCompare(b.startAt)
      ),
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).calendar.put(ev).catch(() => {});
  },
  removeEventLocal: (id) => {
    set((s) => ({calendar: s.calendar.filter((c) => c.id !== id)}));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).calendar.delete(id).catch(() => {});
  },
  addFocusSessionLocal: (session) => {
    set((s) => ({
      focusSessions: [session, ...s.focusSessions.filter((f) => f.id !== session.id)],
    }));
    const uid = get().user?.id;
    if (uid) getAccountDexie(uid).focusSessions.put(session).catch(() => {});
  },

  setTasks: (tasks) => set({tasks}),
  setIdeas: (ideas) => set({ideas}),
  setProjects: (projects) => set({projects}),
  setGoals: (goals) => set({goals}),
  setHabits: (habits) => set({habits}),
  setNotes: (notes) => set({notes}),
  setJournal: (journal) => set({journal}),
  setCalendar: (calendar) => set({calendar}),
  setFocusSessions: (focusSessions) => set({focusSessions}),
}));
