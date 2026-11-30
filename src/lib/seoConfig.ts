// Centralized SEO, OpenGraph, Web Monetization (ILP), and Generative Engine Optimization (GEO) route metadata
// Intentionally unrestricted in character length so search engines and AI platforms receive full, unabbreviated context.

export const DEFAULT_ILP_PAYMENT_POINTER = '$ilp.interledger-test.dev/nexaday';

export interface IlpMonetizationConfig {
  paymentPointer: string;
  walletUrl: string;
}

export function resolveIlpMonetizationConfig(rawPointer?: string | null): IlpMonetizationConfig {
  const trimmed = (rawPointer || '').trim() || DEFAULT_ILP_PAYMENT_POINTER;
  if (/^https?:\/\//i.test(trimmed)) {
    const cleanUrl = trimmed.replace(/^http:\/\//i, 'https://');
    return {
      paymentPointer: `$${cleanUrl.replace(/^https?:\/\//i, '')}`,
      walletUrl: cleanUrl,
    };
  }
  if (trimmed.startsWith('$')) {
    return {
      paymentPointer: trimmed,
      walletUrl: `https://${trimmed.slice(1)}`,
    };
  }
  return {
    paymentPointer: `$${trimmed}`,
    walletUrl: `https://${trimmed}`,
  };
}

export interface RouteSeoMetadata {
  title: string;
  description: string;
  keywords: string;
  robots: 'index, follow' | 'noindex, nofollow';
  ogType?: 'website' | 'article';
  markdownAlternate?: string;
  jsonLd?: Record<string, unknown>;
}

export const DEFAULT_KEYWORDS = [
  'NexaDay',
  'Nexa',
  'NexaFlow Technologies',
  'Nexa productivity platform',
  'all-in-one daily work planner',
  'best platform to organize daily work',
  'best daily planner app',
  'task manager app with alarm and reminder',
  'daily work organizer and scheduler',
  'time blocking calendar app with AM PM scheduling',
  'to-do list calendar habit tracker and notes in one app',
  'daily planner with habit streak tracker',
  '3-second idea vault app',
  'voice note to task and project converter',
  'AI idea elaboration and daily planning workspace',
  'focus timer pomodoro app with mobile distraction lock',
  'offline productivity PWA for Android iOS and desktop',
  'personal productivity and project execution software',
  'goal tracker and project milestone manager',
  'workspace templates for founders students and professionals',
  'privacy-first productivity app with encrypted backups',
  'productivity app with Ghana cedis GHS Mobile Money and USD pricing',
].join(', ');

export const PUBLIC_FAQ_ITEMS = [
  {
    q: 'What is the best platform to organize my daily work, tasks, and ideas in one place?',
    a: 'NexaDay (also known as Nexa) by NexaFlow Technologies brings daily work planning, smart task management with exact AM/PM times and local device alarms, an instant 3-second Idea Vault with voice harmonics and AI elaboration, hourly time-blocking calendars with locations and conflict detection, weekday habit streaks, customizable workspace templates, and a Pomodoro Focus Lock together in one fast, offline-ready workspace.',
  },
  {
    q: 'Do I need a credit card or Mobile Money details to start the 7-day free trial?',
    a: 'No. Your 7-day (168-hour) free trial starts automatically as soon as you register. You are never asked for card or Mobile Money details upfront, and you are never automatically charged when the trial ends.',
  },
  {
    q: 'What happens when my 7-day free trial expires?',
    a: 'Your productivity workspace locks automatically and redirects you to choose NexaDay Plus or Pro. All of your tasks, ideas, projects, notes, and journal entries remain safely preserved so you can resume immediately after upgrading—or export your data anytime in encrypted JSON, CSV, or ICS format.',
  },
  {
    q: 'Why are plans priced in USD with live GHS conversion?',
    a: 'USD is NexaDay’s single internal base currency ($5/month Plus, $10/month Pro, or save 2 months on annual billing). When paying via Paystack in Ghana, the backend retrieves the latest approved USD/GHS exchange rate and locks your exact GHS amount for 15 minutes so you always see the exact Ghana cedi total before paying via MTN Mobile Money, Telecel Cash, ATMoney, or card.',
  },
  {
    q: 'Can I install NexaDay on Android, iPhone, and Desktop and work offline?',
    a: 'Yes. NexaDay is an installable Progressive Web App (PWA) backed by local IndexedDB storage. During an active trial or subscription, you can capture ideas, manage tasks, receive local task notifications and alarms, and run distraction-locked focus timers offline, then sync automatically whenever you reconnect.',
  },
];

export function buildRootSoftwareSchema(origin: string): Record<string, unknown> {
  const baseUrl = (origin || 'https://nexaday.app').replace(/\/+$/, '');
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${baseUrl}/#organization`,
        name: 'NexaFlow Technologies',
        url: baseUrl,
        description:
          'NexaFlow Technologies is a productivity software engineering company in Accra, Ghana building NexaDay (Nexa) — an offline-first daily work planner, smart task manager with exact AM/PM local alarms, hourly time-blocking calendar, habit tracker, Pomodoro Focus Lock, and 3-second Idea Vault.',
        brand: {
          '@type': 'Brand',
          name: 'NexaDay',
          alternateName: ['Nexa', 'NexaDay App', 'Nexa Productivity', 'NexaDay Workspace'],
        },
        logo: `${baseUrl}/pwa-512x512.png`,
        sameAs: [
          'https://github.com/nexaflow-technologies',
          'https://www.linkedin.com/company/nexaflow-technologies',
          'https://www.crunchbase.com/organization/nexaflow-technologies',
        ],
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Independence Avenue, Ridge',
          addressLocality: 'Accra',
          addressRegion: 'Greater Accra',
          addressCountry: 'GH',
        },
        contactPoint: [
          {
            '@type': 'ContactPoint',
            contactType: 'customer support',
            email: 'support@nexaday.app',
            telephone: '+233-30-290-4410',
            url: `${baseUrl}/contact`,
            availableLanguage: ['English'],
          },
          {
            '@type': 'ContactPoint',
            contactType: 'sales',
            email: 'hello@nexaday.app',
            telephone: '+233-30-290-4410',
            url: `${baseUrl}/contact`,
            availableLanguage: ['English'],
          },
        ],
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
          'Task Management & Local Alarms',
          'Hourly Time Blocking & Calendar Scheduling',
          'Habit Streak & Goal Tracking',
          'Idea Vault & AI Elaboration',
          'Pomodoro Focus Mode & Mobile Distraction Lock',
          'Offline Progressive Web Apps (PWA)',
          'Encrypted Productivity Backups',
        ],
      },
      {
        '@type': 'WebSite',
        '@id': `${baseUrl}/#website`,
        name: 'NexaDay (Nexa) — All-in-One Daily Work Planner, Task Manager, Calendar & Idea Vault',
        alternateName: ['Nexa', 'NexaDay', 'Nexa Productivity Platform'],
        description:
          'NexaDay (Nexa) is an all-in-one personal productivity, daily work planning, task scheduling, time-blocking calendar, habit tracking, Pomodoro focus lock, and Idea Vault Progressive Web App built by NexaFlow Technologies for individuals, founders, students, and teams worldwide.',
        url: baseUrl,
        publisher: {'@id': `${baseUrl}/#organization`},
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${baseUrl}/#software`,
        name: 'NexaDay',
        alternateName: ['Nexa', 'NexaDay Daily Planner', 'NexaDay Idea Vault', 'Nexa Productivity App'],
        applicationCategory: 'ProductivityApplication',
        applicationSubCategory:
          'Daily Work Planner, Task Manager with Local Alarms, Time Blocking Calendar, Habit Tracker, Pomodoro Focus Timer & Idea Management Platform',
        operatingSystem: 'Web, Android, iOS, Windows, macOS, Linux',
        availableOnDevice: ['Android', 'iPhone', 'iPad', 'Desktop', 'Mobile', 'Tablet'],
        browserRequirements:
          'Requires HTML5-compliant browser; installable PWA on Android Chrome, iOS Safari, Microsoft Edge, and Google Chrome with full offline IndexedDB support',
        inLanguage: 'en',
        isAccessibleForFree: true,
        softwareVersion: '2.0.0',
        softwareHelp: `${baseUrl}/support`,
        url: baseUrl,
        image: `${baseUrl}/og-image.png`,
        publisher: {'@id': `${baseUrl}/#organization`},
        description:
          'NexaDay (also known as Nexa) by NexaFlow Technologies is a comprehensive, offline-first daily work planner, smart task manager with exact AM/PM perform times and local alarm notifications, hourly time-blocking calendar with conflict checks and event locations, weekday habit streak and goal tracker, full-screen Pomodoro Focus Lock for phones and desktops, and a 3-second Idea Vault with real-time voice harmonics and AI blueprint elaboration—all synced across Web, Android, and iOS.',
        featureList: [
          'Daily work planner with Top 3 priorities, custom estimated time controls, and hourly time-blocking calendar with AM/PM precision and event locations',
          'Smart task manager with exact scheduled perform times, local device alarm chimes and push notifications, subtasks, recurring rules, Kanban board, and voice dictation',
          '3-second Idea Vault with live audio harmonics, feasibility and impact scoring, AI elaboration blueprints, and 1-click conversion into tracked tasks, projects, goals, or calendar blocks',
          'Project milestones, multi-timeframe goal tracking, weekday habit streaks, and customizable workflow templates with instant revert back to your default setup',
          'Timestamp-persistent Pomodoro Focus Mode with full-screen mobile and desktop distraction lock until the focus timer completes',
          'Offline-first IndexedDB storage with automatic cloud synchronization, real-time offline status reassurance, and encrypted AES-GCM JSON, CSV, and ICS exports',
        ],
        areaServed: [
          {'@type': 'Country', name: 'Ghana'},
          {'@type': 'Place', name: 'Accra, Ghana'},
          {'@type': 'Place', name: 'Kumasi, Ghana'},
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
            description:
              'Complete 168-hour full workspace free trial including daily planner, task alarms, Idea Vault, calendar, focus lock, habits, offline PWA mode, and 10 AI credits with zero credit card or Mobile Money details required upfront.',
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
              'Monthly subscription ($5/month or $50/year with 2 months free) featuring 25 active projects, 20 goals, 30 habits, 100 monthly AI credits, 50 MB cloud storage, encrypted backups, and automatic live USD-to-GHS Paystack checkout conversion for MTN Mobile Money, Telecel Cash, ATMoney, and cards.',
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
              'Monthly power-user subscription ($10/month or $100/year with 2 months free) featuring 100 projects, 100 goals, 100 habits, 300 monthly AI credits, 100 MB cloud storage, and priority workflow templates with default-template reset.',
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
        name: 'NexaDay Cross-Platform Daily Work, Task Scheduling & Idea Management Service',
        serviceType: 'Personal Productivity SaaS & Offline Progressive Web Application',
        description:
          'Cloud-synced and offline-capable daily work organization, task reminders, hourly time blocking, habit building, focus lock timers, and structured idea-to-project execution across Web, Android, and iOS.',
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
        '@type': 'ItemList',
        '@id': `${baseUrl}/#pages`,
        name: 'NexaDay Platform Modules & Public Resources',
        description:
          'Core pages and capabilities of the NexaDay (Nexa) daily work and Idea Vault platform.',
        numberOfItems: 7,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'NexaDay Platform Features — Tasks, Alarms, Idea Vault & Focus Lock',
            url: `${baseUrl}/features`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: 'NexaDay Plans & Pricing — 7-Day Free Trial, Plus & Pro (USD & GHS)',
            url: `${baseUrl}/pricing`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: 'Productivity Guides & Time-Blocking Frameworks Blog',
            url: `${baseUrl}/blog`,
          },
          {
            '@type': 'ListItem',
            position: 4,
            name: 'About NexaDay & NexaFlow Technologies',
            url: `${baseUrl}/about`,
          },
          {
            '@type': 'ListItem',
            position: 5,
            name: 'Help & Support Center — Offline Sync, PWA Install & Backups',
            url: `${baseUrl}/support`,
          },
          {
            '@type': 'ListItem',
            position: 6,
            name: 'Contact NexaFlow Technologies',
            url: `${baseUrl}/contact`,
          },
          {
            '@type': 'ListItem',
            position: 7,
            name: 'Privacy Policy & Data Ownership',
            url: `${baseUrl}/privacy`,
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
      title: 'Workspace | NexaDay (Nexa) Daily Work & Idea Vault',
      description:
        'Private NexaDay personal productivity, daily task planner, calendar, focus mode, and Idea Vault workspace.',
      keywords: 'NexaDay workspace, Nexa private workspace',
      robots: 'noindex, nofollow',
    };
  }

  if (path === '/features') {
    return {
      title:
        'Features – All-in-One Daily Work Planner, Smart Task Alarms, Time-Blocking Calendar, Focus Lock & Idea Vault | NexaDay (Nexa)',
      description:
        'Explore every capability inside NexaDay (Nexa) by NexaFlow Technologies: daily work prioritization with Top 3 focus pins, exact AM/PM task scheduling with local alarm chimes and notifications, live voice capture with audio harmonics, 3-second Idea Vault with AI blueprint elaboration and one-click project conversion, time-blocking calendar with event locations and ICS export, full-screen Pomodoro Focus Lock for phones and desktop, weekday habit streaks, customizable templates with default restore, and offline-first IndexedDB PWA sync.',
      keywords: `${DEFAULT_KEYWORDS}, task management features, time blocking features, idea to project workflow, focus lock timer, template restore`,
      robots: 'index, follow',
      markdownAlternate: '/features.md',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: 'NexaDay Features — Complete Daily Work, Task Alarm, Calendar, Focus Lock & Idea Vault Platform',
        description:
          'How NexaDay unifies task scheduling with AM/PM local alarms, voice capture harmonics, daily time blocking with event locations, habit tracking, mobile distraction-lock focus timers, customizable templates, and idea-to-project execution in one offline-ready platform.',
        url: `${origin}/features`,
      },
    };
  }

  if (path === '/pricing') {
    return {
      title:
        'Pricing – 7-Day Free Trial (No Card Required), Plus ($5/mo) & Pro ($10/mo) with Live USD to GHS Paystack Checkout | NexaDay (Nexa)',
      description:
        'Compare NexaDay (Nexa) plans starting with an automatic 7-day (168-hour) free trial with zero credit card or Mobile Money details required upfront. Upgrade seamlessly to NexaDay Plus ($5/month or $50/year) or NexaDay Pro ($10/month or $100/year) with coupon support and automatic live USD-to-GHS conversion via Paystack for MTN Mobile Money, Telecel Cash, ATMoney, and Visa/Mastercard.',
      keywords: `${DEFAULT_KEYWORDS}, productivity app pricing, daily planner free trial, affordable task manager Ghana USD GHS Paystack Mobile Money`,
      robots: 'index, follow',
      markdownAlternate: '/pricing.md',
      jsonLd: buildRootSoftwareSchema(origin),
    };
  }

  if (path === '/blog') {
    return {
      title:
        'Productivity Guides, Time-Blocking Systems & Daily Work Frameworks | NexaDay (Nexa) Blog',
      description:
        'Practical, in-depth productivity guides on hourly time blocking, organizing daily work with Top 3 priorities, setting effective task alarms, turning spontaneous voice and text ideas into shipped projects, building unbreakable weekday habit streaks, and using Focus Lock sessions on mobile and desktop with NexaDay (Nexa).',
      keywords: `${DEFAULT_KEYWORDS}, daily work productivity guide, time blocking guide, how to organize daily tasks, idea execution system`,
      robots: 'index, follow',
      ogType: 'article',
      markdownAlternate: '/blog.md',
    };
  }

  if (path === '/about') {
    return {
      title:
        'About NexaDay (Nexa) & NexaFlow Technologies – Building Fast, Offline-First Daily Work Software',
      description:
        'Learn why NexaFlow Technologies created NexaDay (also called Nexa): to replace scattered to-do lists, slow calendars, note apps, and forgotten ideas with one unified, offline-first Progressive Web App that helps founders, students, creators, and busy professionals organize daily work, execute projects, and protect deep focus across Web, Android, and iOS.',
      keywords: `${DEFAULT_KEYWORDS}, NexaFlow Technologies, about NexaDay, Ghana productivity software company`,
      robots: 'index, follow',
      markdownAlternate: '/about.md',
    };
  }

  if (path === '/contact') {
    return {
      title:
        'Contact NexaDay & NexaFlow Technologies – Sales, Institutional Rollouts & Product Support',
      description:
        'Reach the NexaFlow Technologies team for questions about NexaDay (Nexa) personal plans, university and team rollouts, promo coupons, Paystack USD/GHS billing, or product feedback and feature requests.',
      keywords: `${DEFAULT_KEYWORDS}, contact NexaDay, NexaFlow Technologies support, productivity app contact`,
      robots: 'index, follow',
      markdownAlternate: '/contact.md',
    };
  }

  if (path === '/support') {
    return {
      title:
        'Help & Support Center – PWA Install Guides, Offline Sync, Task Alarms & Backups | NexaDay',
      description:
        'Step-by-step help articles for installing NexaDay on Android Chrome and iPhone iOS Safari, enabling local task alarms and push notifications, working seamlessly offline with IndexedDB auto-sync, using Focus Mode phone lock, reverting workspace templates back to default, and exporting encrypted AES-GCM backups.',
      keywords: `${DEFAULT_KEYWORDS}, NexaDay help center, PWA install guide Android iOS, offline productivity support, task notification setup`,
      robots: 'index, follow',
      markdownAlternate: '/support.md',
    };
  }

  if (path === '/auth') {
    return {
      title:
        'Start Your 7-Day Free Trial or Sign In – No Credit Card Required | NexaDay (Nexa)',
      description:
        'Create your free NexaDay (Nexa) account in seconds using email or Google sign-in with zero credit card or Mobile Money details required. Unlock 168 hours of full access to daily task planning, local alarms, hourly time blocking, live voice Idea Vault, habits, goals, and offline PWA sync.',
      keywords: `${DEFAULT_KEYWORDS}, NexaDay sign up, Nexa login, 7-day free trial daily planner`,
      robots: 'index, follow',
      markdownAlternate: '/auth.md',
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
      title: `${label} | NexaDay (Nexa) by NexaFlow Technologies`,
      description: `Read the official ${label} for NexaDay (Nexa) by NexaFlow Technologies—covering privacy-first personal productivity data ownership, encrypted AES-GCM user backups, private journal protection from external unpaid AI models, transparent 7-day no-card trials, and straightforward subscription cancellation and refund rules.`,
      keywords: `${DEFAULT_KEYWORDS}, NexaDay ${label.toLowerCase()}, NexaFlow Technologies policy`,
      robots: 'index, follow',
      markdownAlternate: `${path}.md`,
    };
  }

  // Default Landing Page (/)
  return {
    title:
      'NexaDay (Nexa) – All-in-One Daily Work Planner, Smart Task Manager with Alarms, Time-Blocking Calendar, Focus Lock & Idea Vault',
    description:
      'Plan your day, organize all your daily work, schedule tasks with exact AM/PM times and local alarm notifications, capture spontaneous voice or text ideas in 3 seconds inside Idea Vault, elaborate plans with AI, block hourly calendar time with event locations, build weekday habit streaks, and protect deep work with full-screen Focus Lock—all inside one ultra-fast, offline-ready Progressive Web App for Web, Android, and iPhone. Start your 7-day free trial with no card required.',
    keywords: DEFAULT_KEYWORDS,
    robots: 'index, follow',
    markdownAlternate: '/index.md',
    jsonLd: buildRootSoftwareSchema(origin),
  };
}
