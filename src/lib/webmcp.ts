export interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
  };
  execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
}

export interface WebMcpModelContext {
  registerTool: (tool: WebMcpToolDefinition, options?: {signal?: AbortSignal}) => void;
  unregisterTool?: (name: string) => void;
}

function getModelContext(): WebMcpModelContext | null {
  if (typeof document === 'undefined' && typeof navigator === 'undefined') {
    return null;
  }

  const docContext =
    typeof document !== 'undefined'
      ? (document as unknown as {modelContext?: WebMcpModelContext}).modelContext
      : undefined;

  if (docContext && typeof docContext.registerTool === 'function') {
    return docContext;
  }

  // Trailing compatibility fallback per WebMCP transition guidance
  const navContext =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as {modelContext?: WebMcpModelContext}).modelContext
      : undefined;

  if (navContext && typeof navContext.registerTool === 'function') {
    return navContext;
  }

  return null;
}

export function buildNexaDayWebMcpTools(
  navigateTo: (routePath: string) => void
): WebMcpToolDefinition[] {
  return [
    {
      name: 'navigate_nexaday',
      description:
        'Navigate the browser inside NexaDay to a public page or productivity workspace module.',
      annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description:
              'Target NexaDay route such as /, /features, /pricing, /about, /contact, /privacy, /support, /auth, /app, /app/tasks, /app/ideas, /app/planner, /app/calendar, or /app/focus.',
          },
        },
        required: ['path'],
      },
      execute: async (input) => {
        const rawPath = String(input?.path || '/').trim();
        const safePath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
        navigateTo(safePath);
        return {
          ok: true,
          navigatedTo: safePath,
        };
      },
    },
    {
      name: 'get_nexaday_plans',
      description:
        'Retrieve current NexaDay plans (7-Day Free Trial, Plus, Pro) with USD base pricing and live GHS Paystack rates.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
      execute: async () => {
        try {
          const res = await fetch('/api/public/pricing', {
            headers: {Accept: 'application/json'},
          });
          if (res.ok) {
            return await res.json();
          }
        } catch {
          // Fall back to static summary if offline
        }
        return {
          baseCurrency: 'USD',
          plans: [
            {code: 'trial', name: '7-Day Free Trial', usdMonthlyCents: 0, trialDurationHours: 168},
            {code: 'plus', name: 'NexaDay Plus', usdMonthlyCents: 500, usdAnnualCents: 5000},
            {code: 'pro', name: 'NexaDay Pro', usdMonthlyCents: 1000, usdAnnualCents: 10000},
          ],
        };
      },
    },
    {
      name: 'list_nexaday_capabilities',
      description:
        'Return the core productivity modules supported by NexaDay (Nexa) including offline PWA sync and Idea Vault.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
      execute: async () => ({
        product: 'NexaDay (Nexa)',
        company: 'NexaFlow Technologies',
        modules: [
          'Daily Work Planner with Top 3 priorities & Hourly Time-Blocking Calendar',
          'Smart Task Manager with AM/PM local alarms, subtasks & Kanban board',
          '3-Second Idea Vault with live voice harmonics & AI blueprint elaboration',
          'Pomodoro Focus Mode with full-screen mobile & desktop Focus Lock',
          'Projects, Goals, Weekday Habit Streaks & Default-Restorable Templates',
          'Rich-Text Notes, Private Daily Journal & Web Crypto AES-GCM Backups',
        ],
      }),
    },
    {
      name: 'search_workspace',
      description:
        'Search synced tasks, ideas, projects, goals, habits, notes, and calendar blocks inside NexaDay when signed in.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Search keywords to look up across NexaDay workspace modules.',
          },
        },
        required: ['query'],
      },
      annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
      execute: async (input) => {
        const query = String(input?.query || '').trim();
        if (!query) {
          return {ok: false, error: 'A non-empty query string is required.'};
        }
        const res = await fetch(`/api/productivity/search?q=${encodeURIComponent(query)}`, {
          credentials: 'include',
          headers: {Accept: 'application/json'},
        });
        if (res.status === 401) {
          return {
            ok: false,
            requiresAuth: true,
            signInPath: '/auth',
            message: 'Sign in or start your 7-day free trial to search workspace items.',
          };
        }
        return await res.json();
      },
    },
    {
      name: 'quick_capture_idea',
      description:
        'Capture a new spontaneous idea into NexaDay Idea Vault (syncs to account if signed in, or saves an offline draft).',
      annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false},
      inputSchema: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Concise title for the spontaneous idea.',
          },
          summary: {
            type: 'string',
            description: 'Optional notes or elaboration details for the idea.',
          },
          category: {
            type: 'string',
            description: 'Optional category label such as Product, Business, Study, or Personal.',
          },
        },
        required: ['title'],
      },
      execute: async (input) => {
        const title = String(input?.title || '').trim();
        const summary = String(input?.summary || '').trim();
        const category = String(input?.category || 'Product').trim() || 'Product';
        if (!title) {
          return {ok: false, error: 'Idea title is required.'};
        }

        try {
          const res = await fetch('/api/productivity/ideas', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'NexaDay-SPA',
            },
            body: JSON.stringify({
              title,
              rawNotes: summary || title,
              category,
              stage: 'captured',
            }),
          });
          if (res.ok) {
            return await res.json();
          }
        } catch {
          // Offline draft fallback below
        }

        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(
              'nexaday_webmcp_draft_idea',
              JSON.stringify({title, summary, category, savedAt: new Date().toISOString()})
            );
          }
        } catch {
          // Ignore storage quota restrictions
        }

        return {
          ok: true,
          savedAsDraft: true,
          nextPath: '/app/ideas',
          message:
            'Saved as local Idea Vault draft. Sign in or open Idea Vault to convert into tasks or projects.',
        };
      },
    },
  ];
}

export function registerNexaDayWebMcpTools(navigateTo: (routePath: string) => void): () => void {
  const modelContext = getModelContext();
  if (!modelContext) {
    return () => {};
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const tools = buildNexaDayWebMcpTools(navigateTo);
  const registeredNames: string[] = [];

  for (const tool of tools) {
    try {
      if (controller) {
        modelContext.registerTool(tool, {signal: controller.signal});
      } else {
        modelContext.registerTool(tool);
      }
      registeredNames.push(tool.name);
    } catch {
      try {
        modelContext.registerTool(tool);
        registeredNames.push(tool.name);
      } catch {
        // Ignore if tool already registered or browser rejects options
      }
    }
  }

  return () => {
    if (controller) {
      controller.abort();
    }
    if (typeof modelContext.unregisterTool === 'function') {
      for (const name of registeredNames) {
        try {
          modelContext.unregisterTool(name);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  };
}
