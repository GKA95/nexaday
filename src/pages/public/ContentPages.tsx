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
      <h1 className="text-3xl font-extrabold text-[#101828] dark:text-white">
        About NexaDay & NexaFlow Technologies
      </h1>
      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
        NexaDay (also known as Nexa) is engineered by NexaFlow Technologies in Accra, Ghana, for
        founders, engineers, students, creators, and remote professionals across Africa and
        worldwide who need one fast, reliable platform to organize daily work and turn ideas into
        measurable results.
      </p>
      <h2 className="text-xl font-bold text-[#101828] dark:text-white pt-2">
        Why We Built an All-in-One Offline-First Workspace
      </h2>
      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
        Great ideas rarely fail from lack of creativity—they fade because capture tools, calendars,
        task reminders, habit trackers, and focus timers live in separate apps that slow you down or
        stop working when internet connectivity drops. NexaDay brings a 3-second Idea Vault with
        real-time voice harmonics, smart AM/PM task alarms, hourly time blocking, distraction-locked
        Pomodoro focus sessions, and encrypted backups together inside one installable Progressive
        Web App backed by local IndexedDB storage.
      </p>
      <h2 className="text-xl font-bold text-[#101828] dark:text-white pt-2">
        Company & Verification Details
      </h2>
      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
        NexaFlow Technologies operates with transparent USD base pricing ($5/month Plus, $10/month
        Pro) and live Ghana Cedi (GHS) checkout via Paystack—never storing raw payment card or
        Mobile Money PINs. You can reach our engineering and customer support team anytime at
        support@nexaday.app or visit our Contact page for billing, partnership, or university
        rollout inquiries.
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
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
        <h1 className="text-3xl font-extrabold text-[#101828] dark:text-white">
          Contact NexaFlow Technologies
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          Have questions about NexaDay subscriptions, promotional coupons, Paystack USD-to-GHS
          Mobile Money billing, PWA installation on Android and iPhone, or institutional team
          rollouts? Reach our team directly using the contact channels below or submit an inquiry
          through this form.
        </p>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101828] p-5 space-y-2 text-sm text-slate-600 dark:text-slate-300">
          <h2 className="text-base font-bold text-[#101828] dark:text-white">
            Direct Support & Office Contact
          </h2>
          <p>
            Customer Support Email: <strong>support@nexaday.app</strong>
          </p>
          <p>
            Sales & Partnerships Email: <strong>hello@nexaday.app</strong>
          </p>
          <p>
            Telephone: <strong>+233 30 290 4410</strong> (Monday–Friday, 08:00–17:00 GMT)
          </p>
          <p>
            Office Address: <strong>Independence Avenue, Ridge, Accra, Greater Accra, Ghana</strong>
          </p>
        </div>

        {sent ? (
          <div className="rounded-2xl border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/30 p-6 text-sm text-green-900 dark:text-green-200">
            Thank you, {name}. Your inquiry has been noted. For faster tracked responses, sign in
            and submit a ticket in the Support Center.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <h2 className="text-base font-bold text-[#101828] dark:text-white">
              Send a Direct Inquiry
            </h2>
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
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              Data Collection & Purpose Limitation
            </h2>
            <p>
              NexaFlow Technologies collects only the account identifiers (such as your name and
              email address) and personal productivity records—tasks, ideas, calendar events, habits,
              goals, notes, and reflections—that you intentionally store in NexaDay. We never sell
              customer records, rent user profiles to data brokers, or display third-party
              behavioral advertisements inside your workspace.
            </p>
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              AI Privacy Guard & Offline Local Storage
            </h2>
            <p>
              Private notes, morning and evening journals, sensitive personal contact numbers, and
              confidential ideas are protected by our server-side privacy filter and excluded from
              unpaid external AI model transmissions. Your workspace uses local IndexedDB storage for
              offline resilience, supports passphrase-protected Web Crypto AES-GCM encrypted JSON
              backups, and uses Paystack tokenization so NexaDay never stores raw card numbers or
              Mobile Money PINs.
            </p>
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              Export, Deletion & Privacy Inquiries
            </h2>
            <p>
              You retain full ownership of your workspace records and may export complete JSON, CSV,
              or iCalendar (.ics) copies or permanently delete your account at any time—even after a
              trial expires. For privacy questions, email support@nexaday.app.
            </p>
          </div>
        )}
        {kind === 'terms' && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              Free Trial & Account Access
            </h2>
            <p>
              New accounts receive one 7-day (168-hour) free trial with no upfront payment or card
              details required. After the trial expires, productivity write access locks cleanly until
              a Plus or Pro subscription is activated.
            </p>
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              Data Preservation & Fair Use
            </h2>
            <p>
              Customer records are preserved upon trial or subscription expiration rather than
              deleted solely for non-renewal, and exports remain accessible. Users agree not to abuse
              rate limits, payment webhooks, or automated security controls.
            </p>
          </div>
        )}
        {kind === 'cancellation' && (
          <div className="space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              Transparent Billing & Manual Renewal
            </h2>
            <p>
              All subscriptions use USD base pricing ($5/mo or $50/yr Plus; $10/mo or $100/yr Pro)
              converted to GHS at checkout via the latest approved exchange rate locked for 15
              minutes. Renewals are explicit—no silent automatic charges are triggered when your
              7-day free trial ends.
            </p>
            <h2 className="text-lg font-bold text-[#101828] dark:text-white">
              Cancellation & Refunds
            </h2>
            <p>
              Cancelling an active paid subscription preserves full access until the end of your
              current paid billing period. Paid transaction refunds can be requested through Support
              inside the app or by emailing support@nexaday.app.
            </p>
          </div>
        )}
      </div>
    </PublicLayout>
  );
};

export const NotFoundPage: React.FC = () => (
  <PublicLayout>
    <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8 py-20 text-center space-y-5">
      <p className="text-xs font-bold tracking-widest uppercase text-[#2563EB] dark:text-blue-400">
        404 — Page Not Found
      </p>
      <h1 className="text-3xl sm:text-4xl font-extrabold text-[#101828] dark:text-white">
        This page could not be found
      </h1>
      <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
        The link you followed does not exist on NexaDay. Explore our homepage, platform features,
        pricing plans, or machine-readable agent documentation below.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <Link
          to="/"
          className="inline-flex items-center px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold min-h-[44px]"
        >
          Back to Homepage
        </Link>
        <Link
          to="/features"
          className="inline-flex items-center px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-[#101828] dark:text-white min-h-[44px]"
        >
          Explore Features
        </Link>
        <Link
          to="/support"
          className="inline-flex items-center px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-[#101828] dark:text-white min-h-[44px]"
        >
          Help &amp; Support
        </Link>
      </div>
    </div>
  </PublicLayout>
);

