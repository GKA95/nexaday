import type {
  AiChatMessage,
  AiPrivacyPolicy,
  AiProviderId,
  AiUserContext,
  PrivacyClassification,
} from './types.ts';

const SENSITIVE_PATTERNS: Array<{label: string; pattern: RegExp}> = [
  {label: 'email_address', pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i},
  {label: 'phone_number', pattern: /\b(?:\+?\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/},
  {label: 'credential_or_pin', pattern: /\b(password|passcode|cvv|bank pin|atm pin|pin code|secret_key|private key|bank account|mobile money pin|momo pin|ghana card|ssn|passport number)\b/i},
  {label: 'api_key_token', pattern: /\b(sk-[A-Za-z0-9]{16,}|gsk_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})\b/},
];

const PRIVATE_JOURNAL_PATTERNS = [
  /\bmy private journal\b/i,
  /\bjournal entry\b/i,
  /\bdiary entry\b/i,
  /\bmental health diagnosis\b/i,
  /\bmedical record\b/i,
];

const CONFIDENTIAL_BUSINESS_PATTERNS = [
  /\bconfidential business\b/i,
  /\btrade secret\b/i,
  /\bnda\b/i,
  /\binvestor cap table\b/i,
  /\bproprietary financial\b/i,
];

const PRIVATE_ACADEMIC_PATTERNS = [
  /\bunpublished thesis\b/i,
  /\bunpublished dissertation\b/i,
  /\bembargoed research\b/i,
  /\birb participant data\b/i,
];

export interface PrivacyEvaluationResult {
  classification: PrivacyClassification;
  containsSensitiveData: boolean;
  detectedReasons: string[];
  allowExternalProviders: boolean;
  sanitizedSummary: string;
}

export function sanitizeTextForLogs(text: string): string {
  if (!text) return '';
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .replace(/\b(?:\+?\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[redacted-phone]')
    .replace(/\b(sk-[A-Za-z0-9]{10,}|gsk_[A-Za-z0-9]{10,}|AIza[0-9A-Za-z_-]{12,})\b/g, '[redacted-key]')
    .slice(0, 220);
}

export function classifyInputPrivacy(params: {
  topic: string;
  messages?: AiChatMessage[];
  requestedClassification?: PrivacyClassification;
  allowWorkspaceContext?: boolean;
}): PrivacyEvaluationResult {
  const combinedText = [
    params.topic || '',
    ...(params.messages || []).map((m) => m.content || ''),
  ].join('\n');

  const detectedReasons: string[] = [];
  for (const item of SENSITIVE_PATTERNS) {
    if (item.pattern.test(combinedText)) {
      detectedReasons.push(item.label);
    }
  }
  for (const rx of PRIVATE_JOURNAL_PATTERNS) {
    if (rx.test(combinedText)) {
      detectedReasons.push('private_journal_or_health');
    }
  }

  if (detectedReasons.length > 0 || params.requestedClassification === 'sensitive_personal') {
    return {
      classification: 'sensitive_personal',
      containsSensitiveData: true,
      detectedReasons:
        detectedReasons.length > 0 ? detectedReasons : ['explicit_sensitive_classification'],
      allowExternalProviders: false,
      sanitizedSummary:
        'Sensitive personal details, journals, credentials, or contact info stay strictly inside NexaDay Local Intelligence.',
    };
  }

  if (
    params.requestedClassification === 'confidential_business' ||
    CONFIDENTIAL_BUSINESS_PATTERNS.some((rx) => rx.test(combinedText))
  ) {
    return {
      classification: 'confidential_business',
      containsSensitiveData: false,
      detectedReasons: ['confidential_business'],
      allowExternalProviders: true, // Subject to provider-level policy approval
      sanitizedSummary: 'Classified as confidential business data.',
    };
  }

  if (
    params.requestedClassification === 'private_academic' ||
    PRIVATE_ACADEMIC_PATTERNS.some((rx) => rx.test(combinedText))
  ) {
    return {
      classification: 'private_academic',
      containsSensitiveData: false,
      detectedReasons: ['private_academic'],
      allowExternalProviders: true,
      sanitizedSummary: 'Classified as private academic research data.',
    };
  }

  if (params.allowWorkspaceContext || params.requestedClassification === 'personal_productivity') {
    return {
      classification: 'personal_productivity',
      containsSensitiveData: false,
      detectedReasons: ['personal_workspace_context'],
      allowExternalProviders: true,
      sanitizedSummary: 'Classified as personal productivity context.',
    };
  }

  if (params.requestedClassification === 'non_confidential') {
    return {
      classification: 'non_confidential',
      containsSensitiveData: false,
      detectedReasons: [],
      allowExternalProviders: true,
      sanitizedSummary: 'Classified as non-confidential planning input.',
    };
  }

  return {
    classification: 'generic_public',
    containsSensitiveData: false,
    detectedReasons: [],
    allowExternalProviders: true,
    sanitizedSummary: 'Classified as generic public planning input.',
  };
}

export function evaluateProviderPrivacyEligibility(params: {
  providerId: AiProviderId;
  policy: AiPrivacyPolicy | null;
  classification: PrivacyClassification;
  user: AiUserContext;
  allowWorkspaceContext: boolean;
  requireReviewForExternal?: boolean;
}): {eligible: boolean; reason?: string} {
  // Final deterministic local fallback never sends data externally
  if (params.providerId === 'local') {
    return {eligible: true};
  }

  if (params.classification === 'sensitive_personal') {
    return {
      eligible: false,
      reason: 'Sensitive personal data, journals, and PII are blocked from external AI providers.',
    };
  }

  const policy = params.policy;
  if (!policy) {
    return {
      eligible: false,
      reason: `Provider ${params.providerId} has no privacy policy record.`,
    };
  }

  if (!policy.commercialUsePermitted) {
    return {
      eligible: false,
      reason: `Provider ${params.providerId} is not permitted for commercial SaaS use.`,
    };
  }

  // Gemini and other age-gated providers require 18+ verification
  if (policy.ageRestrictionMin >= 18 && !params.user.ageVerifiedForAi) {
    return {
      eligible: false,
      reason: `Provider ${params.providerId} requires user age verification (${policy.ageRestrictionMin}+).`,
    };
  }

  if (params.providerId === 'gemini') {
    const restrictedCountries = new Set(['CU', 'IR', 'KP', 'SY']);
    const country = (params.user.countryCode || '').toUpperCase();
    if (country && restrictedCountries.has(country)) {
      return {
        eligible: false,
        reason: `Provider gemini is restricted in region ${country}.`,
      };
    }
  }

  // Personal productivity workspace context requires BOTH explicit user consent AND admin review approval
  if (params.classification === 'personal_productivity' || params.allowWorkspaceContext) {
    if (!params.user.aiConsentGranted) {
      return {
        eligible: false,
        reason: 'Personal workspace context requires explicit user AI privacy consent.',
      };
    }
    if (!policy.isReviewedApproved) {
      return {
        eligible: false,
        reason: `Provider ${params.providerId} is not yet owner-reviewed for personal productivity context.`,
      };
    }
  }

  // Confidential business and private academic require explicit admin review approval
  if (
    params.classification === 'confidential_business' ||
    params.classification === 'private_academic'
  ) {
    if (!policy.isReviewedApproved) {
      return {
        eligible: false,
        reason: `Provider ${params.providerId} is restricted until admin privacy review approves ${params.classification}.`,
      };
    }
  }

  if (params.requireReviewForExternal && !policy.isReviewedApproved) {
    return {
      eligible: false,
      reason: `Provider ${params.providerId} requires admin privacy review approval before external routing.`,
    };
  }

  if (!policy.approvedClassifications.includes(params.classification)) {
    return {
      eligible: false,
      reason: `Provider ${params.providerId} does not permit classification "${params.classification}".`,
    };
  }

  return {eligible: true};
}
