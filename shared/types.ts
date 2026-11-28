export type PlanCode = 'trial' | 'plus' | 'pro';
export type BillingInterval = 'monthly' | 'annual' | 'trial';

export type SubscriptionAccessState =
  | 'trial_active'
  | 'trial_expired'
  | 'payment_pending'
  | 'active_subscription'
  | 'cancellation_scheduled'
  | 'past_due'
  | 'expired'
  | 'suspended'
  | 'refunded';

export type UserRole =
  | 'customer'
  | 'support_admin'
  | 'content_admin'
  | 'billing_admin'
  | 'super_admin';

export type TaskPriority = 'critical' | 'high' | 'medium' | 'low';
export type TaskStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'postponed'
  | 'cancelled'
  | 'archived';

export type IdeaStage =
  | 'Captured'
  | 'Under Consideration'
  | 'Researching'
  | 'Validating'
  | 'Planning'
  | 'In Development'
  | 'Implemented'
  | 'Archived';

export type GoalTimeframe = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annual' | 'custom';

export interface PlanDefinition {
  id: string;
  code: PlanCode;
  name: string;
  version: number;
  usdMonthlyCents: number;
  usdAnnualCents: number;
  projectLimit: number | null;
  goalLimit: number | null;
  habitLimit: number | null;
  storageLimitMb: number;
  aiCreditsAllocation: number;
  trialDurationHours: number;
  features: string[];
  isActive: boolean;
}

export interface ExchangeRateInfo {
  id: string;
  baseCurrency: 'USD';
  targetCurrency: 'GHS';
  rate: number;
  provider: string;
  fetchedAt: string;
  nextUpdateAt: string | null;
  isOverride: boolean;
  overrideReason?: string | null;
  overrideExpiresAt?: string | null;
  ageHours: number;
  isStale: boolean;
  isAvailable: boolean;
}

export interface EntitlementSummary {
  userId: string;
  role: UserRole;
  planCode: PlanCode;
  planName: string;
  accessState: SubscriptionAccessState;
  hasProductivityAccess: boolean;
  isTrial: boolean;
  trialStartAt: string | null;
  trialEndAt: string | null;
  trialRemainingHours: number;
  subscriptionStartAt: string | null;
  subscriptionEndAt: string | null;
  billingInterval: BillingInterval | null;
  aiCreditsBalance: number;
  aiCreditsMonthlyAllowance: number;
  projectLimit: number;
  goalLimit: number;
  habitLimit: number;
  storageLimitMb: number;
  offlineToken: string | null;
  offlineTokenExpiresAt: string | null;
}

export interface DailyFocusRecord {
  date: string; // YYYY-MM-DD
  text: string;
  completed: boolean;
  updatedAt: string;
}

export interface DailyFocusHistoryItem {
  date: string; // YYYY-MM-DD
  text: string;
  completedAt: string; // ISO timestamp
}

export interface SubtaskItem {
  id: string;
  title: string;
  completed: boolean;
}

export interface TaskRecord {
  id: string;
  userId: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  priority: TaskPriority;
  status: TaskStatus;
  startDate: string | null;
  dueDate: string | null;
  scheduledTime: string | null;
  estimatedMinutes: number;
  actualMinutes: number;
  subtasks: SubtaskItem[];
  dependencies: string[];
  notes: string;
  linkedIdeaId: string | null;
  linkedProjectId: string | null;
  linkedGoalId: string | null;
  recurrenceRule: string | null;
  reminderAt: string | null;
  isTopPriority: boolean;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface IdeaRecord {
  id: string;
  userId: string;
  title: string;
  rawText: string;
  description: string;
  problemIdentified: string;
  proposedSolution: string;
  targetAudience: string;
  inspirationSource: string;
  category: string;
  tags: string[];
  stage: string;
  priority: TaskPriority;
  importanceScore: number;
  feasibilityScore: number;
  uniquenessScore: number;
  impactScore: number;
  interestScore: number;
  estimatedCost: string;
  potentialRevenue: string;
  requiredResources: string;
  challenges: string;
  researchNotes: string;
  referenceLinks: string[];
  implementationSteps: string[];
  relatedIdeaIds: string[];
  isFavorite: boolean;
  isPinned: boolean;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMilestone {
  id: string;
  title: string;
  dueDate: string | null;
  completed: boolean;
}

export interface ProjectRecord {
  id: string;
  userId: string;
  name: string;
  description: string;
  objectives: string;
  startDate: string | null;
  deadline: string | null;
  priority: TaskPriority;
  status: 'planning' | 'active' | 'on_hold' | 'completed' | 'archived';
  milestones: ProjectMilestone[];
  deliverables: string[];
  resources: string;
  notes: string;
  referenceLinks: string[];
  linkedIdeaId: string | null;
  linkedGoalId: string | null;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GoalRecord {
  id: string;
  userId: string;
  title: string;
  description: string;
  category: string;
  timeframe: GoalTimeframe;
  targetDate: string | null;
  numericTarget: number;
  numericCurrent: number;
  unitLabel: string;
  milestones: ProjectMilestone[];
  status: 'active' | 'completed' | 'paused' | 'archived';
  linkedIdeaId: string | null;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HabitRecord {
  id: string;
  userId: string;
  title: string;
  category: string;
  scheduleType: 'daily' | 'weekdays' | 'weekly_target';
  scheduledDays: number[]; // 0=Sun..6=Sat
  weeklyTarget: number;
  reminderTime: string | null;
  isPaused: boolean;
  isArchived: boolean;
  completedDates: string[]; // YYYY-MM-DD
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NoteRecord {
  id: string;
  userId: string;
  title: string;
  contentHtml: string;
  category: string;
  tags: string[];
  isPinned: boolean;
  isFavorite: boolean;
  linkedIdeaId: string | null;
  linkedProjectId: string | null;
  linkedTaskId: string | null;
  linkedGoalId: string | null;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JournalRecord {
  id: string;
  userId: string;
  entryDate: string; // YYYY-MM-DD
  period: 'morning' | 'evening' | 'daily';
  mood: string;
  achievements: string;
  challenges: string;
  lessons: string;
  reflection: string;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventRecord {
  id: string;
  userId: string;
  title: string;
  description: string;
  location: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  category: string;
  recurrenceRule: string | null;
  linkedTaskId: string | null;
  linkedProjectId: string | null;
  linkedIdeaId: string | null;
  revision: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FocusSessionRecord {
  id: string;
  userId: string;
  mode: 'focus' | 'short_break' | 'long_break';
  plannedMinutes: number;
  actualMinutes: number;
  category: string;
  linkedTaskId: string | null;
  linkedProjectId: string | null;
  startedAt: string;
  endedAt: string | null;
  completed: boolean;
  createdAt: string;
}

/**
 * Decimal-safe USD cents -> GHS pesewas & GHS amount calculation.
 * Never uses floating-point currency rounding drift.
 */
export function calculateGhsFromUsdCents(
  usdCents: number,
  usdToGhsRate: number,
  discountUsdCents = 0
): {
  usdBaseCents: number;
  usdDiscountCents: number;
  finalUsdCents: number;
  finalUsdDollars: number;
  payableGhs: number;
  paystackPesewas: number;
} {
  const safeBase = Math.max(0, Math.round(usdCents));
  const safeDiscount = Math.min(safeBase, Math.max(0, Math.round(discountUsdCents)));
  const finalUsdCents = safeBase - safeDiscount;
  // Multiply integer cents * rate; since 1 USD = 100 cents and 1 GHS = 100 pesewas,
  // pesewas = Math.round(finalUsdCents * usdToGhsRate)
  const paystackPesewas = Math.round(finalUsdCents * usdToGhsRate);
  const payableGhs = Number((paystackPesewas / 100).toFixed(2));
  return {
    usdBaseCents: safeBase,
    usdDiscountCents: safeDiscount,
    finalUsdCents,
    finalUsdDollars: Number((finalUsdCents / 100).toFixed(2)),
    payableGhs,
    paystackPesewas,
  };
}

export const IDEA_CATEGORIES = [
  'Business',
  'Software and SaaS',
  'AI and Automation',
  'Academic Research',
  'Electrical Engineering',
  'Energy and Renewable Energy',
  'Agriculture',
  'Education',
  'Career',
  'Content Creation',
  'Personal Development',
  'Community Development',
  'Other',
] as const;

export const DEFAULT_IDEA_STAGES: IdeaStage[] = [
  'Captured',
  'Under Consideration',
  'Researching',
  'Validating',
  'Planning',
  'In Development',
  'Implemented',
  'Archived',
];

export interface AppliedTemplateSnapshot {
  templateId: string;
  title: string;
  appliedAt: string;
  projectIds: string[];
  taskIds: string[];
  habitIds: string[];
}

export interface UserTemplateState {
  defaultTemplateId: string; // 'clean' or published template ID
  defaultTemplateTitle: string;
  activeTemplate: AppliedTemplateSnapshot | null;
  previousTemplateId: string | null;
  previousTemplateTitle: string | null;
  appliedHistory?: AppliedTemplateSnapshot[];
}

export interface CouponRecord {
  id: string;
  code: string;
  discount_type: 'percent' | 'fixed_usd_cents';
  discount_value: number;
  plan_restriction: 'plus' | 'pro' | null;
  first_payment_only: number;
  max_redemptions: number | null;
  redemption_count: number;
  per_user_limit: number;
  expires_at: string | null;
  is_active: number;
  created_at: string;
}

