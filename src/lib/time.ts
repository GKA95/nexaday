// Shared 12-hour AM/PM time formatting and local ISO date helpers

export function formatTime12h(hhmm?: string | null): string {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h24 = Number(hStr);
  const mins = Number(mStr);
  if (Number.isNaN(h24) || Number.isNaN(mins)) return hhmm;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

export function formatIsoTime12h(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit', hour12: true});
}

export function formatIsoDateLocal(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toLocalTime24h(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function toLocalDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function combineDateAndTimeIso(dateStr: string, hhmm: string): string {
  const cleanDate = dateStr || toLocalDateKey();
  const cleanTime = hhmm && /^\d{2}:\d{2}$/.test(hhmm) ? hhmm : '09:00';
  return new Date(`${cleanDate}T${cleanTime}:00`).toISOString();
}
