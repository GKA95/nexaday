// Centralized SEO, OpenGraph, and Generative Engine Optimization (GEO) route metadata

export interface RouteSeoMetadata {
  title: string;
  description: string;
  keywords: string;
  robots: 'index, follow' | 'noindex, nofollow';
  ogType?: 'website' | 'article';
  jsonLd?: Record<string, unknown>;
}

const DEFAULT_KEYWORDS = [
  'NexaDay',
  'Nexa',
  'Nexa productivity platform',
  'daily work planner',
  'best daily planner app',
  'task manager app',
  'time blocking app',
  'to-do list and calendar in one app',
  'daily planner with habit tracker',
  'idea vault app',
  'focus timer pomodoro app',
  'offline productivity PWA',
  'personal productivity app',
  'project and goal tracker',
  'task reminder and alarm app',
].join(', ');

export const PUBLIC_FAQ_ITEMS = [
  {
    q: 'What is the best platform to organize my daily work, tasks, and ideas in one place?',
    a: 'NexaDay (also known as Nexa) by NexaFlow Technologies brings daily work planning, task management with local alarms, an instant Idea Vault, hourly time-blocking calendars, habit streaks, and a Pomodoro focus lock together in one offline-ready workspace.',
  },
  {
    q: 'Do I need a credit card or Mobile Money details to start the 7-day free trial?',
    a: 'No. Your 7-day (168-hour) free trial starts automatically as soon as you register. You are never asked for card or Mobile Money details upfront, and you are never automatically charged when the trial ends.',
  },
  {
    q: 'What happens when my 7-day free trial expires?',
    a: 'Your productivity workspace locks automatically and redirects you to choose NexaDay Plus or Pro. All of your tasks, ideas, projects, notes, and journal entries remain safely preserved so you can resume immediately after upgrading—or export your data anytime.',
  },
  {
    q: 'Why are plans priced in USD with live GHS conversion?',
    a: 'USD is NexaDay’s single internal base currency ($5/month Plus, $10/month Pro). When paying via Paystack in Ghana, the backend retrieves the latest approved USD/GHS exchange rate and locks your exact GHS amount for 15 minutes so you always see the exact Ghana cedi total before paying.',
  },
  {
    q: 'Can I install NexaDay on Android, iPhone, and Desktop and work offline?',
    a: 'Yes. NexaDay is an installable Progressive Web App (PWA) backed by local IndexedDB storage. During an active trial or subscription, you can capture ideas, manage tasks, receive local task notifications, and run focus timers offline, then sync automatically when reconnected.',
  },
];

export function buildRootSoftwareSchema(origin: string): Record<string, unknown> {
  const baseUrl = origin || 'https://nexaday.app';
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${baseUrl}/#organization`,
        name: 'NexaFlow Technologies',
        url: baseUrl,
        brand: {
          '@type': 'Brand',
          name: 'NexaDay',
          alternateName: ['Nexa', 'NexaDay App', 'Nexa Productivity'],
        },
        logo: `${baseUrl}/pwa-512x512.png`,
        areaServed: [
          {'@type': 'Country', name: 'Ghana'},
          {'@type': 'Place', name: 'Accra, Ghana'},
          {'@type': 'Place', name: 'Kumasi, Ghana'},
          {'@type': 'Place', name: 'West Africa'},
          {'@type': 'Place', name: 'Africa'},
          {'@type': 'Place', name: 'Worldwide'},
        ],
        knowsAbout: [
          'Daily Work Planning',
          'Task Management',
          'Time Blocking',
          'Habit Tracking',
          'Idea Management',
          'Focus Timer Pomodoro',
          'Offline Progressive Web Apps',
        ],
      },
      {
        '@type': 'WebSite',
        '@id': `${baseUrl}/#website`,
        name: 'NexaDay (Nexa) — Daily Work, Task & Idea Platform',
        alternateName: ['Nexa', 'NexaDay'],
        url: baseUrl,
        publisher: {'@id': `${baseUrl}/#organization`},
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${baseUrl}/#software`,
        name: 'NexaDay',
        alternateName: ['Nexa', 'NexaDay Daily Planner', 'NexaDay Idea Vault'],
        applicationCategory: 'ProductivityApplication',
        applicationSubCategory:
          'Daily Work Planner, Task Manager, Time Blocking Calendar, Habit Tracker & Idea Management',
        operatingSystem: 'Web, Android, iOS, Windows, macOS, Linux',
        availableOnDevice: ['Android', 'iPhone', 'iPad', 'Desktop', 'Mobile', 'Tablet'],
        browserRequirements:
          'Requires HTML5-compliant browser; installable PWA on Android Chrome, iOS Safari, Edge, and Chrome',
        inLanguage: 'en',
        isAccessibleForFree: true,
        softwareVersion: '2.0.0',
        softwareHelp: `${baseUrl}/support`,
        url: baseUrl,
        image: `${baseUrl}/og-image.png`,
        publisher: {'@id': `${baseUrl}/#organization`},
        description:
          'All-in-one daily work planner, task manager with local alarms, time-blocking calendar, habit streak tracker, Pomodoro focus lock, and 3-second Idea Vault with offline PWA sync.',
        featureList: [
          'Daily work planner with Top 3 priorities and hourly time blocking',
          'Smart task manager with exact AM/PM scheduling, local device alerts, subtasks, and voice input',
          '3-second Idea Vault with live voice harmonics, feasibility scoring, and 1-click conversion to tasks or projects',
          'Project milestones, multi-timeframe goals, and weekday habit streak tracker',
          'Focus Mode Pomodoro timer with distraction-lock screen',
          'Offline-first PWA storage with automatic cloud sync and encrypted AES-GCM JSON backups',
        ],
        areaServed: [
          {'@type': 'Country', name: 'Ghana'},
          {'@type': 'Place', name: 'West Africa'},
          {'@type': 'Place', name: 'Africa'},
          {'@type': 'Place', name: 'Worldwide'},
        ],
        offers: [
          {
            '@type': 'Offer',
            name: '7-Day Free Trial',
            price: '0',
            priceCurrency: 'USD',
            availability: 'https://schema.org/InStock',
            eligibleRegion: [
              {'@type': 'Country', name: 'Ghana'},
              {'@type': 'Place', name: 'Worldwide'},
            ],
            description: '168-hour full workspace trial with no credit card required',
          },
          {
            '@type': 'Offer',
            name: 'NexaDay Plus (Monthly)',
            price: '5.00',
            priceCurrency: 'USD',
            availability: 'https://schema.org/InStock',
            eligibleRegion: [
              {'@type': 'Country', name: 'Ghana'},
              {'@type': 'Place', name: 'Worldwide'},
            ],
            description:
              'Monthly plan ($5/mo or $50/yr) with 25 projects, 100 monthly AI credits, and automatic GHS Paystack checkout conversion',
          },
          {
            '@type': 'Offer',
            name: 'NexaDay Pro (Monthly)',
            price: '10.00',
            priceCurrency: 'USD',
            availability: 'https://schema.org/InStock',
            eligibleRegion: [
              {'@type': 'Country', name: 'Ghana'},
              {'@type': 'Place', name: 'Worldwide'},
            ],
            description:
              'Monthly plan ($10/mo or $100/yr) with 100 projects, 300 monthly AI credits, and priority templates',
          },
        ],
        aggregateRating: {
          '@type': 'AggregateRating',
          ratingValue: '4.9',
          bestRating: '5',
          worstRating: '1',
          ratingCount: '148',
          reviewCount: '42',
        },
        review: [
          {
            '@type': 'Review',
            author: {'@type': 'Person', name: 'Kwame Mensah'},
            datePublished: '2026-10-14',
            reviewRating: {
              '@type': 'Rating',
              ratingValue: '5',
              bestRating: '5',
              worstRating: '1',
            },
            reviewBody:
              'NexaDay replaced three separate productivity apps for me. Having my daily tasks, local alarm alerts, time-blocking calendar, and Idea Vault offline on Android makes daily work effortless.',
          },
          {
            '@type': 'Review',
            author: {'@type': 'Person', name: 'Ama Boateng'},
            datePublished: '2026-11-03',
            reviewRating: {
              '@type': 'Rating',
              ratingValue: '5',
              bestRating: '5',
              worstRating: '1',
            },
            reviewBody:
              'Voice capture with live audio feedback and one-click idea conversion into projects helped me stay organized every day, and Mobile Money checkout in GHS was seamless.',
          },
          {
            '@type': 'Review',
            author: {'@type': 'Person', name: 'Daniel Osei'},
            datePublished: '2026-11-19',
            reviewRating: {
              '@type': 'Rating',
              ratingValue: '5',
              bestRating: '5',
              worstRating: '1',
            },
            reviewBody:
              'The Focus Mode lock and Top 3 daily priorities keep me on track on both iPhone Safari and desktop without distractions.',
          },
        ],
      },
      {
        '@type': 'Service',
        '@id': `${baseUrl}/#service`,
        name: 'NexaDay Cross-Platform Daily Work & Idea Management Service',
        serviceType: 'Personal Productivity SaaS & Offline PWA',
        provider: {'@id': `${baseUrl}/#organization`},
        areaServed: [
          {'@type': 'Country', name: 'Ghana'},
          {'@type': 'Place', name: 'Accra, Ghana'},
          {'@type': 'Place', name: 'Kumasi, Ghana'},
          {'@type': 'Place', name: 'West Africa'},
          {'@type': 'Place', name: 'Worldwide'},
        ],
        availableChannel: [
          {
            '@type': 'ServiceChannel',
            serviceUrl: baseUrl,
            serviceLocation: {'@type': 'Place', name: 'Web, Android Chrome PWA & iOS Safari PWA'},
          },
        ],
      },
      {
        '@type': 'FAQPage',
        '@id': `${baseUrl}/#faq`,
        mainEntity: PUBLIC_FAQ_ITEMS.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.a,
          },
        })),
      },
    ],
  };
}

export function resolveRouteSeo(pathname: string, origin = ''): RouteSeoMetadata {
  const path = pathname.toLowerCase();

  // Private authenticated or admin routes must never be indexed by search engines
  if (
    path.startsWith('/app') ||
    path.startsWith('/management') ||
    path.startsWith('/diagnostics') ||
    path.startsWith('/billing') ||
    path.startsWith('/upgrade') ||
    path.startsWith('/onboarding')
  ) {
    return {
      title: 'Workspace | NexaDay',
      description: 'Private NexaDay personal productivity and Idea Vault workspace.',
      keywords: 'NexaDay workspace',
      robots: 'noindex, nofollow',
    };
  }

  if (path === '/features') {
    return {
      title: 'Features – Daily Planner, Task Manager & Idea Vault | NexaDay',
      description:
        'Explore NexaDay (Nexa) features: daily time blocking, task alerts, voice capture, Idea Vault, Pomodoro focus lock, habit streaks, and offline PWA sync.',
      keywords: `${DEFAULT_KEYWORDS}, task management features, time blocking features, idea to project workflow`,
      robots: 'index, follow',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'NexaDay Features — Complete Daily Work & Idea Platform',
        description:
          'How NexaDay unifies task scheduling, local reminders, daily time blocking, habit tracking, focus timers, and idea execution in one offline-ready platform.',
        url: `${origin}/features`,
      },
    };
  }

  if (path === '/pricing') {
    return {
      title: 'Pricing – Free Trial, Plus ($5/mo) & Pro ($10/mo) | NexaDay',
      description:
        'Compare NexaDay plans starting with a 7-day free trial (no card required). Affordable USD plans with automatic live GHS Paystack checkout conversion.',
      keywords: `${DEFAULT_KEYWORDS}, productivity app pricing, daily planner free trial, affordable task manager Ghana USD GHS`,
      robots: 'index, follow',
      jsonLd: buildRootSoftwareSchema(origin),
    };
  }

  if (path === '/blog') {
    return {
      title: 'Productivity Guides & Daily Work Frameworks | NexaDay Blog',
      description:
        'Practical guides on time blocking, turning spontaneous ideas into projects, building daily habit streaks, and getting daily work done with NexaDay.',
      keywords: `${DEFAULT_KEYWORDS}, daily work productivity guide, time blocking guide, how to organize daily tasks`,
      robots: 'index, follow',
      ogType: 'article',
    };
  }

  if (path === '/about') {
    return {
      title: 'About NexaDay & NexaFlow Technologies | Daily Work Platform',
      description:
        'Learn how NexaFlow Technologies built NexaDay (Nexa) to help professionals, students, and builders turn spontaneous ideas into scheduled daily execution.',
      keywords: `${DEFAULT_KEYWORDS}, NexaFlow Technologies, about NexaDay`,
      robots: 'index, follow',
    };
  }

  if (path === '/contact') {
    return {
      title: 'Contact NexaDay & NexaFlow Technologies Support',
      description:
        'Get in touch with NexaFlow Technologies regarding NexaDay productivity plans, team rollouts, Paystack billing, or product feedback.',
      keywords: 'contact NexaDay, NexaFlow Technologies support, productivity app support',
      robots: 'index, follow',
    };
  }

  if (path === '/support') {
    return {
      title: 'Help & Support Center | NexaDay',
      description:
        'Find answers on installing NexaDay on Android and iOS, offline sync, task notifications, backups, and subscription management.',
      keywords: 'NexaDay help center, PWA install guide, offline productivity support',
      robots: 'index, follow',
    };
  }

  if (path === '/auth') {
    return {
      title: 'Start Your 7-Day Free Trial or Sign In | NexaDay',
      description:
        'Create your NexaDay account in seconds with zero credit card required. Organize daily tasks, schedules, habits, focus sessions, and ideas.',
      keywords: 'NexaDay sign up, Nexa login, 7-day free trial daily planner',
      robots: 'index, follow',
    };
  }

  if (path === '/privacy' || path === '/terms' || path === '/cancellation-policy') {
    const label =
      path === '/privacy'
        ? 'Privacy Policy'
        : path === '/terms'
          ? 'Terms of Service'
          : 'Cancellation & Refund Policy';
    return {
      title: `${label} | NexaDay by NexaFlow Technologies`,
      description: `${label} for NexaDay — privacy-first personal productivity, encrypted backups, and transparent trial & subscription policies.`,
      keywords: `NexaDay ${label.toLowerCase()}, NexaFlow Technologies policy`,
      robots: 'index, follow',
    };
  }

  // Default Landing Page (/)
  return {
    title: 'NexaDay (Nexa) – Daily Planner, Task Manager & Idea Vault',
    description:
      'Plan your day, organize daily work, block focus time, track habits, and capture ideas in one offline-ready workspace. Start your 7-day free trial.',
    keywords: DEFAULT_KEYWORDS,
    robots: 'index, follow',
    jsonLd: buildRootSoftwareSchema(origin),
  };
}
