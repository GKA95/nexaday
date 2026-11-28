import React, {useEffect, useMemo, useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {
  AlarmClock,
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  MapPin,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {TaskRecord} from '../../shared/types';
import {
  getNotificationPermissionState,
  loadAlarmPreferences,
  playAlarmPulse,
  requestAlarmNotificationPermission,
  saveAlarmPreferences,
  sendAlarmBrowserNotification,
  startAlarmRingtone,
  stopAlarmRingtone,
  type AlarmPreferences,
} from '../lib/alarmAudio';
import {apiFetch} from '../lib/api';
import {
  computeTaskNotificationSchedule,
  findNextUpcomingTaskAlert,
  formatCountdownShort,
} from '../lib/taskNotifications';
import {formatIsoTime12h, formatTime12h, toLocalDateKey} from '../lib/time';
import {useAppStore} from '../store/useAppStore';
import {NEXA_EASE} from './MotionPrimitives';

interface ActiveAlarmItem {
  key: string;
  kind: 'task' | 'event' | 'habit';
  entityId: string;
  title: string;
  timeLabel: string;
  location?: string;
  taskRecord?: TaskRecord;
}

const FIRED_KEY = 'nexaday_fired_alarms';
const SNOOZED_KEY = 'nexaday_snoozed_alarms';

function readFiredSet(): Set<string> {
  try {
    const raw = localStorage.getItem(FIRED_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function writeFiredKey(key: string) {
  try {
    const arr = Array.from(readFiredSet());
    arr.push(key);
    localStorage.setItem(FIRED_KEY, JSON.stringify(arr.slice(-300)));
  } catch {
    // ignore
  }
}

function readSnoozedMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SNOOZED_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, number>;
  } catch {
    return {};
  }
}

function writeSnoozed(key: string, untilMs: number | null) {
  try {
    const map = readSnoozedMap();
    if (untilMs === null) delete map[key];
    else map[key] = untilMs;
    localStorage.setItem(SNOOZED_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export const AlarmPreferencesBar: React.FC<{
  compact?: boolean;
  showUpcomingTaskAlert?: boolean;
}> = ({compact = false, showUpcomingTaskAlert = false}) => {
  const {tasks, showToast} = useAppStore();
  const [prefs, setPrefs] = useState<AlarmPreferences>(() => loadAlarmPreferences());
  const [perm, setPerm] = useState<string>(() => getNotificationPermissionState());
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!showUpcomingTaskAlert) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [showUpcomingTaskAlert]);

  useEffect(() => {
    const syncPrefs = () => {
      setPrefs(loadAlarmPreferences());
      setPerm(getNotificationPermissionState());
    };
    window.addEventListener('nexaday-alarm-prefs-changed', syncPrefs);
    window.addEventListener('focus', syncPrefs);
    return () => {
      window.removeEventListener('nexaday-alarm-prefs-changed', syncPrefs);
      window.removeEventListener('focus', syncPrefs);
    };
  }, []);

  const nextTaskAlert = useMemo(() => {
    if (!showUpcomingTaskAlert) return null;
    return findNextUpcomingTaskAlert(tasks, nowMs, {
      leadMinutes: prefs.leadMinutes,
      autoAlarmForScheduledTasks: prefs.autoAlarmForScheduledTasks,
    });
  }, [showUpcomingTaskAlert, tasks, nowMs, prefs.leadMinutes, prefs.autoAlarmForScheduledTasks]);

  const updatePrefs = (patch: Partial<AlarmPreferences>) => {
    const next = {...prefs, ...patch};
    setPrefs(next);
    saveAlarmPreferences(next);
    window.dispatchEvent(new Event('nexaday-alarm-prefs-changed'));
  };

  const enableNotifications = async () => {
    const res = await requestAlarmNotificationPermission();
    setPerm(res);
    if (res === 'granted') {
      updatePrefs({browserNotificationsEnabled: true});
      await sendAlarmBrowserNotification(
        'NexaDay Local Alerts Active',
        'You will receive local task notifications at each scheduled time.',
        {tag: 'nexaday-perm-ready', requireInteraction: false}
      );
      showToast('Local device notifications enabled');
    } else if (res === 'denied') {
      showToast('Notifications blocked in browser settings — sound & in-app alerts remain active');
    }
  };

  const runTestAlert = async () => {
    if (prefs.soundEnabled) {
      playAlarmPulse();
    }
    let currentPerm = getNotificationPermissionState();
    if (currentPerm === 'default') {
      currentPerm = await requestAlarmNotificationPermission();
      setPerm(currentPerm);
    }
    if (currentPerm === 'granted') {
      const sent = await sendAlarmBrowserNotification(
        'NexaDay Task Alert Test',
        'Scheduled local notifications and alarm chimes are working on this device.',
        {tag: 'nexaday-test-alert', url: '/app/tasks', requireInteraction: false}
      );
      showToast(sent ? 'Test notification & chime triggered' : 'Alarm chime played');
    } else {
      showToast('In-app alarm sound preview played');
    }
  };

  return (
    <div
      className={`rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#101828] ${
        compact ? 'p-3.5' : 'p-4'
      } space-y-2.5 text-xs`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <AlarmClock className="w-4 h-4 text-[#2563EB] shrink-0" />
          <span className="font-semibold text-[#101828] dark:text-white whitespace-nowrap">
            Local Task Notifications & Alarms
          </span>
          {perm === 'granted' && (
            <>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-semibold text-[#16A34A] whitespace-nowrap">
                Device Alerts Active
              </span>
            </>
          )}
          {perm === 'denied' && (
            <>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="font-medium text-amber-600 dark:text-amber-400">
                Browser Permission Blocked (In-app banner active)
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => updatePrefs({soundEnabled: !prefs.soundEnabled})}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-medium min-h-[38px] active:scale-[0.98] transition-all ${
              prefs.soundEnabled
                ? 'border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-[#2563EB] dark:text-blue-400'
                : 'border-slate-200 dark:border-slate-700 text-slate-500'
            }`}
          >
            {prefs.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            <span className="whitespace-nowrap">{prefs.soundEnabled ? 'Sound On' : 'Muted'}</span>
          </button>

          {perm !== 'granted' && perm !== 'unsupported' && (
            <button
              type="button"
              onClick={enableNotifications}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white font-semibold min-h-[38px] active:scale-[0.98] transition-all whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Enable Alerts</span>
            </button>
          )}

          <select
            aria-label="Alarm lead time"
            value={prefs.leadMinutes}
            onChange={(e) => updatePrefs({leadMinutes: Number(e.target.value)})}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs min-h-[38px]"
          >
            <option value={0}>Notify at exact time</option>
            <option value={5}>Notify 5 min early</option>
            <option value={10}>Notify 10 min early</option>
            <option value={15}>Notify 15 min early</option>
          </select>

          <button
            type="button"
            onClick={runTestAlert}
            className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[38px] active:scale-[0.98] transition-all whitespace-nowrap"
          >
            Test Alert
          </button>
        </div>
      </div>

      {showUpcomingTaskAlert && (
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          {nextTaskAlert ? (
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
              <span className="truncate">
                Next scheduled alert:{' '}
                <strong className="text-[#101828] dark:text-white">{nextTaskAlert.task.title}</strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="tabular-nums font-medium text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                {nextTaskAlert.timeLabel} ({formatCountdownShort(nextTaskAlert.triggerMs, nowMs)})
              </span>
            </div>
          ) : (
            <span>No upcoming timed task alerts queued. Add a perform time or alarm to any task below.</span>
          )}
        </div>
      )}
    </div>
  );
};

export const AlarmManager: React.FC = () => {
  const {tasks, calendar, habits, upsertTaskLocal, upsertHabitLocal, showToast} = useAppStore();
  const [activeAlarm, setActiveAlarm] = useState<ActiveAlarmItem | null>(null);
  const [prefs, setPrefs] = useState<AlarmPreferences>(() => loadAlarmPreferences());

  useEffect(() => {
    const syncPrefs = () => setPrefs(loadAlarmPreferences());
    window.addEventListener('nexaday-alarm-prefs-changed', syncPrefs);
    return () => window.removeEventListener('nexaday-alarm-prefs-changed', syncPrefs);
  }, []);

  useEffect(() => {
    let exactTimeoutId: number | null = null;

    const buildCandidates = () => {
      const todayKey = toLocalDateKey();
      const candidates: Array<{triggerMs: number; item: ActiveAlarmItem}> = [];

      const scheduledTaskAlerts = computeTaskNotificationSchedule(tasks, {
        leadMinutes: prefs.leadMinutes,
        autoAlarmForScheduledTasks: prefs.autoAlarmForScheduledTasks,
      });

      for (const alert of scheduledTaskAlerts) {
        candidates.push({
          triggerMs: alert.triggerMs,
          item: {
            key: alert.key,
            kind: 'task',
            entityId: alert.task.id,
            title: alert.task.title,
            timeLabel: alert.timeLabel,
            taskRecord: alert.task,
          },
        });
      }

      for (const ev of calendar) {
        if (ev.deletedAt) continue;
        const triggerMs = new Date(ev.startAt).getTime() - prefs.leadMinutes * 60_000;
        if (!Number.isNaN(triggerMs)) {
          candidates.push({
            triggerMs,
            item: {
              key: `cal:${ev.id}:${ev.startAt}`,
              kind: 'event',
              entityId: ev.id,
              title: ev.title,
              timeLabel: `${formatIsoTime12h(ev.startAt)} – ${formatIsoTime12h(ev.endAt)}`,
              location: ev.location || undefined,
            },
          });
        }
      }

      for (const h of habits) {
        if (h.isPaused || h.isArchived || !h.reminderTime) continue;
        if (h.completedDates.includes(todayKey)) continue;
        const triggerMs = new Date(`${todayKey}T${h.reminderTime}:00`).getTime();
        if (!Number.isNaN(triggerMs)) {
          candidates.push({
            triggerMs,
            item: {
              key: `habit:${h.id}:${todayKey}:${h.reminderTime}`,
              kind: 'habit',
              entityId: h.id,
              title: h.title,
              timeLabel: formatTime12h(h.reminderTime),
            },
          });
        }
      }

      return candidates;
    };

    const scheduleExactNextTimer = (candidates: Array<{triggerMs: number; item: ActiveAlarmItem}>) => {
      if (exactTimeoutId !== null) {
        window.clearTimeout(exactTimeoutId);
        exactTimeoutId = null;
      }
      if (activeAlarm) return;
      const now = Date.now();
      const fired = readFiredSet();
      const snoozed = readSnoozedMap();
      const maxWindowMs = 6 * 60 * 60 * 1000;

      let soonestMs = Infinity;
      for (const c of candidates) {
        const snoozeUntil = snoozed[c.item.key];
        const effectiveMs = snoozeUntil ?? c.triggerMs;
        const alreadyFired = !snoozeUntil && fired.has(c.item.key);
        if (!alreadyFired && effectiveMs > now && effectiveMs - now <= maxWindowMs) {
          if (effectiveMs < soonestMs) soonestMs = effectiveMs;
        }
      }

      if (soonestMs < Infinity) {
        const delay = Math.max(50, soonestMs - now + 40);
        exactTimeoutId = window.setTimeout(() => {
          checkAlarms();
        }, delay);
      }
    };

    const checkAlarms = () => {
      if (activeAlarm) return;
      const now = Date.now();
      const graceMs = 15 * 60 * 1000;
      const fired = readFiredSet();
      const snoozed = readSnoozedMap();
      const candidates = buildCandidates();

      let triggered = false;
      for (const c of candidates) {
        const snoozeUntil = snoozed[c.item.key];
        const effectiveMs = snoozeUntil ?? c.triggerMs;
        const alreadyFired = !snoozeUntil && fired.has(c.item.key);
        if (!alreadyFired && now >= effectiveMs && now - effectiveMs <= graceMs) {
          writeFiredKey(c.item.key);
          writeSnoozed(c.item.key, null);
          setActiveAlarm(c.item);
          if (prefs.soundEnabled) {
            startAlarmRingtone();
          }
          if (prefs.browserNotificationsEnabled) {
            void sendAlarmBrowserNotification(
              c.item.kind === 'task'
                ? `Task Alert: ${c.item.title}`
                : c.item.kind === 'event'
                  ? `Calendar Reminder: ${c.item.title}`
                  : `Habit Reminder: ${c.item.title}`,
              `${c.item.timeLabel}${c.item.location ? ` · ${c.item.location}` : ''}`,
              {
                tag: c.item.key,
                url: c.item.kind === 'event' ? '/app/calendar' : '/app/tasks',
              }
            );
          }
          triggered = true;
          break;
        }
      }

      if (!triggered) {
        scheduleExactNextTimer(candidates);
      }
    };

    checkAlarms();
    const intervalId = window.setInterval(checkAlarms, 5000);
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        checkAlarms();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', checkAlarms);

    return () => {
      window.clearInterval(intervalId);
      if (exactTimeoutId !== null) window.clearTimeout(exactTimeoutId);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', checkAlarms);
    };
  }, [tasks, calendar, habits, prefs, activeAlarm]);

  useEffect(() => {
    return () => stopAlarmRingtone();
  }, []);

  const dismissAlarm = () => {
    stopAlarmRingtone();
    setActiveAlarm(null);
  };

  const snoozeAlarm = (minutes: number) => {
    if (!activeAlarm) return;
    stopAlarmRingtone();
    writeSnoozed(activeAlarm.key, Date.now() + minutes * 60000);
    showToast(`Alarm snoozed for ${minutes} minutes`);
    setActiveAlarm(null);
  };

  const completeFromAlarm = async () => {
    if (!activeAlarm) return;
    stopAlarmRingtone();
    const current = activeAlarm;
    setActiveAlarm(null);

    if (current.kind === 'task' && current.taskRecord) {
      const updated: TaskRecord = {
        ...current.taskRecord,
        status: 'completed',
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      upsertTaskLocal(updated);
      showToast('Task marked completed');
      apiFetch(`/api/productivity/tasks/${current.entityId}`, {
        method: 'PATCH',
        body: JSON.stringify({status: 'completed'}),
      }).catch(() => {});
    } else if (current.kind === 'habit') {
      const habit = habits.find((h) => h.id === current.entityId);
      const todayKey = toLocalDateKey();
      if (habit && !habit.completedDates.includes(todayKey)) {
        upsertHabitLocal({
          ...habit,
          completedDates: [...habit.completedDates, todayKey],
          updatedAt: new Date().toISOString(),
        });
      }
      showToast('Habit checked off');
      apiFetch(`/api/productivity/habits/${current.entityId}/toggle`, {
        method: 'POST',
        body: JSON.stringify({date: todayKey}),
      }).catch(() => {});
    }
  };

  return (
    <AnimatePresence>
      {activeAlarm && (
        <motion.div
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          className="fixed inset-0 z-[110] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="Scheduled alarm notification"
        >
          <motion.div
            initial={{opacity: 0, scale: 0.94, y: 16}}
            animate={{opacity: 1, scale: 1, y: 0}}
            exit={{opacity: 0, scale: 0.94, y: 16}}
            transition={{duration: 0.22, ease: NEXA_EASE}}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#101828] border-2 border-[#2563EB] shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] flex items-center justify-center shrink-0 animate-bounce">
                  <BellRing className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
                    {activeAlarm.kind === 'task'
                      ? 'Scheduled Task Alert'
                      : activeAlarm.kind === 'event'
                        ? 'Calendar Reminder'
                        : 'Habit Reminder'}
                  </span>
                  <h2 className="text-lg font-extrabold text-[#101828] dark:text-white leading-snug break-words">
                    {activeAlarm.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={dismissAlarm}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-white shrink-0"
                aria-label="Dismiss alarm"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1.5 text-sm">
              <div className="flex items-center gap-2 font-semibold text-[#101828] dark:text-white tabular-nums">
                <AlarmClock className="w-4 h-4 text-[#2563EB]" />
                <span>{activeAlarm.timeLabel}</span>
              </div>
              {activeAlarm.location && (
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{activeAlarm.location}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {(activeAlarm.kind === 'task' || activeAlarm.kind === 'habit') && (
                <button
                  type="button"
                  onClick={completeFromAlarm}
                  className="col-span-2 min-h-[46px] rounded-xl bg-[#16A34A] hover:bg-green-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Mark Complete & Silence</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => snoozeAlarm(5)}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] active:scale-[0.98] transition-transform"
              >
                Snooze 5 min
              </button>
              <button
                type="button"
                onClick={() => snoozeAlarm(15)}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#2563EB] active:scale-[0.98] transition-transform"
              >
                Snooze 15 min
              </button>
              <button
                type="button"
                onClick={dismissAlarm}
                className="col-span-2 min-h-[44px] rounded-xl bg-[#101828] dark:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform"
              >
                <BellOff className="w-3.5 h-3.5" />
                <span>Dismiss Alarm</span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
