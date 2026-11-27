import React, {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {InteractiveCard, StaggerGroup, StaggerItem} from '../../components/MotionPrimitives';
import {PublicLayout} from '../../components/PublicLayout';
import {PWAInstallButton} from '../../components/PWAInstallButton';
import {apiFetch} from '../../lib/api';

export const FeaturesPage: React.FC = () => (
  <PublicLayout>
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
      <div className="space-y-4">
        <h1 className="text-3xl sm:text-4xl font-extrabold text-[#101828] dark:text-white">
          The Complete Idea-to-Execution Productivity Platform
        </h1>
        <p className="text-slate-600 dark:text-slate-300 max-w-2xl">
          Every module inside NexaDay is connected so spontaneous ideas seamlessly evolve into
          milestones, scheduled tasks, focus sessions, and measurable outcomes.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/auth?mode=trial"
            className="inline-flex items-center px-5 py-3 rounded-xl bg-[#2563EB] text-white text-sm font-semibold min-h-[44px]"
          >
            Start Your 7-Day Free Trial
          </Link>
          <PWAInstallButton />
        </div>
      </div>

      <StaggerGroup className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {[
          {
            title: 'NexaDay Idea Vault',
            body: 'Three-second instant idea capture with auto-saved drafts, voice-to-text, 13 categories, custom pipeline stages, feasibility/impact scoring, and direct conversion to projects, tasks, goals, or calendar blocks.',
          },
          {
            title: 'Tasks, Subtasks & Recurrence',
            body: 'List, Kanban, and Calendar views with Critical/High/Medium/Low priorities, subtasks, daily/weekly/monthly recurrence, time estimates, and Top 3 Priority focus.',
          },
          {
            title: 'Smart Daily Planner & Calendar',
            body: 'Hourly daily time blocking, unscheduled task inbox, local schedule conflict detection, .ICS calendar export, and Google Calendar workflow readiness.',
          },
          {
            title: 'Projects, Goals & Habit Streaks',
            body: 'Real progress calculated directly from linked tasks and milestones, multi-timeframe goals, and custom weekday habit trackers that never penalize future dates.',
          },
          {
            title: 'Focus Timer & Notes/Journal',
            body: 'Timestamp-persistent Pomodoro focus timer that survives tab sleep, sanitized rich-text notes, and private morning/evening journals kept off external unpaid AI APIs.',
          },
          {
            title: 'Encrypted Backups & Data Portability',
            body: 'Download full JSON, CSV tasks/ideas, .ICS calendars, or Web Crypto AES-GCM password-encrypted backups anytime.',
          },
        ].map((f) => (
          <StaggerItem key={f.title}>
            <InteractiveCard className="h-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6">
              <h2 className="text-lg font-bold text-[#101828] dark:text-white">{f.title}</h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {f.body}
              </p>
            </InteractiveCard>
          </StaggerItem>
        ))}
      </StaggerGroup>
    </div>
  </PublicLayout>
);

export const BlogPage: React.FC = () => {
  const [posts, setPosts] = useState<
    Array<{id: string; slug: string; title: string; excerpt: string; body_html: string; published_at: string}>
  >([]);

  useEffect(() => {
    apiFetch<{posts: typeof posts}>('/api/public/cms')
      .then((d) => setPosts(d.posts))
      .catch(() => {});
  }, []);

  return (
    <PublicLayout>
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
        <div>
          <h1 className="text-3xl font-extrabold text-[#101828] dark:text-white">
            NexaDay Product Guides & Updates
          </h1>
          <p className="mt-2 text-slate-600 dark:text-slate-300">
            Workflow guides, productivity architecture notes, and platform releases from NexaFlow Technologies.
          </p>
        </div>

        <div className="space-y-6">
          {posts.map((post) => (
            <article
              key={post.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-6 space-y-3"
            >
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {post.published_at?.slice(0, 10)}
              </div>
              <h2 className="text-xl font-bold text-[#101828] dark:text-white">{post.title}</h2>
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {post.excerpt}
              </p>
              <div
                className="text-sm text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed"
                dangerouslySetInnerHTML={{__html: post.body_html}}
              />
            </article>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
};

export const AboutPage: React.FC = () => (
  <PublicLayout>
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
      <h1 className="text-3xl font-extrabold text-[#101828] dark:text-white">About NexaDay</h1>
      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
        NexaDay is developed by NexaFlow Technologies with a focus on builders, professionals,
        students, and researchers across Ghana, Africa, and international markets.
      </p>
      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
        Our core philosophy is simple: great ideas fail not from lack of creativity, but from the
        friction between capturing an idea and turning it into daily scheduled action.
      </p>
    </div>
  </PublicLayout>
);

export const ContactPage: React.FC = () => {
  const [sent, setSent] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !message.trim()) return;
    setSent(true);
  };

  return (
    <PublicLayout>
      <div className="max-w-xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
        <h1 className="text-3xl font-extrabold text-[#101828] dark:text-white">
          Contact NexaFlow Technologies
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Questions about subscriptions, Ghana Mobile Money billing, or institutional rollouts? Send
          us a message or open a tracked ticket inside your Support Center once signed in.
        </p>

        {sent ? (
          <div className="rounded-2xl border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/30 p-6 text-sm text-green-900 dark:text-green-200">
            Thank you, {name}. Your inquiry has been noted. For faster tracked responses, sign in
            and submit a ticket in the Support Center.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] px-4 text-sm"
            />
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Your email address"
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] px-4 text-sm"
            />
            <textarea
              rows={4}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="How can we help?"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#101828] p-4 text-sm"
            />
            <button
              type="submit"
              className="w-full min-h-[44px] rounded-xl bg-[#2563EB] text-white font-semibold text-sm"
            >
              Send Message
            </button>
          </form>
        )}
      </div>
    </PublicLayout>
  );
};

export const LegalPage: React.FC<{kind: 'privacy' | 'terms' | 'cancellation'}> = ({kind}) => {
  const titles = {
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
    cancellation: 'Subscription, Cancellation & Refund Policy',
  };

  return (
    <PublicLayout>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-5">
        <h1 className="text-3xl font-extrabold text-[#101828] dark:text-white">{titles[kind]}</h1>
        {kind === 'privacy' && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <p>
              NexaFlow Technologies collects only the account identifiers and productivity records
              you intentionally store in NexaDay. We do not sell customer data or show third-party
              advertisements.
            </p>
            <p>
              Private notes, daily journals, and confidential business ideas are excluded from
              external unpaid AI model transmissions. You may export a full JSON copy of your data
              or permanently delete your account at any time, even after a trial expires.
            </p>
          </div>
        )}
        {kind === 'terms' && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <p>
              New accounts receive one 7-day (168-hour) free trial with no upfront payment. After
              the trial expires, productivity access locks until a Plus or Pro subscription is
              purchased.
            </p>
            <p>
              Customer records are preserved upon trial or subscription expiration rather than
              deleted solely for non-renewal.
            </p>
          </div>
        )}
        {kind === 'cancellation' && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <p>
              All subscriptions use USD base pricing ($5/mo or $50/yr Plus; $10/mo or $100/yr Pro)
              converted to GHS at checkout via the latest approved exchange rate locked for 15
              minutes. Renewals are manual—no silent automatic charges are made.
            </p>
            <p>
              Cancelling an active paid subscription preserves full access until the end of your
              current paid billing period. No trial deposit or trial refund applies because the
              7-day trial is completely free. Paid transaction refunds may be reviewed via Support.
            </p>
          </div>
        )}
      </div>
    </PublicLayout>
  );
};
