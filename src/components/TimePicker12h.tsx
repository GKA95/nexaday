import React from 'react';
import {X} from 'lucide-react';

interface TimePicker12hProps {
  value: string; // HH:MM in 24h ("14:30") or ""
  onChange: (nextHhmm: string) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  className?: string;
  compact?: boolean;
}

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = Array.from({length: 12}, (_, i) => String(i * 5).padStart(2, '0'));

export const TimePicker12h: React.FC<TimePicker12hProps> = ({
  value,
  onChange,
  allowEmpty = false,
  emptyLabel = 'No time',
  className = '',
  compact = false,
}) => {
  const hasValue = Boolean(value && /^\d{2}:\d{2}$/.test(value));
  const [h24, mStr] = hasValue ? value.split(':') : ['09', '00'];
  const hNum = Number(h24);
  const period: 'AM' | 'PM' = hNum >= 12 ? 'PM' : 'AM';
  const hour12 = hNum % 12 === 0 ? 12 : hNum % 12;
  const minuteStr = MINUTES.includes(mStr) ? mStr : mStr;

  const commit = (nextH12: number, nextMin: string, nextPeriod: 'AM' | 'PM') => {
    let next24 = nextH12 % 12;
    if (nextPeriod === 'PM') next24 += 12;
    onChange(`${String(next24).padStart(2, '0')}:${nextMin}`);
  };

  if (!hasValue && allowEmpty) {
    return (
      <div className={`inline-flex items-center gap-1.5 ${className}`}>
        <button
          type="button"
          onClick={() => onChange('09:00')}
          className={`w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs text-slate-600 dark:text-slate-300 hover:border-[#2563EB] text-left ${
            compact ? 'min-h-[38px]' : 'min-h-[42px]'
          }`}
        >
          {emptyLabel} (Set AM/PM)
        </button>
      </div>
    );
  }

  const extraMinutes = MINUTES.includes(minuteStr)
    ? MINUTES
    : [...MINUTES, minuteStr].sort();

  const controlH = compact ? 'min-h-[38px]' : 'min-h-[42px]';

  return (
    <div className={`inline-flex items-center gap-1 flex-nowrap ${className}`}>
      <select
        aria-label="Hour"
        value={hour12}
        onChange={(e) => commit(Number(e.target.value), minuteStr, period)}
        className={`${controlH} rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs font-medium text-[#101828] dark:text-white tabular-nums`}
      >
        {HOURS_12.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
      <span className="text-xs font-bold text-slate-400">:</span>
      <select
        aria-label="Minute"
        value={minuteStr}
        onChange={(e) => commit(hour12, e.target.value, period)}
        className={`${controlH} rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 text-xs font-medium text-[#101828] dark:text-white tabular-nums`}
      >
        {extraMinutes.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <div
        role="group"
        aria-label="AM or PM"
        className={`inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5 ${controlH} items-center`}
      >
        {(['AM', 'PM'] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => commit(hour12, minuteStr, p)}
            className={`px-2 h-full rounded-lg text-[11px] font-bold transition-colors ${
              period === p
                ? 'bg-[#2563EB] text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#101828]'
            }`}
          >
            {p}
          </button>
        ))}
      </div>
      {allowEmpty && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Clear time"
          aria-label="Clear time"
          className="p-1.5 rounded-lg text-slate-400 hover:text-red-500"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
