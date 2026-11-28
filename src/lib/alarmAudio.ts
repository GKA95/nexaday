// Web Audio synthesizer + Notification API helpers for Task & Reminder Alarms

const ALARM_PREFS_KEY = 'nexaday_alarm_prefs';

export interface AlarmPreferences {
  soundEnabled: boolean;
  browserNotificationsEnabled: boolean;
  leadMinutes: number; // 0 = exact due time, 5, 10, 15
  autoAlarmForScheduledTasks: boolean;
}

const DEFAULT_PREFS: AlarmPreferences = {
  soundEnabled: true,
  browserNotificationsEnabled: true,
  leadMinutes: 0,
  autoAlarmForScheduledTasks: true,
};

export function loadAlarmPreferences(): AlarmPreferences {
  try {
    const raw = localStorage.getItem(ALARM_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return {...DEFAULT_PREFS, ...JSON.parse(raw)};
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveAlarmPreferences(prefs: AlarmPreferences): void {
  try {
    localStorage.setItem(ALARM_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

let sharedAudioCtx: AudioContext | null = null;
let alarmLoopInterval: number | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function playAlarmPulse(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const notes = [587.33, 783.99, 1046.5, 783.99, 1046.5];
  const now = ctx.currentTime;
  notes.forEach((freq, idx) => {
    const start = now + idx * 0.14;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.22, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.17);
  });
}

export function startAlarmRingtone(): void {
  stopAlarmRingtone();
  playAlarmPulse();
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([260, 140, 260]);
    } catch {
      // ignore
    }
  }
  alarmLoopInterval = window.setInterval(() => {
    playAlarmPulse();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([220, 120, 220]);
      } catch {
        // ignore
      }
    }
  }, 2600);
}

export function stopAlarmRingtone(): void {
  if (alarmLoopInterval !== null) {
    window.clearInterval(alarmLoopInterval);
    alarmLoopInterval = null;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

export function playGentleChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, ctx.currentTime);
    gain.gain.setValueAtTime(0.16, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.85);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.9);
  } catch {
    // ignore
  }
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestAlarmNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function sendAlarmBrowserNotification(
  title: string,
  body: string,
  options: {tag?: string; url?: string; requireInteraction?: boolean} = {}
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const tag = options.tag || `nexaday-alarm-${Date.now()}`;
  const url = options.url || '/app/tasks';
  const notificationOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
  } = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/favicon-48x48.png',
    tag,
    renotify: true,
    requireInteraction: options.requireInteraction ?? true,
    vibrate: [260, 120, 260],
    data: {url},
  };

  // Prefer ServiceWorkerRegistration.showNotification() — required on Android Chrome
  // and recommended on iOS 16.4+ installed PWAs.
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.getRegistration(),
        new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 350)),
      ]);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notificationOptions);
        return true;
      }
    } catch {
      // Fall through to direct Notification API
    }
  }

  try {
    const notif = new Notification(title, notificationOptions);
    notif.onclick = () => {
      try {
        window.focus();
        if (window.location.pathname !== url) {
          window.history.pushState({}, '', url);
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
        notif.close();
      } catch {
        // ignore focus failures
      }
    };
    return true;
  } catch {
    return false;
  }
}
