import type {TaskRecord} from '../../shared/types';
import {formatIsoTime12h, formatTime12h} from './time';

export interface ScheduledTaskAlert {
  key: string;
  task: TaskRecord;
  triggerMs: number;
  scheduledMs: number;
  timeLabel: string;
}

/**
 * Computes upcoming and currently due local task notification alerts.
 * Supports both explicit `reminderAt` timestamps and scheduled `dueDate + scheduledTime`
 * adjusted by `leadMinutes`.
 */
export function computeTaskNotificationSchedule(
  tasks: TaskRecord[],
  options: {
    leadMinutes?: number;
    autoAlarmForScheduledTasks?: boolean;
  } = {}
): ScheduledTaskAlert[] {
  const leadMinutes = Math.max(0, options.leadMinutes ?? 0);
  const autoAlarm = options.autoAlarmForScheduledTasks ?? true;
  const alerts: ScheduledTaskAlert[] = [];

  for (const task of tasks) {
    if (
      task.status === 'completed' ||
      task.status === 'archived' ||
      task.status === 'cancelled'
    ) {
      continue;
    }

    if (task.reminderAt) {
      const triggerMs = new Date(task.reminderAt).getTime();
      if (!Number.isNaN(triggerMs)) {
        alerts.push({
          key: `task_rem:${task.id}:${task.reminderAt}`,
          task,
          triggerMs,
          scheduledMs: triggerMs,
          timeLabel: formatIsoTime12h(task.reminderAt) || 'Scheduled Reminder',
        });
      }
      continue;
    }

    if (autoAlarm && task.dueDate && task.scheduledTime) {
      const scheduledMs = new Date(`${task.dueDate}T${task.scheduledTime}:00`).getTime();
      if (!Number.isNaN(scheduledMs)) {
        const triggerMs = scheduledMs - leadMinutes * 60_000;
        alerts.push({
          key: `task_sched:${task.id}:${task.dueDate}:${task.scheduledTime}:${leadMinutes}`,
          task,
          triggerMs,
          scheduledMs,
          timeLabel: formatTime12h(task.scheduledTime),
        });
      }
    }
  }

  return alerts.sort((a, b) => a.triggerMs - b.triggerMs);
}

/**
 * Finds the next upcoming task notification strictly after `nowMs - graceWindowMs`
 * (prioritizing upcoming future alerts).
 */
export function findNextUpcomingTaskAlert(
  tasks: TaskRecord[],
  nowMs: number,
  options: {
    leadMinutes?: number;
    autoAlarmForScheduledTasks?: boolean;
  } = {}
): ScheduledTaskAlert | null {
  const schedule = computeTaskNotificationSchedule(tasks, options);
  return schedule.find((a) => a.triggerMs >= nowMs) ?? null;
}

/**
 * Formats relative countdown like "in 12m", "in 2h 15m", or "in <1m".
 */
export function formatCountdownShort(targetMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((targetMs - nowMs) / 1000));
  if (diffSec < 60) return 'in <1m';
  const totalMins = Math.round(diffSec / 60);
  if (totalMins < 60) return `in ${totalMins}m`;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs < 24) return mins > 0 ? `in ${hrs}h ${mins}m` : `in ${hrs}h`;
  const days = Math.floor(hrs / 24);
  return `in ${days}d`;
}

/**
 * Generates normalized harmonic bar amplitudes [0.12 .. 1.0] for voice visualization.
 * Uses real microphone FFT frequency bins when provided, or smooth multi-harmonic
 * vocal envelope fallback modulated by speech recognition activity.
 */
export function computeHarmonicBars(
  frequencyData: Uint8Array | null,
  speechEnergy: number,
  phase: number,
  barCount = 24
): number[] {
  const count = Math.max(4, barCount);
  const half = (count - 1) / 2;
  const clampedEnergy = Math.max(0, Math.min(1, speechEnergy));
  const bars: number[] = [];

  for (let i = 0; i < count; i++) {
    // Symmetric center-weighted bell envelope so harmonics radiate naturally from center
    const normDist = half > 0 ? Math.abs(i - half) / half : 0;
    const centerEnvelope = 1 - Math.pow(normDist, 1.45) * 0.62;

    if (frequencyData && frequencyData.length > 0) {
      const mirrorIdx = Math.floor(normDist * Math.min(frequencyData.length - 1, 18));
      const raw = frequencyData[mirrorIdx] ?? 0;
      const fftNorm = raw / 255;
      // Combine live FFT energy with subtle minimum baseline + harmonic ripple
      const ripple = 0.06 * Math.sin(phase * 1.4 + i * 0.55);
      const val = Math.max(
        0.14,
        Math.min(1, (0.14 + fftNorm * 0.92 + Math.max(0, ripple)) * centerEnvelope)
      );
      bars.push(Number(val.toFixed(3)));
    } else {
      // Multi-harmonic speech cadence wave driven by voice recognition activity + phase
      const h1 = Math.sin(phase * 2.1 + i * 0.45);
      const h2 = 0.55 * Math.sin(phase * 3.7 - i * 0.85);
      const h3 = 0.3 * Math.cos(phase * 5.2 + i * 1.15);
      const combined = (h1 + h2 + h3 + 1.85) / 3.7;
      const baseActivity = 0.22 + clampedEnergy * 0.72;
      const val = Math.max(
        0.14,
        Math.min(1, (0.14 + combined * baseActivity) * centerEnvelope)
      );
      bars.push(Number(val.toFixed(3)));
    }
  }

  return bars;
}
