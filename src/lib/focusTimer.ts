import {create} from 'zustand';

export const FOCUS_TIMER_STORAGE_KEY = 'nexaday_active_focus_timer';

export type FocusTimerMode = 'focus' | 'short_break' | 'long_break';

export interface PersistedFocusTimer {
  mode: FocusTimerMode;
  plannedMinutes: number;
  running: boolean;
  strictLock: boolean;
  startedAt: string;
  targetEndMs: number;
  pausedRemainingSec: number;
  linkedTaskId: string;
}

const DEFAULT_TIMER: PersistedFocusTimer = {
  mode: 'focus',
  plannedMinutes: 25,
  running: false,
  strictLock: true,
  startedAt: new Date().toISOString(),
  targetEndMs: 0,
  pausedRemainingSec: 25 * 60,
  linkedTaskId: '',
};

function loadSavedTimer(): PersistedFocusTimer {
  try {
    const raw = localStorage.getItem(FOCUS_TIMER_STORAGE_KEY);
    if (!raw) return DEFAULT_TIMER;
    const parsed = JSON.parse(raw) as Partial<PersistedFocusTimer>;
    const merged: PersistedFocusTimer = {
      ...DEFAULT_TIMER,
      ...parsed,
      strictLock: parsed.strictLock ?? true,
    };
    // If timer expired while page was closed, reset cleanly so user is never permanently stuck
    if (merged.running && merged.targetEndMs > 0 && merged.targetEndMs <= Date.now()) {
      return {
        ...merged,
        running: false,
        pausedRemainingSec: merged.plannedMinutes * 60,
        targetEndMs: 0,
      };
    }
    return merged;
  } catch {
    return DEFAULT_TIMER;
  }
}

function persistTimer(state: PersistedFocusTimer) {
  try {
    localStorage.setItem(FOCUS_TIMER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage failure
  }
}

interface FocusTimerStore extends PersistedFocusTimer {
  selectMode: (mode: FocusTimerMode, mins: number) => void;
  setLinkedTaskId: (taskId: string) => void;
  setStrictLock: (strict: boolean) => void;
  startOrResume: () => void;
  pauseTimer: () => void;
  completeTimer: () => void;
  resetTimer: (mins?: number) => void;
}

const initial = typeof window !== 'undefined' ? loadSavedTimer() : DEFAULT_TIMER;

export const useFocusTimerStore = create<FocusTimerStore>((set, get) => ({
  ...initial,

  selectMode: (mode, mins) => {
    const safeMins = Math.max(1, Math.min(240, Math.round(mins || 25)));
    const next: PersistedFocusTimer = {
      mode,
      plannedMinutes: safeMins,
      running: false,
      strictLock: get().strictLock,
      startedAt: new Date().toISOString(),
      targetEndMs: 0,
      pausedRemainingSec: safeMins * 60,
      linkedTaskId: get().linkedTaskId,
    };
    persistTimer(next);
    set(next);
  },

  setLinkedTaskId: (linkedTaskId) => {
    const curr = get();
    const next: PersistedFocusTimer = {
      mode: curr.mode,
      plannedMinutes: curr.plannedMinutes,
      running: curr.running,
      strictLock: curr.strictLock,
      startedAt: curr.startedAt,
      targetEndMs: curr.targetEndMs,
      pausedRemainingSec: curr.pausedRemainingSec,
      linkedTaskId,
    };
    persistTimer(next);
    set({linkedTaskId});
  },

  setStrictLock: (strictLock) => {
    const curr = get();
    const next: PersistedFocusTimer = {
      mode: curr.mode,
      plannedMinutes: curr.plannedMinutes,
      running: curr.running,
      strictLock,
      startedAt: curr.startedAt,
      targetEndMs: curr.targetEndMs,
      pausedRemainingSec: curr.pausedRemainingSec,
      linkedTaskId: curr.linkedTaskId,
    };
    persistTimer(next);
    set({strictLock});
  },

  startOrResume: () => {
    const curr = get();
    const secs =
      curr.pausedRemainingSec > 0 ? curr.pausedRemainingSec : curr.plannedMinutes * 60;
    const next: PersistedFocusTimer = {
      mode: curr.mode,
      plannedMinutes: curr.plannedMinutes,
      running: true,
      strictLock: curr.strictLock,
      startedAt: curr.targetEndMs === 0 ? new Date().toISOString() : curr.startedAt,
      targetEndMs: Date.now() + secs * 1000,
      pausedRemainingSec: secs,
      linkedTaskId: curr.linkedTaskId,
    };
    persistTimer(next);
    set(next);
  },

  pauseTimer: () => {
    const curr = get();
    const rem = Math.max(0, Math.ceil((curr.targetEndMs - Date.now()) / 1000));
    const next: PersistedFocusTimer = {
      mode: curr.mode,
      plannedMinutes: curr.plannedMinutes,
      running: false,
      strictLock: curr.strictLock,
      startedAt: curr.startedAt,
      targetEndMs: 0,
      pausedRemainingSec: rem,
      linkedTaskId: curr.linkedTaskId,
    };
    persistTimer(next);
    set(next);
  },

  completeTimer: () => {
    const curr = get();
    const next: PersistedFocusTimer = {
      mode: curr.mode,
      plannedMinutes: curr.plannedMinutes,
      running: false,
      strictLock: curr.strictLock,
      startedAt: new Date().toISOString(),
      targetEndMs: 0,
      pausedRemainingSec: curr.plannedMinutes * 60,
      linkedTaskId: curr.linkedTaskId,
    };
    persistTimer(next);
    set(next);
  },

  resetTimer: (mins) => {
    const curr = get();
    const targetMins = mins ? Math.max(1, Math.min(240, Math.round(mins))) : curr.plannedMinutes;
    const next: PersistedFocusTimer = {
      mode: curr.mode,
      plannedMinutes: targetMins,
      running: false,
      strictLock: curr.strictLock,
      startedAt: new Date().toISOString(),
      targetEndMs: 0,
      pausedRemainingSec: targetMins * 60,
      linkedTaskId: curr.linkedTaskId,
    };
    persistTimer(next);
    set(next);
  },
}));
