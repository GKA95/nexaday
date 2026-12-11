import type {
  AiModelCapability,
  AiModelConfig,
  AiOperationType,
  AiProviderId,
} from './types.ts';

const REQUIRED_CAPABILITY_BY_OP: Record<AiOperationType, AiModelCapability> = {
  chat: 'chat',
  task_breakdown: 'structured_output',
  daily_schedule: 'planning',
  idea_development: 'structured_output',
  weekly_review: 'planning',
  project_roadmap: 'planning',
  research_assistance: 'research',
  business_analysis: 'business',
  goal_development: 'planning',
  habit_recommendations: 'structured_output',
  productivity_summary: 'summarization',
};

export function selectModelsForProviderAndFeature(params: {
  models: AiModelConfig[];
  providerId: AiProviderId;
  operationType: AiOperationType;
  preferredModelId?: string | null;
  requireFreeTier: boolean;
  requireStreaming: boolean;
  requireStructured: boolean;
}): AiModelConfig[] {
  const requiredCap = REQUIRED_CAPABILITY_BY_OP[params.operationType];

  const eligible = params.models.filter((m) => {
    if (m.providerId !== params.providerId) return false;
    if (!m.isEnabled) return false;
    if (params.requireFreeTier && !m.isFreeTier) return false;
    if (!m.isCommercialUseAllowed) return false;
    if (params.requireStreaming && !m.supportsStreaming) return false;
    if (params.requireStructured && !m.supportsStructuredOutput) return false;
    return true;
  });

  // Sort: preferred model -> exact feature tag or capability match -> routingPriority
  return eligible.sort((a, b) => {
    if (params.preferredModelId) {
      if (a.modelId === params.preferredModelId || a.id === params.preferredModelId) return -1;
      if (b.modelId === params.preferredModelId || b.id === params.preferredModelId) return 1;
    }

    const aTag = a.featureTags.includes(params.operationType) || a.featureTags.includes('all') ? 1 : 0;
    const bTag = b.featureTags.includes(params.operationType) || b.featureTags.includes('all') ? 1 : 0;
    if (bTag !== aTag) return bTag - aTag;

    const aCap = a.capabilities.includes(requiredCap) ? 1 : 0;
    const bCap = b.capabilities.includes(requiredCap) ? 1 : 0;
    if (bCap !== aCap) return bCap - aCap;

    return a.routingPriority - b.routingPriority;
  });
}
