import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, Lock, ShieldAlert, Timer, X} from 'lucide-react';
import {playGentleChime} from '../lib/alarmAudio';
import {apiFetch} from '../lib/api';
import {useFocusTimerStore} from '../lib/focusTimer';
import {useAppStore} from '../store/useAppStore';

export const FocusLockOverlay: React.FC = () => {
  const {
    mode,
    plannedMinutes,
    running,
    strictLock,
    startedAt,
    targetEndMs,
    linkedTaskId,
    completeTimer,
  } = useFocusTimerStore();
  const {tasks, addFocusSessionLocal, showToast} = useAppStore();

  const isLocked = running && strictLock && targetEndMs > 0;
  const [remainingSec, setRemainingSec] = useState<number>(() =>
    targetEndMs > 0 ? Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000)) : 0
  );
  const [justUnlockedMsg, setJustUnlockedMsg] = useState<string | null>(null);
  const completedLockRef = useRef<number>(0);

  // Sync remaining timer & auto-complete when countdown hits 00:00
  useEffect(() => {
    if (!running || targetEndMs <= 0) return;

    const tick = () => {
      const diff = Math.max(0, Math.ceil((targetEndMs - Date.now()) / 1000));
      setRemainingSec(diff);
      if (diff === 0 && completedLockRef.current !== targetEndMs) {
        completedLockRef.current = targetEndMs;
        playGentleChime();
        const endedAt = new Date().toISOString();
        const localSession = {
          id: `foc_${Date.now()}`,
          userId: 'local',
          mode,
          plannedMinutes,
          actualMinutes: plannedMinutes,
          category: 'General',
          linkedTaskId: linkedTaskId || null,
          linkedProjectId: null,
          startedAt,
          endedAt,
          completed: true,
          createdAt: endedAt,
        };
        addFocusSessionLocal(localSession);
        completeTimer();

        if (typeof document !== 'undefined' && document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }

        if (strictLock) {
          setJustUnlockedMsg(
            `${plannedMinutes}-minute ${mode.replace('_', ' ')} session complete — workspace unlocked!`
          );
        }
        showToast('Focus session completed');

        apiFetch('/api/productivity/focus', {
          method: 'POST',
          body: JSON.stringify({
            mode,
            plannedMinutes,
            actualMinutes: plannedMinutes,
            linkedTaskId: linkedTaskId || null,
            startedAt,
            endedAt,
            completed: true,
          }),
        }).catch(() => {});
      }
    };

    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [running, targetEndMs, mode, plannedMinutes, linkedTaskId, startedAt, strictLock, completeTimer, addFocusSessionLocal, showToast]);

  // Mobile/Desktop freeze guards: body scroll lock, Wake Lock, Fullscreen, Back button trap
  useEffect(() => {
    if (!isLocked) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Try Fullscreen API (works cleanly when triggered near start gesture)
    document.documentElement.requestFullscreen?.().catch(() => {});

    // Keep screen awake during Focus Lock
    let wakeLockSentinel: {release?: () => Promise<void>} | null = null;
    const acquireWakeLock = async () => {
      try {
        const nav = navigator as unknown as {
          wakeLock?: {request: (t: 'screen') => Promise<{release?: () => Promise<void>}>};
        };
        if (nav.wakeLock) {
          wakeLockSentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // ignore unsupported wake lock
      }
    };
    acquireWakeLock();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Prevent hardware Back button / browser back from leaving focus screen
    try {
      window.history.pushState({nexadayFocusLock: true}, '', window.location.href);
    } catch {
      // ignore
    }
    const onPopState = () => {
      try {
        window.history.pushState({nexadayFocusLock: true}, '', window.location.href);
      } catch {
        // ignore
      }
    };
    window.addEventListener('popstate', onPopState);

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('beforeunload', onBeforeUnload);
      wakeLockSentinel?.release?.().catch(() => {});
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    };
  }, [isLocked]);

  useEffect(() => {
    if (!justUnlockedMsg) return;
    const t = window.setTimeout(() => setJustUnlockedMsg(null), 8000);
    return () => window.clearTimeout(t);
  }, [justUnlockedMsg]);

  const linkedTask = linkedTaskId ? tasks.find((t) => t.id === linkedTaskId) : null;
  const totalSec = Math.max(1, plannedMinutes * 60);
  const progressPct = Math.min(100, Math.max(0, ((totalSec - remainingSec) / totalSec) * 100));
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  return (
    <>
      {isLocked && (
        <div
          className="fixed inset-0 z-[100] bg-[#0B1220] text-white flex flex-col items-center justify-center p-6 select-none touch-none"
          role="dialog"
          aria-modal="true"
          aria-label="Strict Focus Lock Active"
        >
          <div className="w-full max-w-md text-center space-y-6">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-blue-500/15 border border-blue-400/30 text-blue-300 text-xs font-semibold">
              <Lock className="w-3.5 h-3.5" />
              <span>Strict Focus Lock · Workspace Frozen</span>
            </div>

            <div className="space-y-2">
              <div className="text-xs uppercase tracking-widest text-slate-400 font-semibold flex items-center justify-center gap-1.5">
                <Timer className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>{mode.replace('_', ' ')}</span>
              </div>
              <div className="text-7xl sm:text-8xl font-extrabold font-mono tabular-nums tracking-tight text-white">
                {mm}:{ss}
              </div>
            </div>

            <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#2563EB] transition-all duration-300"
                style={{width: `${progressPct}%`}}
              />
            </div>

            {linkedTask && (
              <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 text-left">
                <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  Focusing On
                </div>
                <div className="mt-1 text-sm font-bold text-white">{linkedTask.title}</div>
              </div>
            )}

            <div className="rounded-2xl bg-slate-900/60 border border-slate-800 p-4 text-xs text-slate-300 flex items-start gap-2.5 text-left">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                This NexaDay screen stays locked until <strong>00:00</strong>. On mobile phones, use{' '}
                <strong>App Pinning</strong> (Android) or <strong>Guided Access</strong> (iOS) if
                you also want to lock physical home/power keys outside your browser.
              </p>
            </div>
          </div>
        </div>
      )}

      {justUnlockedMsg && !isLocked && (
        <div className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100vw-2rem)] rounded-2xl bg-[#16A34A] text-white px-4 py-3 shadow-xl flex items-center justify-between gap-3 text-sm font-semibold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>{justUnlockedMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setJustUnlockedMsg(null)}
            className="p-1 text-white/80 hover:text-white"
            aria-label="Close unlock confirmation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </>
  );
};
