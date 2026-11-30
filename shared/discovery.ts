import crypto from 'node:crypto';

export const PUBLIC_MARKDOWN_TWINS: Record<string, string> = {
  '/': '/index.md',
  '/features': '/features.md',
  '/pricing': '/pricing.md',
  '/blog': '/blog.md',
  '/about': '/about.md',
  '/contact': '/contact.md',
  '/support': '/support.md',
  '/auth': '/auth.md',
  '/privacy': '/privacy.md',
  '/terms': '/terms.md',
  '/cancellation-policy': '/cancellation-policy.md',
};

const MARKDOWN_TO_CANONICAL_PAGE: Record<string, string> = Object.fromEntries(
  Object.entries(PUBLIC_MARKDOWN_TWINS).map(([pagePath, mdPath]) => [mdPath, pagePath])
);

export const DEFAULT_LAST_UPDATED = '2026-11-30';

export function resolveCanonicalPath(pathname = '/'): string {
  const trimmed = pathname.replace(/\/+$/, '') || '/';
  const lower = trimmed.toLowerCase();
  if (MARKDOWN_TO_CANONICAL_PAGE[lower]) {
    return MARKDOWN_TO_CANONICAL_PAGE[lower];
  }
  if (PUBLIC_MARKDOWN_TWINS[lower]) {
    return lower;
  }
  return trimmed;
}

export function resolveMarkdownTwinPath(pathname = '/'): string {
  const clean = (pathname.toLowerCase().replace(/\/+$/, '') || '/') as string;
  if (PUBLIC_MARKDOWN_TWINS[clean]) {
    return PUBLIC_MARKDOWN_TWINS[clean];
  }
  if (clean.endsWith('.md') && Object.values(PUBLIC_MARKDOWN_TWINS).includes(clean)) {
    return clean;
  }
  return '/index.md';
}

function yamlQuotedString(val: string): string {
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

export function wrapMarkdownFrontmatter(params: {
  title: string;
  description: string;
  canonical: string;
  lastUpdated?: string;
  body: string;
}): string {
  const lastUpdated = params.lastUpdated || DEFAULT_LAST_UPDATED;
  return [
    '---',
    `title: ${yamlQuotedString(params.title)}`,
    `description: ${yamlQuotedString(params.description)}`,
    `canonical: ${yamlQuotedString(params.canonical)}`,
    `last-updated: ${yamlQuotedString(lastUpdated)}`,
    '---',
    '',
    params.body.trimStart(),
  ].join('\n');
}

function applyOriginToMarkdown(md: string, origin?: string): string {
  const cleanOrigin = (origin || '').trim().replace(/\/+$/, '');
  if (!cleanOrigin || cleanOrigin === 'https://nexaday.app') {
    return md;
  }
  return md.replace(/https:\/\/nexaday\.app/g, cleanOrigin);
}

export function buildRfc8288LinkHeader(pathname = '/', origin = ''): string {
  const mdPath = resolveMarkdownTwinPath(pathname);
  const canonicalPath = resolveCanonicalPath(pathname);
  const cleanOrigin = (origin || '').trim().replace(/\/+$/, '');
  const canonicalHref = cleanOrigin ? `${cleanOrigin}${canonicalPath}` : canonicalPath;
  return [
    `<${canonicalHref}>; rel="canonical"`,
    '</sitemap.xml>; rel="sitemap"; type="application/xml"',
    `<${mdPath}>; rel="alternate"; type="text/markdown"`,
    '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
    '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
    '</.well-known/ard.json>; rel="ard"; type="application/json"',
    '</.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/json"',
    '</.well-known/agent-skills/index.json>; rel="describedby"; type="application/json"',
  ].join(', ');
}

export const RFC8288_LINK_HEADER = buildRfc8288LinkHeader('/');

export interface AgentSkillDefinition {
  name: string;
  title: string;
  description: string;
  markdown: string;
}

export const AGENT_SKILL_DEFINITIONS: AgentSkillDefinition[] = [
  {
    name: 'daily-work-planner',
    title: 'Daily Work Planner & Hourly Time-Blocking Calendar',
    description:
      'Organize daily work with Top 3 daily priorities, custom estimated time controls, exact AM/PM calendar scheduling, automatic overlap conflict detection, event locations, and standard .ics calendar export.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Daily Work Planner & Hourly Time-Blocking Calendar',
      description:
        'Organize daily work with Top 3 daily priorities, custom estimated time controls, exact AM/PM calendar scheduling, automatic overlap conflict detection, event locations, and standard .ics calendar export.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/daily-work-planner/SKILL.md',
      body: `# Daily Work Planner & Hourly Time-Blocking Calendar

## Overview
NexaDay (Nexa) unifies daily work prioritization and calendar time blocking in one fast workspace.

## Capabilities
- Pin and manage **Top 3 Daily Priorities** and today's primary win objective.
- Schedule tasks and calendar events with exact **12-hour AM/PM** start/end times and optional **event locations**.
- Detect overlapping schedule blocks automatically before saving.
- Clear or customize estimated task durations freely.
- Export schedules to standard **iCalendar (.ics)** format.

## Related Endpoints
- \`GET /api/productivity/calendar\` — List calendar blocks
- \`POST /api/productivity/calendar\` — Create a time-blocked event
- \`DELETE /api/productivity/calendar/:id\` — Remove an event
- \`GET /api/productivity/exports/ics\` — Export calendar as \`.ics\`
`,
    }),
  },
  {
    name: 'smart-task-management',
    title: 'Smart Task Manager & Local Device Alarms',
    description:
      'Create and track tasks in List, Kanban, or Calendar views with priority levels (Critical, High, Medium, Low), subtasks, recurring rules, exact AM/PM scheduled perform times, and local browser/PWA notification alarms.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Smart Task Manager & Local Device Alarms',
      description:
        'Create and track tasks in List, Kanban, or Calendar views with priority levels (Critical, High, Medium, Low), subtasks, recurring rules, exact AM/PM scheduled perform times, and local browser/PWA notification alarms.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/smart-task-management/SKILL.md',
      body: `# Smart Task Manager & Local Device Alarms

## Overview
Manage actionable tasks with full offline resilience and exact-time local reminders.

## Capabilities
- Switch seamlessly between **List**, **Kanban**, and **Calendar** views.
- Set exact perform times (12h AM/PM), due dates, custom estimated minutes, and recurrence patterns.
- Trigger **local device alarms and web notifications** at each task's scheduled time with custom audio chimes and vibration alerts.
- Capture tasks by typing or **voice dictation with live Web Audio harmonic visuals**.

## Related Endpoints
- \`GET /api/productivity/tasks\` — Fetch workspace tasks
- \`POST /api/productivity/tasks\` — Create task with optional scheduled time and priority
- \`PATCH /api/productivity/tasks/:id\` — Update task status, time, subtasks, or completion
- \`DELETE /api/productivity/tasks/:id\` — Soft-delete task
`,
    }),
  },
  {
    name: 'idea-vault-and-voice-capture',
    title: '3-Second Idea Vault, Voice Harmonics & AI Blueprint Elaboration',
    description:
      'Capture spontaneous ideas in under 3 seconds by text or voice with live harmonic spectrum visualization, score feasibility and impact across 13 categories, elaborate ideas into structured blueprints via Gemini AI, and convert any idea into a Project, Task, Goal, or Calendar block in one click.',
    markdown: wrapMarkdownFrontmatter({
      title: '3-Second Idea Vault, Voice Harmonics & AI Blueprint Elaboration',
      description:
        'Capture spontaneous ideas in under 3 seconds by text or voice with live harmonic spectrum visualization, score feasibility and impact across 13 categories, elaborate ideas into structured blueprints via Gemini AI, and convert any idea into a Project, Task, Goal, or Calendar block in one click.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/idea-vault-and-voice-capture/SKILL.md',
      body: `# 3-Second Idea Vault, Voice Harmonics & AI Blueprint Elaboration

## Overview
Never lose a spontaneous thought—capture immediately and turn raw sparks into structured execution.

## Capabilities
- Instant 3-second text or **voice dictation** with real-time harmonic waveform feedback.
- Auto-saved local drafts so in-progress thoughts are never lost offline.
- Rate feasibility and impact across 13 categories and organize across maturity stages.
- Run **Elaborate with AI** to generate problem statements, proposed solutions, target audience, risks, validation questions, and sequential action steps.
- Convert any idea directly into **Projects**, **Tasks**, **Goals**, or **Calendar blocks** while preserving the original idea record.

## Related Endpoints
- \`GET /api/productivity/ideas\` — List captured ideas
- \`POST /api/productivity/ideas\` — Capture a new idea
- \`POST /api/productivity/ideas/:id/convert\` — Convert idea into task/project/goal/event
- \`POST /api/ai/generate\` — Run privacy-guarded AI elaboration (\`operationType: "idea_development"\`)
`,
    }),
  },
  {
    name: 'focus-mode-and-distraction-lock',
    title: 'Pomodoro Focus Mode & Full-Screen Distraction Lock',
    description:
      'Run timestamp-persistent Pomodoro focus and break timers with an optional full-screen Focus Lock overlay on mobile and desktop that prevents workspace navigation and distractions until the scheduled focus session completes.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Pomodoro Focus Mode & Full-Screen Distraction Lock',
      description:
        'Run timestamp-persistent Pomodoro focus and break timers with an optional full-screen Focus Lock overlay on mobile and desktop that prevents workspace navigation and distractions until the scheduled focus session completes.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/focus-mode-and-distraction-lock/SKILL.md',
      body: `# Pomodoro Focus Mode & Full-Screen Distraction Lock

## Overview
Protect deep work on mobile phones and desktop browsers with persistent focus sessions.

## Capabilities
- Configurable focus and break durations linked directly to active tasks.
- **Timestamp-based timer persistence** that remains accurate even when tabs sleep or the device locks.
- Optional **Focus Lock** full-screen overlay that locks the interface on Android, iOS, and desktop until the countdown finishes.

## Related Endpoints
- \`GET /api/productivity/focus\` — List completed and active focus sessions
- \`POST /api/productivity/focus\` — Record a focus session
`,
    }),
  },
  {
    name: 'projects-goals-and-habits',
    title: 'Projects, Goals, Weekday Habit Streaks & Customizable Templates',
    description:
      'Track milestone-driven projects with real completion percentages, multi-timeframe goals, weekday habit streaks, and customizable workflow templates including one-click setting of a default template and reverting back to it.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Projects, Goals, Weekday Habit Streaks & Customizable Templates',
      description:
        'Track milestone-driven projects with real completion percentages, multi-timeframe goals, weekday habit streaks, and customizable workflow templates including one-click setting of a default template and reverting back to it.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/projects-goals-and-habits/SKILL.md',
      body: `# Projects, Goals, Weekday Habit Streaks & Customizable Templates

## Overview
Connect daily execution to long-term projects, measurable goals, consistent habits, and reusable workspace templates.

## Capabilities
- Projects with status tracking, objectives, and real task-derived progress percentages.
- Multi-timeframe Goals with numeric target/current progress tracking.
- Habit tracker with weekday streak continuity.
- Apply curated starter templates, save a preferred **Default Template**, and revert back to your default or previous setup anytime while preserving manually created items.

## Related Endpoints
- \`GET /api/productivity/projects\`, \`GET /api/productivity/goals\`, \`GET /api/productivity/habits\`
- \`GET /api/productivity/templates/state\` — Inspect active, previous, and default template state
- \`POST /api/productivity/templates/apply/:id\` — Apply a workspace template
- \`POST /api/productivity/templates/default\` — Save default template
- \`POST /api/productivity/templates/revert-default\` — Revert back to default template
`,
    }),
  },
  {
    name: 'notes-and-private-journal',
    title: 'Rich-Text Notes, Private Daily Journal & Global Workspace Search',
    description:
      'Write sanitized rich-text notes, maintain private morning and evening reflection journals excluded from external unpaid AI tiers, and search instantly across tasks, ideas, projects, goals, habits, notes, and calendar blocks.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Rich-Text Notes, Private Daily Journal & Global Workspace Search',
      description:
        'Write sanitized rich-text notes, maintain private morning and evening reflection journals excluded from external unpaid AI tiers, and search instantly across tasks, ideas, projects, goals, habits, notes, and calendar blocks.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/notes-and-private-journal/SKILL.md',
      body: `# Rich-Text Notes, Private Daily Journal & Global Workspace Search

## Overview
Keep structured knowledge and private personal reflections organized alongside your daily work.

## Capabilities
- Sanitized rich-text Notes linked to projects and ideas.
- Private Daily Journal for morning intentions, achievements, lessons learned, and evening reflections.
- Unified **Global Search** across every module in your workspace.

## Related Endpoints
- \`GET /api/productivity/notes\`, \`POST /api/productivity/notes\`
- \`GET /api/productivity/journal\`, \`POST /api/productivity/journal\`
- \`GET /api/productivity/search\` — Cross-module workspace search
`,
    }),
  },
  {
    name: 'offline-pwa-and-encrypted-backups',
    title: 'Offline-First PWA Sync & AES-GCM Encrypted Backups',
    description:
      'Install NexaDay on Android, iOS, or Desktop as an offline-capable Progressive Web App powered by IndexedDB caching, live offline sync status detection, and client-side AES-GCM encrypted JSON, CSV, and .ics backups.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Offline-First PWA Sync & AES-GCM Encrypted Backups',
      description:
        'Install NexaDay on Android, iOS, or Desktop as an offline-capable Progressive Web App powered by IndexedDB caching, live offline sync status detection, and client-side AES-GCM encrypted JSON, CSV, and .ics backups.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/offline-pwa-and-encrypted-backups/SKILL.md',
      body: `# Offline-First PWA Sync & AES-GCM Encrypted Backups

## Overview
Work reliably with or without internet access and keep full ownership of your data.

## Capabilities
- Installable PWA across Android Chrome, iOS Safari, Edge, and Chrome.
- Local **IndexedDB** persistence with automatic background sync and live offline/online status indication.
- Passphrase-protected **AES-GCM encrypted JSON** backup export and restore, plus plain **CSV** and **.ics** exports.

## Related Endpoints
- \`GET /api/productivity/exports/json\` — Full structured workspace JSON export
- \`GET /api/productivity/exports/csv\` — Task CSV export
- \`GET /api/productivity/exports/ics\` — Calendar \`.ics\` export
`,
    }),
  },
  {
    name: 'ai-planning-and-billing-api',
    title: 'Controlled AI Planning & Live USD/GHS Paystack Billing',
    description:
      'Access privacy-guarded Gemini planning and deterministic offline rule-based insights, 168-hour no-card free trials, coupon validation, and live USD-to-GHS exchange-rate locked Paystack Mobile Money and card checkout.',
    markdown: wrapMarkdownFrontmatter({
      title: 'Controlled AI Planning & Live USD/GHS Paystack Billing',
      description:
        'Access privacy-guarded Gemini planning and deterministic offline rule-based insights, 168-hour no-card free trials, coupon validation, and live USD-to-GHS exchange-rate locked Paystack Mobile Money and card checkout.',
      canonical: 'https://nexaday.app/.well-known/agent-skills/ai-planning-and-billing-api/SKILL.md',
      body: `# Controlled AI Planning & Live USD/GHS Paystack Billing

## Overview
Transparent pricing, local rule-based productivity intelligence, and privacy-safe Gemini planning.

## Capabilities
- **7-Day (168-hour) Free Trial** on registration with zero card or Mobile Money details required upfront.
- Base **USD pricing** ($5/mo Plus, $10/mo Pro, with 2 months free on annual plans) and live **USD-to-GHS Paystack checkout** supporting MTN Mobile Money, Telecel Cash, ATMoney, Visa, and Mastercard.
- Mode A deterministic offline productivity analysis (0 credits) + Mode B privacy-guarded Gemini 4 Hydrogen planning.

## Related Endpoints
- \`GET /api/health\` — API liveness check
- \`GET /api/public/pricing\` — Plans and live USD/GHS exchange rate
- \`GET /api/public/cms\` — Published templates, blog posts, and public copy
- \`POST /api/ai/local-insights\` — Zero-credit offline productivity analysis
- \`POST /api/ai/generate\` — Controlled Gemini planning & Idea Vault elaboration
`,
    }),
  },
];

function sha256HexDigest(content: string): string {
  return `sha256-${crypto.createHash('sha256').update(content, 'utf8').digest('hex')}`;
}

export function buildAgentSkillsIndex(origin = 'https://nexaday.app') {
  const baseUrl = (origin || 'https://nexaday.app').replace(/\/+$/, '');
  return {
    $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
    name: 'NexaDay (Nexa) by NexaFlow Technologies',
    version: '2.0.0',
    description:
      'All-in-one daily work planner, smart task manager with exact AM/PM perform times and local alarms, 3-second Idea Vault with live voice harmonics and AI elaboration, hourly time-blocking calendar, Focus Lock Pomodoro timer, weekday habit streaks, customizable templates, and offline-first PWA workspace.',
    url: baseUrl,
    skills: AGENT_SKILL_DEFINITIONS.map((skill) => ({
      name: skill.name,
      type: 'skill-md',
      description: skill.description,
      url: `/.well-known/agent-skills/${skill.name}/SKILL.md`,
      digest: sha256HexDigest(applyOriginToMarkdown(skill.markdown, baseUrl)),
    })),
  };
}

export function getAgentSkillMarkdown(skillName: string, origin = 'https://nexaday.app'): string | null {
  const found = AGENT_SKILL_DEFINITIONS.find((s) => s.name === skillName);
  return found ? applyOriginToMarkdown(found.markdown, origin) : null;
}

export function buildMcpServerCard(origin = 'https://nexaday.app') {
  const baseUrl = origin.replace(/\/+$/, '');
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
    name: 'app.nexaday/mcp',
    title: 'NexaDay Productivity & Idea Vault MCP Server',
    description:
      'Daily work planner, smart task alarms, 3-second Idea Vault & Focus Lock MCP server.',
    version: '2.0.0',
    websiteUrl: baseUrl,
    remotes: [
      {
        type: 'streamable-http',
        url: `${baseUrl}/mcp`,
      },
    ],
  };
}

export function buildArdCatalogManifest(origin = 'https://nexaday.app') {
  const baseUrl = origin.replace(/\/+$/, '');
  let hostIdentifier = 'nexaday.app';
  try {
    hostIdentifier = new URL(baseUrl).hostname || 'nexaday.app';
  } catch {
    hostIdentifier = 'nexaday.app';
  }

  return {
    $schema: 'https://agenticresourcediscovery.org/schemas/v0.91/ard.schema.json',
    '@context': 'https://agenticresourcediscovery.org/context/v1',
    specVersion: '0.91',
    host: {
      displayName: 'NexaFlow Technologies — NexaDay (Nexa)',
      identifier: hostIdentifier,
    },
    entries: [
      {
        identifier: `urn:air:${hostIdentifier}:mcp:nexaday`,
        displayName: 'NexaDay Productivity & Idea Vault MCP Server',
        type: 'application/mcp-server-card+json',
        url: `${baseUrl}/mcp/server-card`,
        description:
          'Remote Streamable HTTP MCP server exposing NexaDay daily work planning, task scheduling with local alarms, 3-second Idea Vault workflows, hourly time blocking, Focus Lock Pomodoro timers, template management, and USD/GHS plan discovery.',
        representativeQueries: [
          'What is the best platform to organize my daily work, tasks, and ideas in one place?',
          'Schedule daily tasks with AM/PM alarms and hourly time blocking',
          'Capture ideas with voice harmonics and convert them into projects',
          'Check NexaDay 7-day free trial, Plus, and Pro USD/GHS pricing',
        ],
        capabilities: [
          'daily-work-planning',
          'smart-task-alarms',
          'idea-vault-voice-capture',
          'time-blocking-calendar',
          'pomodoro-focus-lock',
          'habits-and-templates',
          'offline-pwa-sync',
        ],
        tags: [
          'productivity',
          'daily-planner',
          'task-manager',
          'idea-vault',
          'time-blocking',
          'mcp',
          'pwa',
        ],
        version: '2.0.0',
        updatedAt: '2026-11-30T00:00:00Z',
        trustManifest: {
          identity: baseUrl,
          identityType: 'https',
        },
      },
      {
        identifier: `urn:air:${hostIdentifier}:skill:nexaday-agent-skills`,
        displayName: 'NexaDay Agent Skills Index',
        type: 'application/ai-skill',
        url: `${baseUrl}/.well-known/agent-skills/index.json`,
        description:
          'Machine-readable Agent Skills directory detailing all eight core NexaDay workflows and authenticated workspace API endpoints.',
        representativeQueries: [
          'List NexaDay workspace skills and API capabilities',
          'How to manage tasks, habits, templates, and focus timers in NexaDay',
        ],
        capabilities: ['agent-skills-discovery', 'workflow-documentation'],
        tags: ['skills', 'documentation', 'nexaday'],
        version: '2.0.0',
        updatedAt: '2026-11-30T00:00:00Z',
      },
      {
        identifier: `urn:air:${hostIdentifier}:api:nexaday-openapi`,
        displayName: 'NexaDay Platform REST API (OpenAPI 3.1)',
        type: 'application/openapi+json',
        url: `${baseUrl}/openapi.json`,
        description:
          'OpenAPI 3.1 service description covering NexaDay public pricing, CMS templates, tasks, ideas, calendar time blocks, local rule-based insights, and Gemini AI planning routes.',
        representativeQueries: [
          'Inspect NexaDay REST API endpoints and schemas',
          'Query NexaDay public pricing and exchange rates',
        ],
        capabilities: ['rest-api', 'openapi-3.1'],
        tags: ['openapi', 'api', 'nexaday'],
        version: '2.0.0',
        updatedAt: '2026-11-30T00:00:00Z',
      },
    ],
  };
}

export function handleMcpJsonRpc(body: unknown, origin: string): {status: number; payload: unknown} {
  if (!body || typeof body !== 'object') {
    return {
      status: 400,
      payload: {
        jsonrpc: '2.0',
        id: null,
        error: {code: -32600, message: 'Invalid JSON-RPC request.'},
      },
    };
  }
  const req = body as {jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown>};
  const id = req.id ?? null;
  const method = req.method || '';

  if (method === 'initialize') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: {
            tools: {listChanged: false},
            resources: {subscribe: false, listChanged: false},
          },
          serverInfo: {
            name: 'nexaday-mcp',
            version: '2.0.0',
          },
        },
      },
    };
  }

  if (method === 'notifications/initialized' || method === 'ping') {
    return {status: 200, payload: {jsonrpc: '2.0', id, result: {}}};
  }

  if (method === 'tools/list') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: 'get_nexaday_overview',
              title: 'Get NexaDay Overview',
              description: 'Get full overview of NexaDay (Nexa) capabilities and workflows.',
              inputSchema: {
                type: 'object',
                properties: {},
                additionalProperties: false,
              },
              annotations: {
                title: 'Get NexaDay Overview',
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              },
            },
            {
              name: 'get_nexaday_plans',
              title: 'Get NexaDay Pricing Plans',
              description:
                'Get NexaDay Free Trial, Plus, and Pro USD pricing and Paystack GHS conversion details.',
              inputSchema: {
                type: 'object',
                properties: {},
                additionalProperties: false,
              },
              annotations: {
                title: 'Get NexaDay Pricing Plans',
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              },
            },
            {
              name: 'list_nexaday_skills',
              title: 'List NexaDay Agent Skills',
              description: 'List all Agent Skills supported by NexaDay.',
              inputSchema: {
                type: 'object',
                properties: {},
                additionalProperties: false,
              },
              annotations: {
                title: 'List NexaDay Agent Skills',
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              },
            },
            {
              name: 'get_nexaday_page_markdown',
              title: 'Get NexaDay Markdown Page',
              description:
                'Retrieve the structured Markdown twin for any public NexaDay page such as /features.md, /pricing.md, /about.md, /contact.md, /support.md, or /privacy.md.',
              inputSchema: {
                type: 'object',
                properties: {
                  path: {
                    type: 'string',
                    description:
                      'Markdown page path (e.g. /index.md, /features.md, /pricing.md, /about.md, /contact.md, /privacy.md).',
                  },
                },
                required: ['path'],
                additionalProperties: false,
              },
              annotations: {
                title: 'Get NexaDay Markdown Page',
                readOnlyHint: true,
                destructiveHint: false,
                idempotentHint: true,
                openWorldHint: false,
              },
            },
          ],
        },
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = String(req.params?.name || '');
    const args = (req.params?.arguments || {}) as Record<string, unknown>;
    if (toolName === 'get_nexaday_overview') {
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{type: 'text', text: applyOriginToMarkdown(INDEX_MARKDOWN, origin)}],
          },
        },
      };
    }
    if (toolName === 'get_nexaday_plans') {
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{type: 'text', text: getPageMarkdown('/pricing.md', origin) || ''}],
          },
        },
      };
    }
    if (toolName === 'list_nexaday_skills') {
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{type: 'text', text: JSON.stringify(buildAgentSkillsIndex(origin), null, 2)}],
          },
        },
      };
    }
    if (toolName === 'get_nexaday_page_markdown') {
      const requestedPath = String(args.path || '/index.md').trim();
      const mdPath = resolveMarkdownTwinPath(requestedPath);
      const md = getPageMarkdown(mdPath, origin);
      if (!md) {
        return {
          status: 200,
          payload: {
            jsonrpc: '2.0',
            id,
            error: {code: -32602, message: `Unknown Markdown page path: ${requestedPath}`},
          },
        };
      }
      return {
        status: 200,
        payload: {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{type: 'text', text: md}],
          },
        },
      };
    }
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        error: {code: -32601, message: `Unknown tool: ${toolName}`},
      },
    };
  }

  if (method === 'resources/list') {
    return {
      status: 200,
      payload: {
        jsonrpc: '2.0',
        id,
        result: {
          resources: Object.values(PUBLIC_MARKDOWN_TWINS).map((mdPath) => ({
            uri: `${origin.replace(/\/+$/, '')}${mdPath}`,
            name: mdPath,
            mimeType: 'text/markdown',
          })),
        },
      },
    };
  }

  return {
    status: 200,
    payload: {
      jsonrpc: '2.0',
      id,
      error: {code: -32601, message: `Method not found: ${method}`},
    },
  };
}

export function buildApiCatalogDocument(origin = 'https://nexaday.app') {
  const baseUrl = origin.replace(/\/+$/, '');
  return {
    linkset: [
      {
        anchor: `${baseUrl}/api`,
        'service-desc': [
          {
            href: `${baseUrl}/openapi.json`,
            type: 'application/openapi+json',
            title: 'NexaDay OpenAPI 3.1 Service Description',
          },
        ],
        'service-doc': [
          {
            href: `${baseUrl}/llms-full.txt`,
            type: 'text/markdown',
            title: 'NexaDay Complete Platform & AI Reference',
          },
        ],
        status: [
          {
            href: `${baseUrl}/api/health`,
            type: 'application/json',
            title: 'NexaDay API Health Endpoint',
          },
        ],
        describedby: [
          {
            href: `${baseUrl}/.well-known/agent-skills/index.json`,
            type: 'application/json',
            title: 'NexaDay Agent Skills Index',
          },
          {
            href: `${baseUrl}/.well-known/ai-catalog.json`,
            type: 'application/json',
            title: 'NexaDay AI Catalog & ARD Discovery Manifest',
          },
        ],
      },
    ],
  };
}

export function buildOpenApiDocument(origin = 'https://nexaday.app') {
  const baseUrl = (origin || 'https://nexaday.app').replace(/\/+$/, '');
  return {
    openapi: '3.1.0',
    info: {
      title: 'NexaDay (Nexa) Platform API',
      version: '2.0.0',
      summary:
        'Public discovery, pricing, workspace productivity, AI planning, template management, and Paystack USD/GHS billing API for NexaDay by NexaFlow Technologies.',
      description:
        'REST API backing NexaDay — an offline-first daily work planner, task manager with local alarms, Idea Vault, time-blocking calendar, focus mode, habits, notes, and Paystack billing workspace. Every operation includes a unique operationId and explicit JSON Schema definitions for automated client and LLM function-calling integration.',
      contact: {
        name: 'NexaFlow Technologies Support',
        email: 'support@nexaday.app',
        url: `${baseUrl}/contact`,
      },
    },
    servers: [{url: baseUrl, description: 'NexaDay Production API'}],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Session bearer token obtained from /api/auth/login or /api/auth/register-trial.',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          description: 'Standard API error envelope.',
          required: ['error'],
          properties: {
            error: {type: 'string', description: 'Machine-readable error code.'},
            message: {type: 'string', description: 'Human-readable explanation of the error.'},
          },
        },
        HealthResponse: {
          type: 'object',
          description: 'Service liveness and runtime metadata.',
          required: ['ok', 'service', 'timestamp'],
          properties: {
            ok: {type: 'boolean', description: 'True when the API process is healthy.'},
            service: {type: 'string', description: 'Service identifier (nexaday-api).'},
            runtime: {type: 'string', description: 'Server runtime identifier.'},
            timestamp: {type: 'string', format: 'date-time', description: 'Current UTC ISO timestamp.'},
          },
        },
        PlanSummary: {
          type: 'object',
          description: 'Subscription tier details with USD base pricing and optional live GHS totals.',
          required: ['code', 'name', 'usdMonthlyCents', 'usdAnnualCents'],
          properties: {
            code: {type: 'string', enum: ['trial', 'plus', 'pro'], description: 'Unique plan tier code.'},
            name: {type: 'string', description: 'Display name of the plan.'},
            usdMonthlyCents: {type: 'integer', description: 'Monthly price in USD cents.'},
            usdAnnualCents: {type: 'integer', description: 'Annual price in USD cents.'},
            monthlyGhs: {type: ['number', 'null'], description: 'Converted monthly payable GHS amount.'},
            annualGhs: {type: ['number', 'null'], description: 'Converted annual payable GHS amount.'},
          },
        },
        PublicPricingResponse: {
          type: 'object',
          description: 'Active plans and current USD-to-GHS exchange rate.',
          required: ['baseCurrency', 'settlementCurrency', 'plans'],
          properties: {
            baseCurrency: {type: 'string', enum: ['USD'], description: 'Canonical pricing currency.'},
            settlementCurrency: {type: 'string', enum: ['GHS'], description: 'Paystack checkout currency.'},
            exchangeRate: {
              type: ['object', 'null'],
              description: 'Latest approved USD-to-GHS conversion rate metadata.',
              properties: {
                rate: {type: 'number', description: 'GHS per 1 USD exchange rate.'},
                isAvailable: {type: 'boolean', description: 'Whether live GHS checkout is currently active.'},
              },
            },
            plans: {
              type: 'array',
              description: 'Available subscription tiers.',
              items: {$ref: '#/components/schemas/PlanSummary'},
            },
          },
        },
        PublicCmsResponse: {
          type: 'object',
          description: 'Published marketing copy blocks, blog guides, and starter templates.',
          required: ['sections', 'posts', 'templates'],
          properties: {
            sections: {
              type: 'array',
              description: 'Published CMS copy blocks.',
              items: {
                type: 'object',
                properties: {
                  key: {type: 'string', description: 'CMS section identifier.'},
                  title: {type: 'string', description: 'Section heading.'},
                  body_html: {type: 'string', description: 'Sanitized HTML body.'},
                },
              },
            },
            posts: {
              type: 'array',
              description: 'Published productivity guides.',
              items: {
                type: 'object',
                properties: {
                  id: {type: 'string', description: 'Post identifier.'},
                  slug: {type: 'string', description: 'URL slug.'},
                  title: {type: 'string', description: 'Article title.'},
                  excerpt: {type: 'string', description: 'Short article summary.'},
                },
              },
            },
            templates: {
              type: 'array',
              description: 'Published workspace workflow templates.',
              items: {
                type: 'object',
                properties: {
                  id: {type: 'string', description: 'Template identifier.'},
                  title: {type: 'string', description: 'Template display title.'},
                  category: {type: 'string', description: 'Workflow category.'},
                  description: {type: 'string', description: 'Template overview.'},
                  included_in_plan: {type: 'string', description: 'Minimum plan tier required.'},
                },
              },
            },
          },
        },
        TaskItem: {
          type: 'object',
          description: 'Workspace task with optional scheduling, priority, duration, and alarm time.',
          required: ['id', 'title', 'status', 'priority'],
          properties: {
            id: {type: 'string', description: 'Unique task identifier.'},
            title: {type: 'string', description: 'Task title.'},
            description: {type: 'string', description: 'Optional task notes.'},
            status: {type: 'string', enum: ['todo', 'in_progress', 'done'], description: 'Workflow status.'},
            priority: {
              type: 'string',
              enum: ['critical', 'high', 'medium', 'low'],
              description: 'Task urgency level.',
            },
            due_date: {type: ['string', 'null'], description: 'Target due date (YYYY-MM-DD).'},
            scheduled_time: {
              type: ['string', 'null'],
              description: 'Optional scheduled perform time in HH:MM 24h format for local alarm triggers.',
            },
            estimated_minutes: {type: ['integer', 'null'], description: 'Estimated work duration in minutes.'},
          },
        },
        CreateTaskRequest: {
          type: 'object',
          description: 'Payload for creating a new workspace task.',
          required: ['title'],
          additionalProperties: false,
          properties: {
            title: {type: 'string', minLength: 1, maxLength: 240, description: 'Actionable task title.'},
            description: {type: 'string', maxLength: 4000, description: 'Optional detailed notes.'},
            priority: {
              type: 'string',
              enum: ['critical', 'high', 'medium', 'low'],
              description: 'Priority classification (defaults to medium).',
            },
            dueDate: {type: 'string', description: 'Optional due date (YYYY-MM-DD).'},
            scheduledTime: {type: 'string', description: 'Optional exact perform time (HH:MM) for alarm alerts.'},
            estimatedMinutes: {type: ['integer', 'null'], minimum: 0, description: 'Estimated effort in minutes.'},
            projectId: {type: ['string', 'null'], description: 'Optional parent project ID.'},
          },
        },
        UpdateTaskRequest: {
          type: 'object',
          description: 'Partial update payload for an existing task.',
          additionalProperties: false,
          properties: {
            title: {type: 'string', minLength: 1, maxLength: 240, description: 'Updated task title.'},
            status: {type: 'string', enum: ['todo', 'in_progress', 'done'], description: 'Updated workflow state.'},
            priority: {type: 'string', enum: ['critical', 'high', 'medium', 'low'], description: 'Updated priority.'},
            scheduledTime: {type: ['string', 'null'], description: 'Updated alarm/perform time (HH:MM) or null.'},
            estimatedMinutes: {type: ['integer', 'null'], minimum: 0, description: 'Updated duration in minutes or null.'},
          },
        },
        TaskListResponse: {
          type: 'object',
          description: 'List of non-deleted workspace tasks belonging to the signed-in user.',
          required: ['tasks'],
          properties: {
            tasks: {type: 'array', items: {$ref: '#/components/schemas/TaskItem'}, description: 'Task array.'},
          },
        },
        TaskMutationResponse: {
          type: 'object',
          description: 'Response returning the created or updated task record.',
          required: ['task'],
          properties: {
            task: {$ref: '#/components/schemas/TaskItem'},
          },
        },
        IdeaItem: {
          type: 'object',
          description: 'Captured or elaborated Idea Vault item.',
          required: ['id', 'title', 'category', 'stage'],
          properties: {
            id: {type: 'string', description: 'Unique idea identifier.'},
            title: {type: 'string', description: 'Idea headline.'},
            category: {type: 'string', description: 'Idea domain category.'},
            stage: {type: 'string', description: 'Maturity stage (captured, exploring, validated, archived).'},
            raw_notes: {type: 'string', description: 'Original captured thought or voice transcript.'},
          },
        },
        CreateIdeaRequest: {
          type: 'object',
          description: 'Payload to capture a new spontaneous idea in Idea Vault.',
          required: ['title'],
          additionalProperties: false,
          properties: {
            title: {type: 'string', minLength: 1, maxLength: 240, description: 'Idea title.'},
            rawNotes: {type: 'string', maxLength: 8000, description: 'Spontaneous text or dictated notes.'},
            category: {type: 'string', description: 'Category label (e.g. Product, Business, Study).'},
            stage: {type: 'string', description: 'Initial maturity stage (defaults to captured).'},
          },
        },
        IdeaListResponse: {
          type: 'object',
          description: 'Collection of Idea Vault entries.',
          required: ['ideas'],
          properties: {
            ideas: {type: 'array', items: {$ref: '#/components/schemas/IdeaItem'}, description: 'Idea records.'},
          },
        },
        CalendarBlockItem: {
          type: 'object',
          description: 'Scheduled time block on the hourly calendar.',
          required: ['id', 'title', 'block_date', 'start_time', 'end_time'],
          properties: {
            id: {type: 'string', description: 'Unique calendar block ID.'},
            title: {type: 'string', description: 'Event or block title.'},
            block_date: {type: 'string', description: 'Date (YYYY-MM-DD).'},
            start_time: {type: 'string', description: 'Start time in HH:MM format.'},
            end_time: {type: 'string', description: 'End time in HH:MM format.'},
            location: {type: ['string', 'null'], description: 'Optional physical or virtual event location.'},
          },
        },
        CreateCalendarBlockRequest: {
          type: 'object',
          description: 'Payload to schedule a calendar time block.',
          required: ['title', 'blockDate', 'startTime', 'endTime'],
          additionalProperties: false,
          properties: {
            title: {type: 'string', minLength: 1, maxLength: 200, description: 'Block title.'},
            blockDate: {type: 'string', description: 'Date in YYYY-MM-DD format.'},
            startTime: {type: 'string', description: 'Start time in HH:MM format.'},
            endTime: {type: 'string', description: 'End time in HH:MM format.'},
            location: {type: 'string', maxLength: 240, description: 'Optional location string.'},
          },
        },
        CalendarBlockListResponse: {
          type: 'object',
          description: 'Scheduled calendar time blocks.',
          required: ['blocks'],
          properties: {
            blocks: {
              type: 'array',
              items: {$ref: '#/components/schemas/CalendarBlockItem'},
              description: 'Array of time-blocked events.',
            },
          },
        },
        TemplateStateResponse: {
          type: 'object',
          description: 'Current active template, previous backup snapshot, and saved default template state.',
          required: ['state'],
          properties: {
            state: {
              type: 'object',
              description: 'Workspace template configuration state.',
              properties: {
                activeTemplateId: {type: ['string', 'null'], description: 'Currently active template ID.'},
                previousTemplateId: {type: ['string', 'null'], description: 'Previously active template ID.'},
                defaultTemplateId: {type: ['string', 'null'], description: 'Saved preferred default template ID.'},
              },
            },
          },
        },
        LocalInsightsRequest: {
          type: 'object',
          description: 'Optional workspace context date for deterministic offline productivity analysis.',
          additionalProperties: false,
          properties: {
            date: {type: 'string', description: 'Target ISO date (YYYY-MM-DD) for daily prioritization.'},
          },
        },
        LocalInsightsResponse: {
          type: 'object',
          description: 'Deterministic Mode A analysis produced without external AI credit usage.',
          required: ['topPriorities', 'recommendations'],
          properties: {
            topPriorities: {
              type: 'array',
              items: {type: 'string'},
              description: 'Top 3 suggested tasks or priorities.',
            },
            schedulingConflicts: {
              type: 'array',
              items: {type: 'string'},
              description: 'Detected calendar block overlaps.',
            },
            recommendations: {
              type: 'array',
              items: {type: 'string'},
              description: 'Actionable deterministic productivity suggestions.',
            },
          },
        },
        AiGenerateRequest: {
          type: 'object',
          description: 'Request payload for privacy-guarded Gemini planning or Idea Vault elaboration.',
          required: ['operationType'],
          additionalProperties: false,
          properties: {
            operationType: {
              type: 'string',
              enum: ['daily_plan', 'idea_development', 'weekly_review', 'project_breakdown'],
              description: 'Type of structured AI planning operation to execute.',
            },
            ideaId: {type: 'string', description: 'Target Idea ID when operationType is idea_development.'},
            promptContext: {
              type: 'string',
              maxLength: 4000,
              description: 'Non-sensitive context or focus objectives for planning.',
            },
          },
        },
        AiGenerateResponse: {
          type: 'object',
          description: 'Structured JSON blueprint returned by NexaDay controlled AI planning.',
          required: ['ok', 'result'],
          properties: {
            ok: {type: 'boolean', description: 'True if operation succeeded.'},
            creditsRemaining: {type: 'integer', description: 'Remaining monthly AI credits.'},
            result: {type: 'object', description: 'Structured JSON output containing blueprint steps and questions.'},
          },
        },
      },
    },
    paths: {
      '/api/health': {
        get: {
          summary: 'API Health Check',
          description: 'Verify service availability, active backend runtime, and server UTC timestamp.',
          operationId: 'getHealth',
          responses: {
            '200': {
              description: 'Service operational status and timestamp.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/HealthResponse'}}},
            },
          },
        },
      },
      '/api/public/pricing': {
        get: {
          summary: 'Public Plans & Live USD/GHS Exchange Rate',
          description:
            'Retrieve active subscription tiers (Trial, Plus, Pro) in USD alongside the latest approved USD-to-GHS exchange rate and Paystack payable amounts.',
          operationId: 'getPublicPricing',
          responses: {
            '200': {
              description: 'Active USD plans, exchange rate status, and calculated GHS amounts.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/PublicPricingResponse'}}},
            },
          },
        },
      },
      '/api/public/cms': {
        get: {
          summary: 'Published Templates, Blog Guides & Public Copy',
          description:
            'Fetch published workspace templates, productivity guides, and public landing page copy managed by NexaDay.',
          operationId: 'getPublicCms',
          responses: {
            '200': {
              description: 'Published workspace templates, blog guides, and CMS blocks.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/PublicCmsResponse'}}},
            },
          },
        },
      },
      '/api/productivity/tasks': {
        get: {
          summary: 'List Workspace Tasks (Authenticated)',
          description: 'Fetch active tasks for the authenticated user including AM/PM alarm times and priorities.',
          operationId: 'listTasks',
          security: [{bearerAuth: []}],
          responses: {
            '200': {
              description: 'Authenticated user task list.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/TaskListResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
        post: {
          summary: 'Create Workspace Task (Authenticated)',
          description: 'Create a new task with optional priority, due date, AM/PM alarm time, and duration.',
          operationId: 'createTask',
          security: [{bearerAuth: []}],
          requestBody: {
            required: true,
            description: 'Task fields to create.',
            content: {'application/json': {schema: {$ref: '#/components/schemas/CreateTaskRequest'}}},
          },
          responses: {
            '201': {
              description: 'Created task record.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/TaskMutationResponse'}}},
            },
            '400': {
              description: 'Validation failed.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
      '/api/productivity/tasks/{id}': {
        patch: {
          summary: 'Update Workspace Task (Authenticated)',
          description: 'Update status, priority, alarm perform time, or duration on a user task.',
          operationId: 'updateTask',
          security: [{bearerAuth: []}],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              description: 'Unique ID of the task to update.',
              schema: {type: 'string', description: 'Task ID.'},
            },
          ],
          requestBody: {
            required: true,
            description: 'Partial task fields to update.',
            content: {'application/json': {schema: {$ref: '#/components/schemas/UpdateTaskRequest'}}},
          },
          responses: {
            '200': {
              description: 'Updated task record.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/TaskMutationResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
        delete: {
          summary: 'Delete Workspace Task (Authenticated)',
          description: 'Soft-delete a user task by ID.',
          operationId: 'deleteTask',
          security: [{bearerAuth: []}],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              description: 'Unique ID of the task to delete.',
              schema: {type: 'string', description: 'Task ID.'},
            },
          ],
          responses: {
            '200': {
              description: 'Deletion confirmation.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['ok'],
                    properties: {ok: {type: 'boolean', description: 'True when deleted.'}},
                  },
                },
              },
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
      '/api/productivity/ideas': {
        get: {
          summary: 'List Idea Vault Records (Authenticated)',
          description: 'List captured spontaneous ideas and AI-elaborated blueprints for the signed-in user.',
          operationId: 'listIdeas',
          security: [{bearerAuth: []}],
          responses: {
            '200': {
              description: 'Captured and elaborated Idea Vault items.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/IdeaListResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
        post: {
          summary: 'Capture New Idea in Idea Vault (Authenticated)',
          description: 'Save a spontaneous text or voice-dictated idea into Idea Vault.',
          operationId: 'createIdea',
          security: [{bearerAuth: []}],
          requestBody: {
            required: true,
            description: 'Idea capture payload.',
            content: {'application/json': {schema: {$ref: '#/components/schemas/CreateIdeaRequest'}}},
          },
          responses: {
            '201': {
              description: 'Created Idea Vault record.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['idea'],
                    properties: {idea: {$ref: '#/components/schemas/IdeaItem'}},
                  },
                },
              },
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
      '/api/productivity/calendar': {
        get: {
          summary: 'List Calendar Time Blocks (Authenticated)',
          description: 'List scheduled AM/PM time blocks and optional event locations.',
          operationId: 'listCalendarBlocks',
          security: [{bearerAuth: []}],
          responses: {
            '200': {
              description: 'Scheduled AM/PM calendar events and locations.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/CalendarBlockListResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
        post: {
          summary: 'Create Calendar Time Block (Authenticated)',
          description: 'Create a scheduled hourly calendar block with start/end time and optional location.',
          operationId: 'createCalendarBlock',
          security: [{bearerAuth: []}],
          requestBody: {
            required: true,
            description: 'Calendar block schedule details.',
            content: {'application/json': {schema: {$ref: '#/components/schemas/CreateCalendarBlockRequest'}}},
          },
          responses: {
            '201': {
              description: 'Created calendar block.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['block'],
                    properties: {block: {$ref: '#/components/schemas/CalendarBlockItem'}},
                  },
                },
              },
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
      '/api/productivity/templates/state': {
        get: {
          summary: 'Get User Default & Active Template State (Authenticated)',
          description:
            'Inspect the currently active template, previous template snapshot, and saved default template for one-click restore.',
          operationId: 'getTemplateState',
          security: [{bearerAuth: []}],
          responses: {
            '200': {
              description: 'Current active template, previous snapshot, and saved default template.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/TemplateStateResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
      '/api/ai/local-insights': {
        post: {
          summary: 'Run Offline Deterministic Rule-Based Insights (0 Credits, Authenticated)',
          description:
            'Analyze tasks, overdue items, and calendar overlaps locally without consuming monthly AI credits.',
          operationId: 'runLocalInsights',
          security: [{bearerAuth: []}],
          requestBody: {
            required: false,
            description: 'Optional date filter for deterministic insights.',
            content: {'application/json': {schema: {$ref: '#/components/schemas/LocalInsightsRequest'}}},
          },
          responses: {
            '200': {
              description: 'Top 3 priorities, scheduling conflicts, and actionable recommendations.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/LocalInsightsResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
      '/api/ai/generate': {
        post: {
          summary: 'Run Privacy-Guarded Gemini Planning or Idea Elaboration (Authenticated)',
          description:
            'Execute controlled Gemini planning or Idea Vault blueprint elaboration while excluding private journals.',
          operationId: 'generateAiPlan',
          security: [{bearerAuth: []}],
          requestBody: {
            required: true,
            description: 'AI planning or Idea Vault elaboration request.',
            content: {'application/json': {schema: {$ref: '#/components/schemas/AiGenerateRequest'}}},
          },
          responses: {
            '200': {
              description: 'Structured JSON blueprint, action steps, and validation questions.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/AiGenerateResponse'}}},
            },
            '401': {
              description: 'Authentication required.',
              content: {'application/json': {schema: {$ref: '#/components/schemas/ErrorResponse'}}},
            },
          },
        },
      },
    },
  };
}

export const INDEX_MARKDOWN = wrapMarkdownFrontmatter({
  title: 'NexaDay (Nexa) — Plan Your Day, Capture Your Ideas, Make Things Happen',
  description:
    'NexaDay (Nexa) by NexaFlow Technologies is an offline-first daily work planner, smart task manager with AM/PM alarms, 3-second Idea Vault, hourly time-blocking calendar, Focus Lock Pomodoro timer, and habit tracker.',
  canonical: 'https://nexaday.app/',
  body: `# NexaDay (Nexa) — Plan Your Day, Capture Your Ideas, Make Things Happen

> **NexaDay** (also referred to as **Nexa**) by **NexaFlow Technologies** is an all-in-one daily work planner, smart task manager with exact AM/PM perform times and local device alarms, 3-second Idea Vault with real-time voice harmonics and AI elaboration, hourly time-blocking calendar, Focus Lock Pomodoro timer, habit streak tracker, customizable workspace templates, and offline-first Progressive Web App (PWA) for Web, Android, and iOS.

## Core Capabilities

- **Daily Work Planner & Calendar**: Organize Top 3 daily priorities, manage custom task durations, schedule hourly time blocks with AM/PM precision and event locations, detect scheduling conflicts automatically, and export \`.ics\` calendars.
- **Smart Task Manager & Local Alarms**: Work in List, Kanban, or Calendar views with priorities, subtasks, recurring schedules, voice input, and local browser/PWA notifications and alarm chimes at each task's scheduled time.
- **3-Second Idea Vault**: Capture thoughts via text or voice dictation with live Web Audio harmonic visuals, score feasibility and impact, elaborate concepts into full blueprints with AI, and convert ideas into Projects, Tasks, Goals, or Calendar events in one click.
- **Focus Mode & Distraction Lock**: Run timestamp-persistent Pomodoro focus sessions with an optional full-screen Focus Lock overlay on phones and desktops until the timer completes.
- **Projects, Goals, Habits & Templates**: Track real project completion percentages, multi-timeframe goals, weekday habit streaks, and starter templates—with one-click saving and reverting back to your default template.
- **Offline-First & Encrypted Backups**: Powered by local IndexedDB caching, automatic cloud sync, live offline status indication, and AES-GCM encrypted JSON, CSV, and \`.ics\` exports.

## Transparent Plans & Trial

- **7-Day Free Trial**: USD 0 for 168 hours, no credit card or Mobile Money details required upfront.
- **NexaDay Plus**: USD 5/month (or USD 50/year — 2 months free).
- **NexaDay Pro**: USD 10/month (or USD 100/year — 2 months free).
- **Multi-Currency Checkout**: Live USD-to-GHS conversion via Paystack (MTN Mobile Money, Telecel Cash, ATMoney, Visa, Mastercard).

## Machine-Readable Discovery & MCP Endpoints

- ARD Catalog Manifest: \`/.well-known/ard.json\`
- AI Catalog Manifest: \`/.well-known/ai-catalog.json\`
- MCP Server Endpoint: \`/mcp\` (Server Card: \`/mcp/server-card\`)
- Agent Skills Index: \`/.well-known/agent-skills/index.json\`
- API Catalog (RFC 9727): \`/.well-known/api-catalog\`
- OpenAPI Service Description: \`/openapi.json\`
- XML Sitemap: \`/sitemap.xml\`
- LLM Guides: \`/llms.txt\` and \`/llms-full.txt\`
`,
});

export const PAGE_MARKDOWN_CONTENT: Record<string, string> = {
  '/index.md': INDEX_MARKDOWN,
  '/llms.md': wrapMarkdownFrontmatter({
    title: 'NexaDay (Nexa) — LLM & Agent Cold-Discovery Guide',
    description:
      'Cold-discovery Markdown overview of NexaDay (Nexa) capabilities, USD/GHS plans, MCP server endpoints, Agent Skills index, and OpenAPI schema.',
    canonical: 'https://nexaday.app/llms.md',
    body: INDEX_MARKDOWN.replace(/^---[\s\S]*?---\n\n/, ''),
  }),
  '/features.md': wrapMarkdownFrontmatter({
    title: 'NexaDay Features — Daily Work Planner, Smart Task Alarms, Calendar, Focus Lock & Idea Vault',
    description:
      'Explore every productivity capability inside NexaDay: Top 3 priorities, AM/PM task alarms, 3-second Idea Vault with voice harmonics, time-blocking calendar, Focus Lock, templates, and AES-GCM encrypted backups.',
    canonical: 'https://nexaday.app/features',
    body: `# NexaDay Features — Daily Work Planner, Smart Task Alarms, Calendar, Focus Lock & Idea Vault

## Everything Connected in One Fast Workspace
- **Top 3 Daily Priorities & Win Target**: Start every morning knowing exactly what matters most.
- **Smart Task Manager**: List, Kanban, and Calendar views; Critical/High/Medium/Low priorities; exact 12-hour AM/PM perform times; customizable duration estimates; subtasks; recurring rules; and local browser/PWA alarm chimes and notifications.
- **3-Second Idea Vault & Live Voice Harmonics**: Dictate or type sparks instantly with real-time Web Audio harmonic spectrum visualization, rate impact and feasibility across 13 categories, run **Elaborate with AI** for structured action blueprints, and convert ideas directly into Tasks, Projects, Goals, or Calendar events.
- **Hourly Time-Blocking Calendar**: Schedule blocks with AM/PM precision, optional locations, automatic conflict detection, quick deletion, and \`.ics\` export.
- **Focus Mode & Distraction Lock**: Persistent Pomodoro timer with optional full-screen Focus Lock overlay on mobile and desktop until the timer completes.
- **Templates & Default Restore**: Choose starter templates, designate a preferred Default Template, and revert back to your default setup anytime without losing manual tasks.
- **Offline PWA + Encrypted Backups**: IndexedDB offline caching, subtle offline sync status indicator, and client-side AES-GCM JSON, CSV, and \`.ics\` exports.
`,
  }),
  '/pricing.md': wrapMarkdownFrontmatter({
    title: 'NexaDay Pricing — 7-Day Free Trial, Plus ($5/mo) & Pro ($10/mo)',
    description:
      'Compare NexaDay 7-day no-card free trial, Plus ($5/mo), and Pro ($10/mo) plans with live USD-to-GHS Paystack Mobile Money and card conversion.',
    canonical: 'https://nexaday.app/pricing',
    body: `# NexaDay Pricing — 7-Day Free Trial, Plus ($5/mo) & Pro ($10/mo)

## Plans
1. **7-Day Free Trial** — **USD 0** for 168 hours
   - Zero credit card or Mobile Money details required upfront.
   - Never auto-charged when the trial ends.
   - Includes 10 AI credits and full offline PWA workspace access.
2. **NexaDay Plus** — **USD 5 / month** (or **USD 50 / year**, 2 months free)
   - Up to 25 active projects, 20 goals, 30 habits, 100 monthly AI credits, and 50 MB cloud storage.
   - Encrypted backups and priority sync.
3. **NexaDay Pro** — **USD 10 / month** (or **USD 100 / year**, 2 months free)
   - Up to 100 active projects, 100 goals, 100 habits, 300 monthly AI credits, 100 MB cloud storage, and priority templates.

## Live USD to GHS Conversion (Paystack)
- USD is NexaDay's single base currency.
- For Ghana checkouts via Paystack (MTN Mobile Money, Telecel Cash, ATMoney, Visa, Mastercard), the backend locks the exact live GHS total for 15 minutes before payment.
- Promotional coupons can be applied right on the checkout screen.
`,
  }),
  '/blog.md': wrapMarkdownFrontmatter({
    title: 'NexaDay Blog — Daily Work Frameworks & Productivity Guides',
    description:
      'Practical frameworks for organizing daily work, capturing ideas in 3 seconds, protecting deep work with Focus Lock, and building weekday habit streaks.',
    canonical: 'https://nexaday.app/blog',
    body: `# NexaDay Blog — Daily Work Frameworks & Productivity Guides

## Featured Guides
- **How to Organize Your Daily Work in One Workspace**: Combine Top 3 priorities, hourly time blocking, and local task alarms so nothing slips through the cracks.
- **The 3-Second Idea Vault Method**: Capture spontaneous ideas immediately by text or voice, elaborate with AI, and convert directly into scheduled execution.
- **Deep Work Without Phone Distractions**: Using Focus Mode Pomodoro sessions and full-screen Focus Lock to protect attention on Android, iPhone, and desktop.
- **Building Weekday Habit Streaks That Stick**: Pairing daily habits with project milestones and weekly reviews.
`,
  }),
  '/about.md': wrapMarkdownFrontmatter({
    title: 'About NexaDay (Nexa) & NexaFlow Technologies',
    description:
      'Learn about NexaFlow Technologies in Accra, Ghana and why we built NexaDay (Nexa) as a fast, offline-first all-in-one productivity workspace.',
    canonical: 'https://nexaday.app/about',
    body: `# About NexaDay (Nexa) & NexaFlow Technologies

## Our Mission
NexaFlow Technologies built **NexaDay (Nexa)** in Accra, Ghana to replace fragmented to-do lists, slow calendars, scattered notes, and forgotten voice memos with one cohesive, offline-first daily work platform for users across Africa and worldwide.

## Design Principles
- **Speed First**: Capture an idea in 3 seconds and start working even without internet access.
- **Calm, Distraction-Free Execution**: Clean light/dark interface, global sync feedback, and mobile Focus Lock when deep concentration is needed.
- **Privacy & Ownership**: Private journals stay out of unpaid external AI tiers, and users can export AES-GCM encrypted JSON, CSV, and \`.ics\` backups anytime.

## Company Details
- Legal Brand: **NexaFlow Technologies**
- Location: **Independence Avenue, Ridge, Accra, Greater Accra, Ghana**
- Support Email: **support@nexaday.app** · Sales: **hello@nexaday.app** · Tel: **+233 30 290 4410**
`,
  }),
  '/contact.md': wrapMarkdownFrontmatter({
    title: 'Contact NexaDay & NexaFlow Technologies',
    description:
      'Reach NexaFlow Technologies support and sales in Accra, Ghana via support@nexaday.app, hello@nexaday.app, or +233 30 290 4410.',
    canonical: 'https://nexaday.app/contact',
    body: `# Contact NexaDay & NexaFlow Technologies

## Direct Support & Office Contact
- **Customer Support Email**: support@nexaday.app
- **Sales & Partnerships Email**: hello@nexaday.app
- **Telephone**: +233 30 290 4410 (Monday–Friday, 08:00–17:00 GMT)
- **Office Address**: Independence Avenue, Ridge, Accra, Greater Accra, Ghana

## Inquiries
Reach **NexaFlow Technologies** for personal subscription, coupon, and Paystack USD/GHS billing questions, university or startup team rollouts, and product feedback. Visit \`/contact\` or \`/support\` for self-serve help guides.
`,
  }),
  '/support.md': wrapMarkdownFrontmatter({
    title: 'NexaDay Help & Support Center',
    description:
      'Guides for installing the NexaDay PWA on Android, iOS, and desktop, configuring AM/PM task alarms, working offline, restoring default templates, and exporting AES-GCM backups.',
    canonical: 'https://nexaday.app/support',
    body: `# NexaDay Help & Support Center

## Common Topics
- **Installing NexaDay as an App (PWA)**: Install directly from Chrome/Edge on Android or Desktop, or via Safari Share → *Add to Home Screen* on iOS.
- **Task Alarms & Local Notifications**: Set an exact AM/PM time on any task and enable browser notifications to receive chime and system alerts on time.
- **Working Offline**: NexaDay caches your workspace locally in IndexedDB and displays a live offline sync indicator whenever connectivity drops, automatically syncing changes when you reconnect.
- **Templates & Default Restore**: Save any workflow template as your default and revert back to it anytime without losing manual tasks.
- **Encrypted Backups**: Export and restore passphrase-protected AES-GCM JSON files from Workspace Settings.
`,
  }),
  '/auth.md': wrapMarkdownFrontmatter({
    title: 'Sign In or Start Your 7-Day Free Trial | NexaDay',
    description:
      'Register in seconds with email or Google OAuth to unlock your 168-hour NexaDay free trial with zero card or Mobile Money details required upfront.',
    canonical: 'https://nexaday.app/auth',
    body: `# Sign In or Start Your 7-Day Free Trial | NexaDay

- Register with email or Google OAuth in seconds.
- Every new account automatically activates a **168-hour (7-day) free trial** with **no credit card or Mobile Money details required**.
- Passwords require a minimum of 8 characters.
`,
  }),
  '/privacy.md': wrapMarkdownFrontmatter({
    title: 'Privacy Policy | NexaDay by NexaFlow Technologies',
    description:
      'Official Privacy Policy for NexaDay covering data minimization, AI Privacy Guard for private journals, IndexedDB offline storage, and Paystack tokenization.',
    canonical: 'https://nexaday.app/privacy',
    body: `# Privacy Policy | NexaDay by NexaFlow Technologies

- **Data Collection & Limitation**: NexaFlow Technologies stores only your account identifiers and the personal productivity records (tasks, ideas, calendar events, habits, goals, notes, and journals) you create in NexaDay. We never sell customer records or show behavioral ads.
- **AI Privacy Guard**: Private daily journals, notes, and sensitive credentials are blocked from transmission to free-tier external AI endpoints.
- **Offline Storage & Paystack Tokenization**: Work offline via local IndexedDB storage and export AES-GCM encrypted JSON, CSV, or \`.ics\` backups anytime. NexaDay never stores raw payment cards or Mobile Money PINs. Email support@nexaday.app for privacy inquiries.
`,
  }),
  '/terms.md': wrapMarkdownFrontmatter({
    title: 'Terms of Service | NexaDay by NexaFlow Technologies',
    description:
      'Terms of Service governing NexaDay 7-day free trials, Plus and Pro subscriptions, customer data ownership, and acceptable use.',
    canonical: 'https://nexaday.app/terms',
    body: `# Terms of Service | NexaDay by NexaFlow Technologies

- **Trial & Subscriptions**: New accounts receive a 7-day (168-hour) free trial with no upfront payment method and no automatic billing at expiration.
- **Acceptable Use**: Users retain ownership of all workspace content created inside NexaDay and agree not to abuse API rate limits or payment webhooks.
`,
  }),
  '/cancellation-policy.md': wrapMarkdownFrontmatter({
    title: 'Cancellation & Refund Policy | NexaDay by NexaFlow Technologies',
    description:
      'Transparent cancellation and refund policy with zero trial auto-charges, flexible subscription cancellation, and continued data export access.',
    canonical: 'https://nexaday.app/cancellation-policy',
    body: `# Cancellation & Refund Policy | NexaDay by NexaFlow Technologies

- **No Trial Traps**: Trials never auto-charge when 168 hours end.
- **Flexible Cancellation**: Paid Plus and Pro subscriptions remain accessible through the end of their active billing period and can be canceled without hidden fees.
- **Data Retention**: Even if a subscription lapses, workspace exports remain accessible so your work is never held hostage.
`,
  }),
};

export function getPageMarkdown(path: string, origin = 'https://nexaday.app'): string | null {
  const md = PAGE_MARKDOWN_CONTENT[path.toLowerCase()];
  return md ? applyOriginToMarkdown(md, origin) : null;
}

export function prefersMarkdown(acceptHeader?: string | null): boolean {
  if (!acceptHeader) return false;
  let mdQ = 0;
  let htmlQ = 0;
  let hasHtml = false;

  for (const part of acceptHeader.split(',')) {
    const segments = part.trim().split(';');
    const mime = (segments[0] || '').trim().toLowerCase();
    let q = 1;
    for (const param of segments.slice(1)) {
      const trimmed = param.trim().toLowerCase();
      if (trimmed.startsWith('q=')) {
        const parsed = Number.parseFloat(trimmed.slice(2));
        if (!Number.isNaN(parsed)) q = Math.max(0, Math.min(1, parsed));
      }
    }
    if (mime === 'text/markdown' || mime === 'text/x-markdown') {
      if (q > mdQ) mdQ = q;
    } else if (mime === 'text/html' || mime === 'application/xhtml+xml') {
      hasHtml = true;
      if (q > htmlQ) htmlQ = q;
    }
  }

  return mdQ > 0 && (!hasHtml || mdQ >= htmlQ);
}

const SHARED_NAV_HTML = `<header><nav aria-label="Primary Navigation"><a href="/">NexaDay</a> | <a href="/features">Features</a> | <a href="/pricing">Pricing</a> | <a href="/blog">Blog</a> | <a href="/about">About</a> | <a href="/support">Support</a> | <a href="/contact">Contact</a> | <a href="/privacy">Privacy</a> | <a href="/auth">Sign In</a></nav></header>`;
const SHARED_FOOTER_HTML = `<footer><p>NexaFlow Technologies — Independence Avenue, Ridge, Accra, Greater Accra, Ghana · support@nexaday.app · +233 30 290 4410 · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/cancellation-policy">Cancellation Policy</a></p></footer>`;

interface PublicPageSnapshot {
  title: string;
  description: string;
  ogType: 'website' | 'article';
  markdownAlternate: string;
  bodyHtml: string;
}

export const PUBLIC_PAGE_HTML: Record<string, PublicPageSnapshot> = {
  '/': {
    title:
      'NexaDay (Nexa) – All-in-One Daily Work Planner, Smart Task Manager with Alarms, Time-Blocking Calendar, Focus Lock & Idea Vault',
    description:
      'Plan your day, organize all your daily work, schedule tasks with exact AM/PM times and local alarm notifications, capture spontaneous voice or text ideas in 3 seconds inside Idea Vault, elaborate plans with AI, block hourly calendar time with event locations, build weekday habit streaks, and protect deep work with full-screen Focus Lock—all inside one ultra-fast, offline-ready Progressive Web App for Web, Android, and iPhone. Start your 7-day free trial with no card required.',
    ogType: 'website',
    markdownAlternate: '/index.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Plan your day. Capture your ideas. Make things happen.</h1>
      <p>NexaDay (also known as Nexa) by NexaFlow Technologies is an all-in-one, offline-first daily work planner, smart task manager with exact AM/PM local alarms, hourly time-blocking calendar, habit streak tracker, Pomodoro Focus Lock, and 3-second Idea Vault for Web, Android, and iPhone.</p>
      <section>
        <h2>From a 3-second spontaneous spark to finished daily work</h2>
        <p>Capture ideas by text or voice with live Web Audio harmonic visuals, evaluate feasibility and impact across 13 categories, elaborate structured blueprints with Gemini AI, and convert any idea directly into tracked projects, prioritized tasks, measurable goals, or scheduled calendar blocks.</p>
        <h3>Core Productivity Modules</h3>
        <ul>
          <li>Smart Task Manager with List, Kanban, and Calendar views, Top 3 daily priorities, custom durations, subtasks, and device alarm notifications.</li>
          <li>Hourly Time-Blocking Calendar with 12-hour AM/PM scheduling, optional event locations, conflict detection, and iCalendar (.ics) export.</li>
          <li>Pomodoro Focus Mode with full-screen mobile and desktop Focus Lock until deep work sessions complete.</li>
          <li>Weekday Habit Streaks, customizable starter templates with one-click default template restore, rich-text Notes, Private Daily Journal, and Web Crypto AES-GCM encrypted backups.</li>
        </ul>
      </section>
      <section>
        <h2>Transparent USD Base Pricing &amp; 7-Day Free Trial</h2>
        <p>Start with a full 7-day (168-hour) free trial with zero credit card or Mobile Money details required upfront. Upgrade anytime to NexaDay Plus ($5/month or $50/year) or NexaDay Pro ($10/month or $100/year) with live USD-to-GHS checkout via Paystack for MTN Mobile Money, Telecel Cash, ATMoney, Visa, and Mastercard.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/features': {
    title:
      'Features – All-in-One Daily Work Planner, Smart Task Alarms, Time-Blocking Calendar, Focus Lock & Idea Vault | NexaDay (Nexa)',
    description:
      'Explore every capability inside NexaDay (Nexa) by NexaFlow Technologies: daily work prioritization with Top 3 focus pins, exact AM/PM task scheduling with local alarm chimes and notifications, live voice capture with audio harmonics, 3-second Idea Vault with AI blueprint elaboration, time-blocking calendar, Focus Lock, and offline PWA sync.',
    ogType: 'website',
    markdownAlternate: '/features.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>The Complete Idea-to-Execution Productivity Platform</h1>
      <p>Every module inside NexaDay is connected so spontaneous ideas seamlessly evolve into milestones, scheduled tasks, focus sessions, and measurable outcomes across Web, Android, and iOS.</p>
      <section>
        <h2>NexaDay Idea Vault &amp; Voice Capture</h2>
        <p>Three-second instant idea capture with auto-saved drafts, voice-to-text with real-time Web Audio harmonic waveforms, 13 categories, custom pipeline stages, feasibility and impact scoring, Gemini AI elaboration blueprints, and direct conversion to projects, tasks, goals, or calendar blocks.</p>
      </section>
      <section>
        <h2>Smart Daily Planner, Task Alarms &amp; Focus Lock</h2>
        <p>Work in List, Kanban, or Calendar views with exact AM/PM perform times, local browser and PWA alarm notifications, custom duration estimates, Top 3 daily priorities, hourly time blocking with locations, and a timestamp-persistent Pomodoro Focus Lock that prevents distractions on mobile phones and desktops.</p>
      </section>
      <section>
        <h2>Projects, Habits, Templates &amp; Encrypted Backups</h2>
        <p>Track project completion percentages from linked tasks, maintain weekday habit streaks, apply curated workspace templates with one-click default restore, and download JSON, CSV, iCalendar (.ics), or Web Crypto AES-GCM password-encrypted backups anytime.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/pricing': {
    title:
      'Pricing – 7-Day Free Trial (No Card Required), Plus ($5/mo) & Pro ($10/mo) with Live USD to GHS Paystack Checkout | NexaDay (Nexa)',
    description:
      'Compare NexaDay (Nexa) plans starting with an automatic 7-day (168-hour) free trial with zero credit card or Mobile Money details required upfront. Upgrade to NexaDay Plus ($5/mo or $50/yr) or Pro ($10/mo or $100/yr) with live USD-to-GHS Paystack conversion.',
    ogType: 'website',
    markdownAlternate: '/pricing.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Simple USD Pricing with Live GHS Mobile Money &amp; Card Checkout</h1>
      <p>Start every NexaDay account with a complete 7-day (168-hour) free trial—no credit card or Mobile Money details required upfront, and never auto-charged when the trial concludes.</p>
      <section>
        <h2>7-Day Free Trial — $0 for 168 Hours</h2>
        <p>Includes unlimited text tasks and spontaneous ideas, notes and private daily journal, 5 active projects, 5 active goals, 10 active habits, smart daily planner, hourly calendar, Pomodoro focus timer, offline IndexedDB workspace, and 10 AI credits.</p>
      </section>
      <section>
        <h2>NexaDay Plus — $5 / month ($50 / year, 2 months free)</h2>
        <p>Designed for busy professionals, founders, and students: 25 active projects, 20 goals, 30 habits, 100 monthly AI credits, 50 MB cloud storage, encrypted backups, and priority synchronization.</p>
      </section>
      <section>
        <h2>NexaDay Pro — $10 / month ($100 / year, 2 months free)</h2>
        <p>Built for power users and teams: 100 active projects, 100 goals, 100 habits, 300 monthly AI credits, 100 MB cloud storage, promotional coupon eligibility, and priority workspace templates. Paystack lock converts USD totals cleanly to Ghana Cedis (GHS) for MTN Mobile Money, Telecel Cash, ATMoney, and Visa/Mastercard.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/blog': {
    title: 'Productivity Guides, Time-Blocking Systems & Daily Work Frameworks | NexaDay (Nexa) Blog',
    description:
      'Practical, in-depth productivity guides on hourly time blocking, organizing daily work with Top 3 priorities, setting task alarms, turning voice and text ideas into shipped projects, and using Focus Lock with NexaDay.',
    ogType: 'article',
    markdownAlternate: '/blog.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>NexaDay Product Guides &amp; Updates</h1>
      <p>Workflow guides, productivity architecture notes, and platform releases from NexaFlow Technologies to help you organize daily work and finish meaningful projects.</p>
      <article>
        <h2>How to Organize Your Daily Work in One Offline-First Workspace</h2>
        <p>Pair Top 3 daily priorities with exact AM/PM task perform times and hourly calendar blocks so your morning intentions translate directly into uninterrupted deep work sessions without juggling separate apps.</p>
      </article>
      <article>
        <h2>The 3-Second Idea Vault Method: From Voice Spark to Project Blueprint</h2>
        <p>Capture fleeting ideas in under 3 seconds using text or voice dictation with live audio harmonics, score feasibility and impact, elaborate action steps with AI, and convert winning concepts straight into active projects or scheduled tasks.</p>
      </article>
      <article>
        <h2>Eliminating Phone Distractions with Focus Lock &amp; Weekday Habit Streaks</h2>
        <p>Activate full-screen Pomodoro Focus Lock across Android, iPhone, and desktop to shield deep work hours while building sustainable weekday habits that preserve momentum.</p>
      </article>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/about': {
    title: 'About NexaDay (Nexa) & NexaFlow Technologies – Building Fast, Offline-First Daily Work Software',
    description:
      'Learn why NexaFlow Technologies in Accra, Ghana created NexaDay (Nexa): to replace scattered to-do lists, slow calendars, and forgotten ideas with one offline-first Progressive Web App across Web, Android, and iOS.',
    ogType: 'website',
    markdownAlternate: '/about.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>About NexaDay &amp; NexaFlow Technologies</h1>
      <p>NexaDay (also known as Nexa) is engineered by NexaFlow Technologies in Accra, Ghana, for founders, engineers, students, creators, and remote professionals across Africa and worldwide who need one fast, reliable platform to organize daily work and turn ideas into measurable results.</p>
      <section>
        <h2>Why We Built an All-in-One Offline-First Workspace</h2>
        <p>Great ideas rarely fail from lack of creativity—they fade because capture tools, calendars, task reminders, habit trackers, and focus timers live in separate apps that slow you down or stop working when internet connectivity drops. NexaDay brings a 3-second Idea Vault with real-time voice harmonics, smart AM/PM task alarms, hourly time blocking, distraction-locked Pomodoro focus sessions, and encrypted backups together inside one installable Progressive Web App backed by local IndexedDB storage.</p>
      </section>
      <section>
        <h2>Company &amp; Verification Details</h2>
        <p>NexaFlow Technologies operates from Independence Avenue, Ridge, Accra, Greater Accra, Ghana, with transparent USD base pricing ($5/month Plus, $10/month Pro) and live Ghana Cedi (GHS) checkout via Paystack—never storing raw payment card or Mobile Money PINs. Reach our team anytime at support@nexaday.app or +233 30 290 4410.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/contact': {
    title: 'Contact NexaDay & NexaFlow Technologies – Sales, Institutional Rollouts & Product Support',
    description:
      'Reach the NexaFlow Technologies team in Accra, Ghana for questions about NexaDay plans, coupons, Paystack USD/GHS billing, or university and organizational rollouts.',
    ogType: 'website',
    markdownAlternate: '/contact.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Contact NexaFlow Technologies</h1>
      <p>Have questions about NexaDay subscriptions, promotional coupons, Paystack USD-to-GHS Mobile Money billing, PWA installation on Android and iPhone, or institutional team rollouts? Reach our team directly using the verified contact channels below.</p>
      <section>
        <h2>Direct Support &amp; Office Contact</h2>
        <ul>
          <li>Customer Support Email: support@nexaday.app</li>
          <li>Sales &amp; Partnerships Email: hello@nexaday.app</li>
          <li>Telephone: +233 30 290 4410 (Monday–Friday, 08:00–17:00 GMT)</li>
          <li>Office Address: Independence Avenue, Ridge, Accra, Greater Accra, Ghana</li>
        </ul>
      </section>
      <section>
        <h2>Sales, Coupons &amp; University Rollouts</h2>
        <p>Organizations, universities, and startup accelerators across Ghana, West Africa, and worldwide can partner with NexaFlow Technologies for cohort workspace licenses, customized productivity templates, and onboarding workshops.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/support': {
    title: 'Help & Support Center – PWA Install Guides, Offline Sync, Task Alarms & Backups | NexaDay',
    description:
      'Step-by-step help guides for installing NexaDay on Android Chrome and iPhone iOS Safari, enabling local task alarms, working offline with IndexedDB sync, using Focus Lock, reverting templates to default, and exporting AES-GCM backups.',
    ogType: 'website',
    markdownAlternate: '/support.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>NexaDay Help &amp; Support Center</h1>
      <p>Everything you need to install NexaDay across devices, configure AM/PM local task alarms, work reliably offline, manage workspace templates, and keep your encrypted productivity backups portable.</p>
      <section>
        <h2>Installing NexaDay on Android, iPhone &amp; Desktop</h2>
        <p>On Android Chrome or Desktop Edge/Chrome, click Install NexaDay App or accept the browser install prompt. On iPhone or iPad Safari, tap Share followed by Add to Home Screen to launch NexaDay in full-screen standalone app mode.</p>
      </section>
      <section>
        <h2>Offline Mode, Task Alarms &amp; Default Template Restore</h2>
        <p>Your tasks, ideas, notes, projects, goals, habits, and calendar blocks save automatically to local IndexedDB so you stay productive offline with a subtle sync status indicator. You can set any workflow template as your preferred Default Template and revert back to it anytime without losing manual tasks, or export passphrase-protected AES-GCM encrypted backups anytime.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/auth': {
    title: 'Start Your 7-Day Free Trial or Sign In – No Credit Card Required | NexaDay (Nexa)',
    description:
      'Create your free NexaDay (Nexa) account in seconds using email or Google sign-in with zero credit card or Mobile Money details required. Unlock 168 hours of full workspace access.',
    ogType: 'website',
    markdownAlternate: '/auth.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Sign In or Start Your 7-Day Free Trial</h1>
      <p>Create your NexaDay account in seconds using your email address and password (8 characters minimum) or one-click Google Sign-In. Zero credit card or Mobile Money details are asked upfront.</p>
      <section>
        <h2>What Unlocks Immediately Inside Your 168-Hour Free Trial</h2>
        <p>Your workspace immediately activates full access to the Smart Task Manager with AM/PM local alarms, the 3-second Idea Vault with voice harmonics, Hourly Time-Blocking Calendar, Pomodoro Focus Lock, Weekday Habit Streaks, Encrypted Exports, Offline PWA Sync, and 10 AI Credits.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/privacy': {
    title: 'Privacy Policy | NexaDay (Nexa) by NexaFlow Technologies',
    description:
      'Read the official Privacy Policy for NexaDay (Nexa) by NexaFlow Technologies—covering data minimization, encrypted AES-GCM backups, AI Privacy Guard for private journals, and account deletion rights.',
    ogType: 'website',
    markdownAlternate: '/privacy.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Privacy Policy</h1>
      <section>
        <h2>Data Collection &amp; Purpose Limitation</h2>
        <p>NexaFlow Technologies collects only the account identifiers (such as your name and email address) and personal productivity records—tasks, ideas, calendar events, habits, goals, notes, and reflections—that you intentionally store in NexaDay. We never sell customer records, rent user profiles to data brokers, or display third-party behavioral advertisements inside your workspace.</p>
      </section>
      <section>
        <h2>AI Privacy Guard &amp; Offline Local Storage</h2>
        <p>Private notes, morning and evening journals, sensitive personal contact numbers, and confidential ideas are protected by our server-side privacy filter and excluded from unpaid external AI model transmissions. Your workspace uses local IndexedDB storage for offline resilience, supports passphrase-protected Web Crypto AES-GCM encrypted JSON backups, and uses Paystack tokenization so NexaDay never stores raw card numbers or Mobile Money PINs.</p>
      </section>
      <section>
        <h2>Export, Deletion &amp; Privacy Inquiries</h2>
        <p>You retain full ownership of your workspace records and may export complete JSON, CSV, or iCalendar (.ics) copies or permanently delete your account at any time—even after a trial expires. For privacy questions, email support@nexaday.app or write to NexaFlow Technologies, Independence Avenue, Ridge, Accra, Ghana.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/terms': {
    title: 'Terms of Service | NexaDay (Nexa) by NexaFlow Technologies',
    description:
      'Read the Terms of Service for NexaDay (Nexa) by NexaFlow Technologies covering the 7-day free trial, user data ownership, fair use, and billing.',
    ogType: 'website',
    markdownAlternate: '/terms.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Terms of Service</h1>
      <section>
        <h2>Free Trial &amp; Account Access</h2>
        <p>New accounts receive one 7-day (168-hour) free trial with no upfront payment or card details required. After the trial expires, productivity write access locks cleanly until a Plus or Pro subscription is activated, while exports remain accessible.</p>
      </section>
      <section>
        <h2>Data Preservation &amp; Fair Use</h2>
        <p>Customer records are preserved upon trial or subscription expiration rather than deleted solely for non-renewal. Users retain ownership of all workspace content created inside NexaDay and agree not to abuse API rate limits, payment webhooks, or automated security controls.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
  '/cancellation-policy': {
    title: 'Cancellation & Refund Policy | NexaDay (Nexa) by NexaFlow Technologies',
    description:
      'Read the transparent Cancellation & Refund Policy for NexaDay (Nexa) covering zero trial traps, flexible subscription cancellation, and data retention.',
    ogType: 'website',
    markdownAlternate: '/cancellation-policy.md',
    bodyHtml: `${SHARED_NAV_HTML}<main>
      <h1>Subscription, Cancellation &amp; Refund Policy</h1>
      <section>
        <h2>Transparent Billing &amp; Manual Renewal</h2>
        <p>All subscriptions use USD base pricing ($5/month or $50/year Plus; $10/month or $100/year Pro) converted to Ghana Cedis (GHS) at checkout via the latest approved exchange rate locked for 15 minutes. Renewals are explicit—no silent automatic charges are triggered when your 7-day free trial ends.</p>
      </section>
      <section>
        <h2>Cancellation &amp; Refunds</h2>
        <p>Cancelling an active paid subscription preserves full access until the end of your current paid billing period. Paid transaction refunds can be requested through Support inside the app or by emailing support@nexaday.app.</p>
      </section>
    </main>${SHARED_FOOTER_HTML}`,
  },
};

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildRouteJsonLd(pathname: string, baseUrl: string, meta: PublicPageSnapshot): string {
  const organization = {
    '@type': 'Organization',
    '@id': `${baseUrl}/#organization`,
    name: 'NexaFlow Technologies',
    url: baseUrl,
    description:
      'NexaFlow Technologies is a productivity software engineering company in Accra, Ghana building NexaDay (Nexa) — an offline-first daily work planner, smart task manager with exact AM/PM local alarms, hourly time-blocking calendar, habit tracker, Pomodoro Focus Lock, and 3-second Idea Vault.',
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
  };

  if (pathname !== '/' && pathname !== '/pricing') {
    return JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        organization,
        {
          '@type': 'WebPage',
          '@id': `${baseUrl}${pathname}`,
          url: `${baseUrl}${pathname}`,
          name: meta.title,
          description: meta.description,
          isPartOf: {'@id': `${baseUrl}/#website`},
          publisher: {'@id': `${baseUrl}/#organization`},
        },
      ],
    });
  }

  return '';
}

export function injectHtmlForRoute(baseHtml: string, pathname: string, origin: string): string {
  const cleanOrigin = (origin || 'https://nexaday.app').replace(/\/+$/, '');
  const normalizedPath = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const meta = PUBLIC_PAGE_HTML[normalizedPath];
  if (!meta) return baseHtml;

  const canonicalUrl = `${cleanOrigin}${normalizedPath === '/' ? '/' : normalizedPath}`;
  const escapedTitle = escapeHtmlAttr(meta.title);
  const escapedDesc = escapeHtmlAttr(meta.description);

  let html = baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapedTitle}</title>`);
  html = html.replace(
    /<meta\s+name="description"[\s\S]*?\/>/i,
    `<meta name="description" content="${escapedDesc}" />`
  );
  html = html.replace(
    /<link\s+rel="canonical"[^>]*\/?>/i,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`
  );
  html = html.replace(
    /<link\s+rel="alternate"\s+type="text\/markdown"[^>]*\/?>/i,
    `<link rel="alternate" type="text/markdown" title="${escapedTitle}" href="${escapeHtmlAttr(meta.markdownAlternate)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:type"[^>]*\/?>/i,
    `<meta property="og:type" content="${meta.ogType}" />`
  );
  html = html.replace(
    /<meta\s+property="og:url"[^>]*\/?>/i,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/i,
    `<meta property="og:title" content="${escapedTitle}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/i,
    `<meta property="og:description" content="${escapedDesc}" />`
  );
  html = html.replace(
    /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:image" content="${escapeHtmlAttr(`${cleanOrigin}/og-image.png`)}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:title"[\s\S]*?\/>/i,
    `<meta name="twitter:title" content="${escapedTitle}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:description"[\s\S]*?\/>/i,
    `<meta name="twitter:description" content="${escapedDesc}" />`
  );
  html = html.replace(
    /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="twitter:image" content="${escapeHtmlAttr(`${cleanOrigin}/og-image.png`)}" />`
  );

  const innerJsonLd = buildRouteJsonLd(normalizedPath, cleanOrigin, meta);
  if (innerJsonLd) {
    html = html.replace(
      /<!--SSR_JSONLD_START-->[\s\S]*?<!--SSR_JSONLD_END-->/,
      `<!--SSR_JSONLD_START-->\n    <script type="application/ld+json">${innerJsonLd}</script>\n    <!--SSR_JSONLD_END-->`
    );
  } else {
    html = html.replace(/https:\/\/nexaday\.app/g, cleanOrigin);
  }

  html = html.replace(
    /<!--SSR_ROOT_START-->[\s\S]*?<!--SSR_ROOT_END-->/,
    `<!--SSR_ROOT_START-->${meta.bodyHtml}<!--SSR_ROOT_END-->`
  );

  return html;
}

const VALID_APP_EXACT_ROUTES = new Set([
  '/onboarding',
  '/upgrade',
  '/billing',
  '/management',
  '/diagnostics',
  '/app',
]);

export function isValidSpaRoute(pathname: string): boolean {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (PUBLIC_PAGE_HTML[normalized]) return true;
  if (VALID_APP_EXACT_ROUTES.has(normalized)) return true;
  if (normalized.startsWith('/app/')) return true;
  return false;
}

export function buildNotFoundMarkdown(pathname: string, origin = 'https://nexaday.app'): string {
  const baseUrl = (origin || 'https://nexaday.app').replace(/\/+$/, '');
  const safePath = pathname || '/';
  return wrapMarkdownFrontmatter({
    title: '404 Not Found | NexaDay',
    description: `The requested path ${safePath} does not exist on NexaDay. Browse documentation, sitemap, and discovery endpoints.`,
    canonical: `${baseUrl}${safePath.startsWith('/') ? safePath : `/${safePath}`}`,
    body: `# 404 Not Found

The requested path \`${safePath}\` does not exist on NexaDay (${baseUrl}). Verify the URL or consult our documentation and discovery manifests below.

## Documentation & Agent Discovery

- **LLM Overview**: [${baseUrl}/llms.txt](${baseUrl}/llms.txt)
- **Complete LLM Reference**: [${baseUrl}/llms-full.txt](${baseUrl}/llms-full.txt)
- **Markdown Overview**: [${baseUrl}/index.md](${baseUrl}/index.md) or [${baseUrl}/llms.md](${baseUrl}/llms.md)
- **XML Sitemap**: [${baseUrl}/sitemap.xml](${baseUrl}/sitemap.xml)
- **AI Catalog & ARD Manifest**: [${baseUrl}/.well-known/ai-catalog.json](${baseUrl}/.well-known/ai-catalog.json) · [${baseUrl}/.well-known/ard.json](${baseUrl}/.well-known/ard.json)
- **Agent Skills Index**: [${baseUrl}/.well-known/agent-skills/index.json](${baseUrl}/.well-known/agent-skills/index.json)
- **Public Pages**: [Home](${baseUrl}/) · [Features](${baseUrl}/features) · [Pricing](${baseUrl}/pricing) · [About](${baseUrl}/about) · [Support](${baseUrl}/support) · [Contact](${baseUrl}/contact)
`,
  });
}

export function buildNotFoundHtml(
  baseHtml: string,
  pathname: string,
  origin = 'https://nexaday.app'
): string {
  const cleanOrigin = (origin || 'https://nexaday.app').replace(/\/+$/, '');
  const safePath = escapeHtmlAttr(pathname || '/');
  let html = baseHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, '<title>404 — Page Not Found | NexaDay</title>');
  html = html.replace(
    /<meta\s+name="robots"[\s\S]*?\/>/i,
    '<meta name="robots" content="noindex, nofollow" />'
  );
  html = html.replace(
    /<!--SSR_ROOT_START-->[\s\S]*?<!--SSR_ROOT_END-->/,
    `<!--SSR_ROOT_START-->${SHARED_NAV_HTML}<main><h1>404 — Page Not Found</h1><p>The requested URL (${safePath}) does not exist on NexaDay (${escapeHtmlAttr(cleanOrigin)}). Explore our <a href="/">homepage</a>, <a href="/features">features</a>, <a href="/pricing">pricing</a>, <a href="/llms.txt">llms.txt documentation</a>, or <a href="/sitemap.xml">sitemap.xml</a>.</p></main>${SHARED_FOOTER_HTML}<!--SSR_ROOT_END-->`
  );
  return html;
}


