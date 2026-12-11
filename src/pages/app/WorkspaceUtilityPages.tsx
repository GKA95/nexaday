import React, {useEffect, useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {
  Bell,
  Check,
  Download,
  HelpCircle,
  LayoutTemplate,
  Lock,
  RotateCcw,
  Search,
  Settings,
  Shield,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import type {UserTemplateState} from '../../../shared/types';
import {AlarmPreferencesBar} from '../../components/AlarmManager';
import {AppShell} from '../../components/AppShell';
import {PublicLayout} from '../../components/PublicLayout';
import {PWAInstallButton} from '../../components/PWAInstallButton';
import {TimePicker12h} from '../../components/TimePicker12h';
import {apiFetch} from '../../lib/api';
import {useAppStore} from '../../store/useAppStore';

// ---------- TEMPLATES MARKETPLACE ----------
interface TemplateSummary {
  id: string;
  title: string;
  category: string;
  description: string;
  usd_cents: number;
  included_in_plan: 'trial' | 'plus' | 'pro';
}

export const TemplatesPage: React.FC = () => {
  const {user, entitlement, bootstrapAuth, refreshWorkspaceData, showToast} = useAppStore();
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [templateState, setTemplateState] = useState<UserTemplateState>(() => {
    const raw = user?.preferences?.templateState as Partial<UserTemplateState> | undefined;
    return {
      defaultTemplateId: raw?.defaultTemplateId || 'clean',
      defaultTemplateTitle: raw?.defaultTemplateTitle || 'Clean Default Workspace',
      activeTemplate: raw?.activeTemplate ?? null,
      previousTemplateId: raw?.previousTemplateId ?? null,
      previousTemplateTitle: raw?.previousTemplateTitle ?? null,
      appliedHistory: Array.isArray(raw?.appliedHistory) ? raw.appliedHistory : [],
    };
  });
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiFetch<{templates: TemplateSummary[]}>('/api/public/cms'),
      apiFetch<{templateState: UserTemplateState}>('/api/productivity/templates/state').catch(
        () => null
      ),
    ])
      .then(([cms, st]) => {
        setTemplates(cms.templates || []);
        if (st?.templateState) {
          setTemplateState(st.templateState);
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const syncAfterTemplateChange = async (nextState: UserTemplateState) => {
    setTemplateState(nextState);
    await Promise.all([bootstrapAuth({silent: true}), refreshWorkspaceData({silent: true})]);
  };

  const applyTemplate = async (id: string) => {
    setError(null);
    setBusyAction(`apply:${id}`);
    try {
      const res = await apiFetch<{ok: boolean; templateState: UserTemplateState}>(
        `/api/productivity/templates/apply/${id}`,
        {method: 'POST'}
      );
      await syncAfterTemplateChange(res.templateState);
      showToast('Template applied. You can return to your default anytime.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply template.');
    } finally {
      setBusyAction(null);
    }
  };

  const setAsDefaultTemplate = async (templateId: string) => {
    setError(null);
    setBusyAction(`default:${templateId}`);
    try {
      const res = await apiFetch<{ok: boolean; templateState: UserTemplateState}>(
        '/api/productivity/templates/default',
        {
          method: 'POST',
          body: JSON.stringify({templateId}),
        }
      );
      setTemplateState(res.templateState);
      await bootstrapAuth({silent: true});
      showToast(`Default template set to ${res.templateState.defaultTemplateTitle}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update default template.');
    } finally {
      setBusyAction(null);
    }
  };

  const revertToDefault = async () => {
    setError(null);
    setBusyAction('revert-default');
    try {
      const res = await apiFetch<{
        ok: boolean;
        removedCount: number;
        templateState: UserTemplateState;
      }>('/api/productivity/templates/revert-default', {method: 'POST'});
      await syncAfterTemplateChange(res.templateState);
      showToast(`Reverted back to default: ${res.templateState.defaultTemplateTitle}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revert to default template.');
    } finally {
      setBusyAction(null);
    }
  };

  const revertToPrevious = async () => {
    setError(null);
    setBusyAction('revert-previous');
    try {
      const res = await apiFetch<{
        ok: boolean;
        removedCount: number;
        templateState: UserTemplateState;
      }>('/api/productivity/templates/revert-previous', {method: 'POST'});
      await syncAfterTemplateChange(res.templateState);
      const restoredName = res.templateState.activeTemplate?.title || 'Clean Default Workspace';
      showToast(`Restored previous template: ${restoredName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore previous template.');
    } finally {
      setBusyAction(null);
    }
  };

  const activeTemplateId = templateState.activeTemplate?.templateId || 'clean';
  const activeTemplateTitle =
    templateState.activeTemplate?.title || 'Clean Default Workspace (Standard)';
  const hasNonDefaultActive =
    activeTemplateId !== templateState.defaultTemplateId ||
    (templateState.appliedHistory?.length || 0) > 1 ||
    (templateState.defaultTemplateId === 'clean' && templateState.activeTemplate !== null);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <LayoutTemplate className="w-6 h-6 text-[#2563EB]" />
          <span>Productivity &amp; Idea Templates</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Pre-built workflows for product launches, academic studies, business validation, and daily routines.
        </p>
      </div>

      {/* Default Template & Revert Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-[#2563EB] dark:text-blue-400">
              Default Template &amp; Workspace Restore
            </div>
            <div className="text-sm font-semibold text-[#101828] dark:text-white">
              Active Setup: <span className="text-[#2563EB] dark:text-blue-400">{activeTemplateTitle}</span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Saved Default Template:{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {templateState.defaultTemplateTitle}
              </strong>{' '}
              — Switch freely; if you don&apos;t like a template, return to your default without losing your own manual work.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasNonDefaultActive && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={revertToDefault}
                className="min-h-[42px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>
                  {busyAction === 'revert-default'
                    ? 'Restoring Default...'
                    : `Go Back to Default (${
                        templateState.defaultTemplateId === 'clean'
                          ? 'Clean Workspace'
                          : templateState.defaultTemplateTitle
                      })`}
                </span>
              </button>
            )}

            {templateState.previousTemplateId &&
              templateState.previousTemplateId !== templateState.defaultTemplateId && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={revertToPrevious}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-semibold inline-flex items-center gap-2"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {busyAction === 'revert-previous'
                      ? 'Restoring...'
                      : `Back to Previous (${templateState.previousTemplateTitle || 'Previous'})`}
                  </span>
                </button>
              )}

            {templateState.defaultTemplateId !== 'clean' && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setAsDefaultTemplate('clean')}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Use Clean Workspace as Default
              </button>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between">
          <span>{error}</span>
          <Link to="/upgrade" className="font-bold underline">
            View Plans
          </Link>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-400">Loading templates...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {templates.map((tpl) => {
            const isAdmin = user?.role && user.role !== 'customer';
            const locked =
              !isAdmin &&
              ((tpl.included_in_plan === 'pro' && entitlement?.planCode !== 'pro') ||
                (tpl.included_in_plan === 'plus' && entitlement?.planCode === 'trial'));
            const isActive = activeTemplateId === tpl.id;
            const isDefault = templateState.defaultTemplateId === tpl.id;

            return (
              <div
                key={tpl.id}
                className={`rounded-2xl border bg-white dark:bg-[#101828] p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isActive
                    ? 'border-[#2563EB] ring-1 ring-[#2563EB]/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-[#2563EB]">{tpl.category}</span>
                    <div className="flex items-center gap-2">
                      {isActive && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 font-semibold">
                          Active
                        </span>
                      )}
                      {isDefault && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
                          Default
                        </span>
                      )}
                      <span className="capitalize">Included in {tpl.included_in_plan}</span>
                    </div>
                  </div>
                  <h2 className="mt-1.5 text-lg font-bold">{tpl.title}</h2>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    {tpl.description}
                  </p>
                </div>

                {locked ? (
                  <Link
                    to="/upgrade"
                    className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center justify-center gap-2 text-slate-600 dark:text-slate-300"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Upgrade to {tpl.included_in_plan.toUpperCase()} to Use</span>
                  </Link>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => applyTemplate(tpl.id)}
                      className="flex-1 min-w-[160px] min-h-[42px] px-3 rounded-xl bg-[#2563EB] hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold"
                    >
                      {busyAction === `apply:${tpl.id}`
                        ? 'Applying...'
                        : isActive
                          ? 'Re-apply Template'
                          : 'Apply Template to Workspace'}
                    </button>

                    <button
                      type="button"
                      disabled={busyAction !== null || isDefault}
                      onClick={() => setAsDefaultTemplate(tpl.id)}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                        isDefault
                          ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <Star className="w-3.5 h-3.5" />
                      <span>{isDefault ? 'Default' : 'Set as Default'}</span>
                    </button>

                    {isActive && hasNonDefaultActive && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={revertToDefault}
                        className="w-full min-h-[38px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Don&apos;t like it? Go Back to Default Template</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ---------- NOTIFICATIONS ----------
interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  action_url: string | null;
  is_read: number;
  created_at: string;
}

export const NotificationsPage: React.FC = () => {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    apiFetch<{notifications: NotificationRow[]}>('/api/productivity/notifications')
      .then((d) => setItems(d.notifications || []))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const markRead = async (id: string) => {
    await apiFetch(`/api/productivity/notifications/${id}/read`, {method: 'POST'});
    load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Bell className="w-6 h-6 text-[#2563EB]" />
          <span>Notifications Center</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Trial milestones, billing confirmations, and workspace alarms & reminders.
        </p>
      </div>

      <AlarmPreferencesBar />

      {loading ? (
        <div className="text-sm text-slate-400">Loading notifications...</div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-8 text-center text-sm text-slate-500">
          You have no notifications yet.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-2xl border p-4 flex items-start justify-between gap-4 ${
                n.is_read
                  ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828]'
                  : 'border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20'
              }`}
            >
              <div>
                <div className="text-sm font-bold">{n.title}</div>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{n.body}</p>
                <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-400 tabular-nums">
                  <span>{n.created_at.slice(0, 16).replace('T', ' ')}</span>
                  {n.action_url && (
                    <Link to={n.action_url} className="text-[#2563EB] font-semibold">
                      Open
                    </Link>
                  )}
                </div>
              </div>
              {!n.is_read && (
                <button
                  type="button"
                  onClick={() => markRead(n.id)}
                  className="shrink-0 p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Read</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------- GLOBAL SEARCH ----------
export const GlobalSearchPage: React.FC = () => {
  const {tasks, ideas, projects, goals, habits, notes, journal, calendar} = useAppStore();
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const list: Array<{type: string; title: string; subtitle: string; to: string}> = [];

    tasks.forEach((t) => {
      if (t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) {
        list.push({type: 'Task', title: t.title, subtitle: `${t.status} · ${t.priority}`, to: '/app/tasks'});
      }
    });
    ideas.forEach((i) => {
      if (
        i.title.toLowerCase().includes(q) ||
        i.rawText.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q)
      ) {
        list.push({type: 'Idea', title: i.title, subtitle: `${i.category} · ${i.stage}`, to: '/app/ideas'});
      }
    });
    projects.forEach((p) => {
      if (p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)) {
        list.push({type: 'Project', title: p.name, subtitle: p.status, to: '/app/projects'});
      }
    });
    goals.forEach((g) => {
      if (g.title.toLowerCase().includes(q)) {
        list.push({type: 'Goal', title: g.title, subtitle: g.timeframe, to: '/app/goals'});
      }
    });
    habits.forEach((h) => {
      if (h.title.toLowerCase().includes(q)) {
        list.push({type: 'Habit', title: h.title, subtitle: h.scheduleType, to: '/app/habits'});
      }
    });
    notes.forEach((n) => {
      if (n.title.toLowerCase().includes(q) || n.contentHtml.toLowerCase().includes(q)) {
        list.push({type: 'Note', title: n.title, subtitle: n.category, to: '/app/notes'});
      }
    });
    journal.forEach((j) => {
      if (j.reflection.toLowerCase().includes(q) || j.achievements.toLowerCase().includes(q)) {
        list.push({type: 'Journal', title: `${j.entryDate} (${j.period})`, subtitle: j.reflection.slice(0, 80), to: '/app/notes'});
      }
    });
    calendar.forEach((c) => {
      if (c.title.toLowerCase().includes(q)) {
        list.push({type: 'Event', title: c.title, subtitle: c.startAt.slice(0, 16), to: '/app/calendar'});
      }
    });

    return list.slice(0, 50);
  }, [query, tasks, ideas, projects, goals, habits, notes, journal, calendar]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Search className="w-6 h-6 text-[#2563EB]" />
          <span>Global Search</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Search across tasks, Idea Vault records, projects, goals, habits, notes, journal, and calendar events.
        </p>
      </div>

      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Type to search everything in your NexaDay workspace..."
        autoFocus
        className="w-full min-h-[48px] rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] px-4 text-sm"
      />

      {query.trim() && (
        <div className="space-y-2.5">
          <div className="text-xs text-slate-500 tabular-nums">
            {results.length} matching result(s)
          </div>
          {results.map((r, idx) => (
            <Link
              key={idx}
              to={r.to}
              className="block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-4 hover:border-[#2563EB]"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm">{r.title}</span>
                <span className="text-xs font-semibold text-[#2563EB]">{r.type}</span>
              </div>
              <div className="mt-1 text-xs text-slate-500 truncate">{r.subtitle}</div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------- SUPPORT CENTER (Accessible even when trial/sub expired) ----------
interface TicketRow {
  id: string;
  category: string;
  priority: string;
  status: string;
  subject: string;
  updated_at: string;
  messages: Array<{id: string; sender_role: string; body: string; created_at: string}>;
}

export const SupportPage: React.FC = () => {
  const {authenticated, entitlement} = useAppStore();
  const [tickets, setTickets] = useState<TicketRow[]>([]);
  const [category, setCategory] = useState('Billing & Subscriptions');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high'>('normal');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);

  const loadTickets = () => {
    if (!authenticated) return;
    apiFetch<{tickets: TicketRow[]}>('/api/support/tickets')
      .then((d) => setTickets(d.tickets || []))
      .catch(() => {});
  };

  useEffect(() => {
    loadTickets();
  }, [authenticated]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch<{id: string}>('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify({category, priority, subject, body}),
    });
    setSubject('');
    setBody('');
    setSubmitted(`Support ticket ${res.id} submitted. Our team will reply shortly.`);
    loadTickets();
  };

  const inner = (
    <div className="max-w-3xl mx-auto space-y-6 py-4">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <HelpCircle className="w-6 h-6 text-[#2563EB]" />
          <span>NexaDay Support Center</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Direct assistance for billing, Paystack verification, account recovery, or technical questions.
        </p>
      </div>

      {!authenticated ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Sign in to submit an account-linked support ticket or reach us via the public contact page.
          </p>
          <div className="flex gap-3">
            <Link
              to="/auth"
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
            >
              Sign In
            </Link>
            <Link
              to="/contact"
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              Public Contact Info
            </Link>
          </div>
        </div>
      ) : (
        <>
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
              >
                <option>Billing & Subscriptions</option>
                <option>Paystack / Mobile Money Verification</option>
                <option>Sync & Offline PWA</option>
                <option>Data Export / Privacy</option>
                <option>Bug Report / Feature Request</option>
              </select>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'low' | 'normal' | 'high')}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm"
              >
                <option value="low">Low Priority</option>
                <option value="normal">Normal Priority</option>
                <option value="high">High Priority</option>
              </select>
            </div>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject..."
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3.5 text-sm"
              required
            />
            <textarea
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Describe how we can help..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3.5 text-sm"
              required
            />
            {submitted && <p className="text-xs text-[#16A34A] font-medium">{submitted}</p>}
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
            >
              Submit Ticket
            </button>
          </form>

          <div className="space-y-3">
            {tickets.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2"
              >
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t.category}</span>
                  <span className="font-semibold capitalize">{t.status.replace('_', ' ')}</span>
                </div>
                <div className="font-bold">{t.subject}</div>
                <div className="space-y-2 pt-2">
                  {t.messages.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 text-xs"
                    >
                      <div className="font-semibold capitalize text-slate-500 mb-0.5">
                        {m.sender_role} · {m.created_at.slice(0, 16).replace('T', ' ')}
                      </div>
                      <p>{m.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );

  if (authenticated && entitlement?.hasProductivityAccess) {
    return <AppShell>{inner}</AppShell>;
  }
  return <PublicLayout>{inner}</PublicLayout>;
};

// ---------- CRYPTO HELPERS FOR ENCRYPTED LOCAL BACKUPS ----------
async function deriveAesKey(passphrase: string, saltBytes: Uint8Array) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations: 150000,
      hash: 'SHA-256',
    },
    baseKey,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt']
  );
}

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- SETTINGS & PRIVACY / ENCRYPTED BACKUP ----------
interface SessionItem {
  id: string;
  device_label: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

export const SettingsPage: React.FC = () => {
  const {user, theme, setTheme, tasks, ideas, bootstrapAuth, refreshWorkspaceData, logout, showToast} =
    useAppStore();
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [occupation, setOccupation] = useState(user?.occupation || '');
  const [workingStart, setWorkingStart] = useState(user?.workingHoursStart || '08:00');
  const [workingEnd, setWorkingEnd] = useState(user?.workingHoursEnd || '17:00');
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string>('');
  const [backupPassword, setBackupPassword] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadSessions = () => {
    apiFetch<{sessions: SessionItem[]; currentSessionId: string}>('/api/auth/sessions')
      .then((d) => {
        setSessions(d.sessions || []);
        setCurrentSessionId(d.currentSessionId || '');
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadSessions();
  }, []);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/account/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        displayName,
        occupation,
        workingHoursStart: workingStart,
        workingHoursEnd: workingEnd,
      }),
    });
    await bootstrapAuth({silent: true});
    showToast('Profile updated');
  };

  const downloadCsv = (filename: string, rows: string[][]) => {
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleEncryptedBackup = async () => {
    if (backupPassword.length < 8) {
      setStatusMsg('Use an encryption passphrase of at least 8 characters.');
      return;
    }
    const bundle = await apiFetch<Record<string, unknown>>('/api/account/export');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(backupPassword, salt);
    const encoded = new TextEncoder().encode(JSON.stringify(bundle));
    const cipherBuf = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, key, encoded);

    const payload = {
      format: 'nexaday-aes-gcm-v1',
      createdAt: new Date().toISOString(),
      salt: toB64(salt),
      iv: toB64(iv),
      ciphertext: toB64(new Uint8Array(cipherBuf)),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexaday-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg('Encrypted AES-GCM backup downloaded.');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (restorePassword.length < 8) {
      setStatusMsg('Enter your backup passphrase before selecting an encrypted backup file.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        format?: string;
        salt: string;
        iv: string;
        ciphertext: string;
      };
      if (parsed.format !== 'nexaday-aes-gcm-v1') {
        throw new Error('Unrecognized encrypted backup format.');
      }
      const key = await deriveAesKey(restorePassword, fromB64(parsed.salt));
      const plainBuf = await crypto.subtle.decrypt(
        {name: 'AES-GCM', iv: fromB64(parsed.iv) as BufferSource},
        key,
        fromB64(parsed.ciphertext) as BufferSource
      );
      const bundle = JSON.parse(new TextDecoder().decode(plainBuf)) as {
        tasks?: Array<{title: string; description?: string; priority?: string}>;
        ideas?: Array<{title?: string; raw_text?: string; rawText?: string; category?: string}>;
      };

      for (const t of (bundle.tasks || []).slice(0, 50)) {
        await apiFetch('/api/productivity/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: t.title,
            description: t.description || '',
            priority: t.priority || 'medium',
          }),
        });
      }
      for (const i of (bundle.ideas || []).slice(0, 50)) {
        await apiFetch('/api/productivity/ideas', {
          method: 'POST',
          body: JSON.stringify({
            title: i.title,
            rawText: i.rawText || i.raw_text || i.title || 'Restored idea',
            category: i.category || 'Other',
          }),
        });
      }
      await refreshWorkspaceData({silent: true});
      setStatusMsg('Encrypted backup decrypted and restored successfully.');
    } catch {
      setStatusMsg('Failed to decrypt backup. Verify passphrase and file integrity.');
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== 'DELETE') return;
    await apiFetch('/api/account', {method: 'DELETE'});
    await logout();
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Settings className="w-6 h-6 text-[#2563EB]" />
          <span>Settings, Privacy & Backups</span>
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage your profile, theme, active sessions, encrypted backups, and account data.
        </p>
      </div>

      <form
        onSubmit={saveProfile}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4"
      >
        <h2 className="text-base font-bold">Profile & Working Hours</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="text-xs font-semibold">
            Display Name
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm font-normal"
            />
          </label>
          <label className="text-xs font-semibold">
            Occupation / Focus
            <input
              type="text"
              value={occupation}
              onChange={(e) => setOccupation(e.target.value)}
              className="mt-1 w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-sm font-normal"
            />
          </label>
          <div className="text-xs font-semibold">
            <span className="block mb-1.5">Working Hours Start (AM/PM)</span>
            <TimePicker12h value={workingStart} onChange={setWorkingStart} />
          </div>
          <div className="text-xs font-semibold">
            <span className="block mb-1.5">Working Hours End (AM/PM)</span>
            <TimePicker12h value={workingEnd} onChange={setWorkingEnd} />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold">Theme:</span>
            {(['light', 'dark', 'system'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                className={`px-3 py-1.5 rounded-lg capitalize font-medium ${
                  theme === t
                    ? 'bg-[#2563EB] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <button
            type="submit"
            className="min-h-[42px] px-5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
          >
            Save Profile
          </button>
        </div>
      </form>

      {/* Install PWA & Exports */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Exports & Offline App</h2>
            <p className="text-xs text-slate-500">
              Download your records anytime in open JSON, CSV, or `.ics` calendar formats.
            </p>
          </div>
          <PWAInstallButton />
        </div>

        <div className="flex flex-wrap gap-2.5">
          <a
            href="/api/account/export"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            <Download className="w-4 h-4 text-[#2563EB]" />
            <span>Full JSON Export</span>
          </a>
          <button
            type="button"
            onClick={() =>
              downloadCsv('nexaday-tasks.csv', [
                ['Title', 'Category', 'Priority', 'Status', 'Due Date'],
                ...tasks.map((t) => [t.title, t.category, t.priority, t.status, t.dueDate || '']),
              ])
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            <Download className="w-4 h-4 text-[#16A34A]" />
            <span>Tasks CSV</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadCsv('nexaday-ideas.csv', [
                ['Title', 'Category', 'Stage', 'Priority', 'Description'],
                ...ideas.map((i) => [i.title, i.category, i.stage, i.priority, i.description]),
              ])
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            <Download className="w-4 h-4 text-[#D97706]" />
            <span>Ideas CSV</span>
          </button>
          <a
            href="/api/productivity/calendar/export.ics"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
          >
            <Download className="w-4 h-4" />
            <span>Calendar (.ics)</span>
          </a>
        </div>
      </div>

      {/* Password-Encrypted AES-GCM Backup & Restore */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-[#16A34A]" />
          <h2 className="text-base font-bold">Password-Encrypted Local Backup (AES-256-GCM)</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <input
              type="password"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              placeholder="Encryption passphrase (8+ chars)"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
            />
            <button
              type="button"
              onClick={handleEncryptedBackup}
              className="w-full min-h-[42px] rounded-xl bg-[#101828] dark:bg-[#2563EB] text-white text-xs font-semibold flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Export Encrypted Backup</span>
            </button>
          </div>
          <div className="space-y-2">
            <input
              type="password"
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              placeholder="Passphrase to decrypt backup"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 text-xs"
            />
            <label className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Select Encrypted File to Restore</span>
              <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" />
            </label>
          </div>
        </div>
        {statusMsg && <p className="text-xs font-medium text-[#2563EB]">{statusMsg}</p>}
      </div>

      {/* Active Sessions */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Active Sessions</h2>
          <button
            type="button"
            onClick={logout}
            className="text-xs font-semibold text-slate-500 hover:text-[#DC2626]"
          >
            Sign Out This Device
          </button>
        </div>
        <div className="space-y-2">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs"
            >
              <div>
                <div className="font-semibold">
                  {s.device_label || 'Web Session'}{' '}
                  {s.id === currentSessionId ? '(Current)' : ''}
                </div>
                <div className="text-slate-400 tabular-nums">
                  Created {s.created_at.slice(0, 16).replace('T', ' ')}
                  {s.revoked_at ? ' · Revoked' : ''}
                </div>
              </div>
              {!s.revoked_at && s.id !== currentSessionId && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/auth/sessions/${s.id}/revoke`, {method: 'POST'});
                    loadSessions();
                  }}
                  className="text-red-600 font-semibold"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Permanent Account Deletion */}
      <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-red-50/40 dark:bg-red-950/20 p-5 space-y-3">
        <h2 className="text-base font-bold text-[#DC2626] flex items-center gap-2">
          <Trash2 className="w-4 h-4" />
          <span>Delete Account & Workspace Data</span>
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          This permanently removes your tasks, ideas, projects, goals, habits, notes, and journal entries. Type <strong>DELETE</strong> to confirm.
        </p>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={deleteConfirm}
            onChange={(e) => setDeleteConfirm(e.target.value)}
            placeholder="Type DELETE"
            className="min-h-[42px] rounded-xl border border-red-200 dark:border-red-800 bg-white dark:bg-slate-900 px-3 text-xs"
          />
          <button
            type="button"
            disabled={deleteConfirm !== 'DELETE'}
            onClick={handleDeleteAccount}
            className="min-h-[42px] px-4 rounded-xl bg-[#DC2626] text-white text-xs font-semibold disabled:opacity-40"
          >
            Permanently Delete Account
          </button>
        </div>
      </div>
    </div>
  );
};
