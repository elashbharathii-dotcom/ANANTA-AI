import crypto from 'node:crypto';
import type { EligibilityPredicate, OpportunityDTO, OpportunitySource } from '../domain/contracts.js';
import type { AiModelProvider } from '../core/aiProvider.js';
import type { SqlDatabase } from '../db/database.js';
import {
  getPortalIntegrationCapability,
  OfficialSourceAdapterRegistry,
} from '../ingestion/sourceAdapters.js';
import { NotificationAndChatRepository } from '../repositories/notificationAndChatRepository.js';
import {
  toCanonicalApplicationStatus,
  type PortalStatus,
} from '../repositories/applicationRepository.js';
import { OpportunityRepository, computeDedupeFingerprint } from '../repositories/opportunityRepository.js';
import {
  evaluateOpportunityEligibility,
  normalizeEducationLevel,
  normalizeRegionCode,
  type Stage5EligibilityStatus,
} from '../engine/eligibilityEngine.js';
import { EducationStatisticsIntelligenceAgent } from './educationStatisticsAgent.js';
import { OpportunityDiscoveryAgent } from './opportunityDiscoveryAgent.js';

export type FourStateEligibilityStatus = Stage5EligibilityStatus;

export interface GuidedProfileQuestion {
  key: string;
  label: string;
  question: string;
  valueType: 'number' | 'string' | 'boolean';
  options?: string[];
  placeholder: string;
}

export interface ExtractedProfileSignals {
  age?: number;
  gender?: 'female' | 'male' | 'other';
  regionCode?: string;
  domicileState?: string;
  annualHouseholdIncomeInr?: number;
  educationLevel?: string;
  courseType?: string;
  institutionName?: string;
  institutionType?: 'government' | 'aided' | 'private' | 'premier_national';
  academicScorePercent?: number;
  socialCategory?: string;
  hasDisabilityCertificate?: boolean;
  disabilityPercent?: number;
  isOrphanOrDefenseWard?: boolean;
  attendedGovtSchool?: boolean;
}

export interface PortfolioEligibilitySummary {
  eligible: EvaluatedScholarshipMatch[];
  potentiallyEligible: EvaluatedScholarshipMatch[];
  ineligible: EvaluatedScholarshipMatch[];
  missingInformation: string[];
  details: Array<{
    opportunityId: string;
    title: string;
    status: FourStateEligibilityStatus;
    reasons: string[];
    notApplicableReasons: string[];
    missingFields: string[];
    requiredDocuments: Array<{ docType: string; label: string; mandatory: boolean }>;
    missingDocuments: string[];
    financialAssistanceAdvertised: string;
    paymentFrequency: string;
    deadlineAt: number | null;
    opensAt: number | null;
    renewalDeadlineAt: number | null;
    deadlineSource: string | null;
    deadlineVerifiedAt: number | null;
    officialApplicationUrl: string;
    notificationUrl: string | null;
  }>;
}

export interface EvaluatedScholarshipMatch {
  opportunity: OpportunityDTO;
  eligibilityStatus: Stage5EligibilityStatus;
  eligibilityLabel: string;
  eligibilityReasons: string[];
  missingProfileFields: string[];
  missingDocumentTypes: string[];
  recommendationScore: number;
}

const STATE_PATTERNS: Array<{ pattern: RegExp; regionCode: string }> = [
  { pattern: /\b(tamil\s*nadu|chennai|madurai|coimbatore|trichy|salem|pudhumai)\b/i, regionCode: 'IN-TN' },
  { pattern: /\b(assam|guwahati)\b/i, regionCode: 'IN-AS' },
  { pattern: /\b(arunachal)\b/i, regionCode: 'IN-AR' },
  { pattern: /\b(manipur|imphal)\b/i, regionCode: 'IN-MN' },
  { pattern: /\b(meghalaya|shillong)\b/i, regionCode: 'IN-ML' },
  { pattern: /\b(mizoram|aizawl)\b/i, regionCode: 'IN-MZ' },
  { pattern: /\b(nagaland|kohima)\b/i, regionCode: 'IN-NL' },
  { pattern: /\b(sikkim|gangtok)\b/i, regionCode: 'IN-SK' },
  { pattern: /\b(tripura|agartala)\b/i, regionCode: 'IN-TR' },
  { pattern: /\b(north\s*east|ner|ishan\s*uday)\b/i, regionCode: 'IN-AS' },
  { pattern: /\b(karnataka|bengaluru|bangalore)\b/i, regionCode: 'IN-KA' },
  { pattern: /\b(maharashtra|mumbai|pune)\b/i, regionCode: 'IN-MH' },
  { pattern: /\b(kerala|kochi|thiruvananthapuram)\b/i, regionCode: 'IN-KL' },
];

const GUIDED_QUESTION_CATALOG: Record<
  string,
  {
    label: string;
    en: string;
    ta: string;
    valueType: 'number' | 'string' | 'boolean';
    options?: string[];
    placeholder: string;
  }
> = {
  regionCode: {
    label: 'Country / State Region',
    en: 'Which Indian state do you reside / hold domicile in?',
    ta: 'நீங்கள் எந்த மாநிலத்தில் வசிக்கிறீர்கள்?',
    valueType: 'string',
    options: ['IN-TN', 'IN', 'IN-AS', 'IN-KA', 'IN-MH', 'IN-KL', 'IN-AR', 'IN-MN', 'IN-ML', 'IN-MZ', 'IN-NL', 'IN-SK', 'IN-TR'],
    placeholder: 'e.g. IN-TN',
  },
  gender: {
    label: 'Gender',
    en: 'What is your gender (needed for women-specific schemes like Pragati / Pudhumai Penn)?',
    ta: 'உங்கள் பாலினம் என்ன (பிரகதி / புதுமைப் பெண் திட்டங்களுக்கு)?',
    valueType: 'string',
    options: ['female', 'male', 'other'],
    placeholder: 'Select gender',
  },
  annualHouseholdIncomeInr: {
    label: 'Annual Family Income (INR ₹)',
    en: 'What is your total annual family income in ₹ (INR)?',
    ta: 'உங்கள் குடும்பத்தின் ஆண்டு மொத்த வருமானம் (₹ ரூபாய்)?',
    valueType: 'number',
    placeholder: 'e.g. 350000',
  },
  educationLevel: {
    label: 'Current Education Level',
    en: 'What is your current education level?',
    ta: 'உங்கள் தற்போதைய கல்வி நிலை என்ன?',
    valueType: 'string',
    options: ['high_school', 'diploma', 'undergraduate', 'postgraduate', 'vocational'],
    placeholder: 'Select education level',
  },
  courseType: {
    label: 'Course / Stream Type',
    en: 'Which course or stream are you studying?',
    ta: 'நீங்கள் எந்தப் பிரிவில் படிக்கிறீர்கள்?',
    valueType: 'string',
    options: ['engineering', 'technical_degree', 'diploma', 'undergraduate', 'medical', 'arts_science', 'commerce', 'iti'],
    placeholder: 'Select course type',
  },
  academicScorePercent: {
    label: 'Latest Academic Percentage (%)',
    en: 'What was your qualifying exam percentage (0–100)?',
    ta: 'உங்கள் சமீபத்திய தேர்வு மதிப்பெண் சதவீதம் (%) என்ன?',
    valueType: 'number',
    placeholder: 'e.g. 82',
  },
  hasDisabilityCertificate: {
    label: 'Holds Valid Disability / UDID Certificate',
    en: 'Do you hold a valid Disability / UDID certificate (>= 40% disability)?',
    ta: 'உங்களிடம் அதிகாரப்பூர்வ மாற்றுத்திறன் / UDID சான்றிதழ் உள்ளதா?',
    valueType: 'boolean',
    placeholder: '',
  },
  isOrphanOrDefenseWard: {
    label: 'Orphan / COVID or Armed Forces Ward',
    en: 'Are you eligible under orphan, COVID-deceased parent, or Armed Forces/CAPF martyr ward?',
    ta: 'பெற்றோரை இழந்தவர் அல்லது வீரமரணமடைந்த வீரர்களின் குழந்தை பிரிவில் வருகிறீர்களா?',
    valueType: 'boolean',
    placeholder: '',
  },
  attendedGovtSchool: {
    label: 'Studied in Government / Aided School',
    en: 'Did you study in a Government or Government-aided school?',
    ta: 'நீங்கள் அரசு அல்லது அரசு உதவி பெறும் பள்ளியில் பயின்றீர்களா?',
    valueType: 'boolean',
    placeholder: '',
  },
};

export function extractStudentProfileFromNL(message: string): ExtractedProfileSignals {
  const signals: ExtractedProfileSignals = {};

  for (const s of STATE_PATTERNS) {
    if (s.pattern.test(message)) {
      signals.regionCode = s.regionCode;
      break;
    }
  }

  const ageMatch = message.match(/\b(\d{2})\s*(?:year(?:s)?\s*old|yr(?:s)?\s*old|age)\b/i)
    ?? message.match(/\bage\s*(?:is|:)?\s*(\d{2})\b/i);
  if (ageMatch?.[1]) {
    const age = Number(ageMatch[1]);
    if (age >= 10 && age <= 80) signals.age = age;
  }

  if (/\b(girl|female|woman|women|daughter)\b/i.test(message)) {
    signals.gender = 'female';
  } else if (/\b(boy|male|man|men|son)\b/i.test(message)) {
    signals.gender = 'male';
  }

  const lakhMatch = message.match(/(\d+(?:\.\d+)?)\s*(?:lakh|lac|lpa|l\b)/i);
  if (lakhMatch?.[1]) {
    const val = Math.round(Number(lakhMatch[1]) * 100_000);
    if (Number.isFinite(val) && val >= 10_000 && val <= 10_000_000) {
      signals.annualHouseholdIncomeInr = val;
    }
  } else {
    const inrMatch = message.match(/(?:income|rs\.?|inr|₹)\s*(?:is|of|under|below|<|<=)?\s*([\d,]{5,8})/i);
    if (inrMatch?.[1]) {
      const val = Number(inrMatch[1].replace(/,/g, ''));
      if (Number.isFinite(val) && val >= 10_000 && val <= 10_000_000) {
        signals.annualHouseholdIncomeInr = val;
      }
    }
  }

  const marksMatch = message.match(/\b(\d{2,3}(?:\.\d+)?)\s*(?:%|percent\b|percentage\b|marks\b)/i);
  if (marksMatch?.[1]) {
    const marks = Number(marksMatch[1]);
    if (marks > 0 && marks <= 100) signals.academicScorePercent = marks;
  }

  if (/\b(b\.?\s*tech|b\.?\s*e\.?|engineering)\b/i.test(message)) {
    signals.educationLevel = 'undergraduate';
    signals.courseType = 'engineering';
  } else if (/\b(diploma|polytechnic)\b/i.test(message)) {
    signals.educationLevel = 'diploma';
    signals.courseType = 'diploma';
  } else if (/\b(iti|vocational)\b/i.test(message)) {
    signals.educationLevel = 'vocational';
    signals.courseType = 'iti';
  } else if (/\b(mbbs|medical|nursing|bds)\b/i.test(message)) {
    signals.educationLevel = 'undergraduate';
    signals.courseType = 'medical';
  } else if (/\b(m\.?\s*tech|postgraduate|post\s*grad|masters|pg)\b/i.test(message)) {
    signals.educationLevel = 'postgraduate';
  } else if (/\b(b\.?\s*sc|b\.?\s*com|b\.?\s*a\.?|undergraduate|college|degree|ug)\b/i.test(message)) {
    signals.educationLevel = 'undergraduate';
    signals.courseType = 'undergraduate';
  } else if (/\b(class\s*(?:8|9|10|11|12)|school|high\s*school|nmms)\b/i.test(message)) {
    signals.educationLevel = 'high_school';
  }

  if (/\b(sc|scheduled\s*caste)\b/i.test(message)) signals.socialCategory = 'SC';
  else if (/\b(st|scheduled\s*tribe)\b/i.test(message)) signals.socialCategory = 'ST';
  else if (/\b(obc)\b/i.test(message)) signals.socialCategory = 'OBC';
  else if (/\b(ews)\b/i.test(message)) signals.socialCategory = 'EWS';
  else if (/\b(minority)\b/i.test(message)) signals.socialCategory = 'Minority';

  if (/\b(disab|udid|pwbd|pwd|handicap|differently[\s-]abled)\b/i.test(message)) {
    signals.hasDisabilityCertificate = true;
  }
  if (/\b(orphan|covid|martyr|armed\s*forces|capf|swanath)\b/i.test(message)) {
    signals.isOrphanOrDefenseWard = true;
  }
  if (/\b(govt\.?\s*school|government\s*school|aided\s*school|emis)\b/i.test(message)) {
    signals.attendedGovtSchool = true;
  }

  return signals;
}

export function evaluateFourStateEligibility(
  predicate: EligibilityPredicate,
  profile: Record<string, unknown>,
  opportunityRegionCode?: string,
): {
  status: FourStateEligibilityStatus;
  label: string;
  reasons: string[];
  notApplicableReasons: string[];
  missingFields: string[];
} {
  const missingFields = new Set<string>();
  const metReasons: string[] = [];
  const unmetHardReasons: string[] = [];
  const advisoryIssues: string[] = [];

  const check = (node: EligibilityPredicate): 'eligible' | 'possibly' | 'more_info' | 'not_eligible' => {
    if (node.type === 'and') {
      const results = node.rules.map(check);
      if (results.includes('not_eligible')) return 'not_eligible';
      if (results.includes('more_info')) return 'more_info';
      if (results.includes('possibly')) return 'possibly';
      return 'eligible';
    }
    if (node.type === 'or') {
      const results = node.rules.map(check);
      if (results.includes('eligible')) return 'eligible';
      if (results.includes('possibly')) return 'possibly';
      if (results.includes('more_info')) return 'more_info';
      return 'not_eligible';
    }
    if (node.type === 'not') {
      const inner = check(node.rule);
      if (inner === 'eligible') return 'not_eligible';
      if (inner === 'not_eligible') return 'eligible';
      return inner;
    }

    const isHard = node.isHardRequirement !== false;
    let rawVal = profile[node.field];
    if (node.field === 'educationLevel') {
      rawVal = normalizeEducationLevel(rawVal) ?? rawVal;
    } else if (node.field === 'regionCode' || node.field === 'domicileState') {
      rawVal = normalizeRegionCode(rawVal) ?? rawVal;
    }
    if (rawVal === undefined || rawVal === null || rawVal === '') {
      missingFields.add(node.field);
      if (!isHard) advisoryIssues.push(`Optional check missing: ${node.label}`);
      return isHard ? 'more_info' : 'possibly';
    }

    const targetVal =
      node.field === 'regionCode' || node.field === 'domicileState'
        ? Array.isArray(node.value)
          ? node.value.map((v) => (typeof v === 'string' ? normalizeRegionCode(v) ?? v : v))
          : typeof node.value === 'string'
            ? normalizeRegionCode(node.value) ?? node.value
            : node.value
        : node.field === 'educationLevel'
          ? Array.isArray(node.value)
            ? node.value.map((v) => (typeof v === 'string' ? normalizeEducationLevel(v) ?? v : v))
            : typeof node.value === 'string'
              ? normalizeEducationLevel(node.value) ?? node.value
              : node.value
          : node.value;

    let ok = false;
    switch (node.operator) {
      case 'exists':
        ok = Boolean(rawVal);
        break;
      case 'eq':
        ok = rawVal === targetVal;
        break;
      case 'neq':
        ok = rawVal !== targetVal;
        break;
      case 'gt':
        ok = typeof rawVal === 'number' && typeof targetVal === 'number' && rawVal > targetVal;
        break;
      case 'gte':
        ok = typeof rawVal === 'number' && typeof targetVal === 'number' && rawVal >= targetVal;
        break;
      case 'lt':
        ok = typeof rawVal === 'number' && typeof targetVal === 'number' && rawVal < targetVal;
        break;
      case 'lte':
        ok = typeof rawVal === 'number' && typeof targetVal === 'number' && rawVal <= targetVal;
        break;
      case 'in':
        ok = Array.isArray(targetVal) && targetVal.includes(rawVal as string | number);
        break;
      case 'not_in':
        ok = Array.isArray(targetVal) && !targetVal.includes(rawVal as string | number);
        break;
    }

    if (ok) {
      metReasons.push(`Met: ${node.label}`);
      return 'eligible';
    }
    if (isHard) {
      unmetHardReasons.push(`Not met: ${node.label} (your value: ${String(rawVal)})`);
      return 'not_eligible';
    }
    advisoryIssues.push(`Advisory check unmet: ${node.label}`);
    return 'possibly';
  };

  let status = check(predicate);

  // Explicit state/domicile check when scheme is state-restricted (honoring sensitive attributes ONLY when required by rule/region)
  const effectiveRegion =
    normalizeRegionCode(profile.domicileState) ??
    normalizeRegionCode(profile.regionCode);
  const targetRegion = normalizeRegionCode(opportunityRegionCode) ?? opportunityRegionCode;

  if (
    status !== 'not_eligible' &&
    targetRegion &&
    targetRegion.startsWith('IN-') &&
    effectiveRegion &&
    effectiveRegion.startsWith('IN-') &&
    effectiveRegion !== targetRegion
  ) {
    // Allow NER multi-state match when predicate uses `in` rule on regionCode (checked above)
    const hasRegionRuleInPredicate = JSON.stringify(predicate).includes('"field":"regionCode"');
    if (!hasRegionRuleInPredicate) {
      unmetHardReasons.push(`State domicile mismatch: requires ${targetRegion}, profile shows ${effectiveRegion}`);
      status = 'not_eligible';
    }
  }

  if (status === 'eligible') {
    return {
      status: 'eligible',
      label: 'Eligible',
      reasons: metReasons.length > 0 ? metReasons : ['All verified eligibility criteria satisfied'],
      notApplicableReasons: [],
      missingFields: [],
    };
  }
  if (status === 'not_eligible') {
    return {
      status: 'not_eligible',
      label: 'Not eligible',
      reasons: [...unmetHardReasons, ...metReasons],
      notApplicableReasons: unmetHardReasons,
      missingFields: Array.from(missingFields),
    };
  }
  if (status === 'possibly') {
    return {
      status: 'possibly_eligible',
      label: 'Possibly eligible',
      reasons: [...advisoryIssues, ...metReasons],
      notApplicableReasons: advisoryIssues,
      missingFields: Array.from(missingFields),
    };
  }
  return {
    status: 'more_information_required',
    label: 'More information required',
    reasons: [
      ...Array.from(missingFields).map((f) => `Missing required info: ${GUIDED_QUESTION_CATALOG[f]?.label ?? f}`),
      ...metReasons,
    ],
    notApplicableReasons: [],
    missingFields: Array.from(missingFields),
  };
}

export class AutonomousScholarshipAgent {
  private readonly db: SqlDatabase;
  private readonly oppRepo: OpportunityRepository;
  private readonly discoveryAgent: OpportunityDiscoveryAgent;
  private readonly eduStatsAgent: EducationStatisticsIntelligenceAgent;
  private readonly adapterRegistry: OfficialSourceAdapterRegistry;
  private readonly notifRepo: NotificationAndChatRepository;

  constructor(db: SqlDatabase) {
    this.db = db;
    this.oppRepo = new OpportunityRepository(db);
    this.discoveryAgent = new OpportunityDiscoveryAgent(db);
    this.eduStatsAgent = new EducationStatisticsIntelligenceAgent(db);
    this.adapterRegistry = new OfficialSourceAdapterRegistry(db);
    this.notifRepo = new NotificationAndChatRepository(db);
  }

  private async logActivity(entry: {
    capability: string;
    syncSubjectId?: string;
    opportunityId?: string;
    inputSummary?: Record<string, unknown>;
    outcomeSummary?: Record<string, unknown>;
    userAuthorized?: boolean;
    blockedByAuthGuard?: boolean;
    status: 'completed' | 'blocked' | 'failed';
    latencyMs: number;
  }): Promise<void> {
    try {
      const validUuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
      await this.db.query(
        `INSERT INTO agent_activities (
           agent_name, capability, sync_subject_id, opportunity_id,
           input_summary, outcome_summary, user_authorized, blocked_by_auth_guard,
           status, latency_ms
         ) VALUES ('AutonomousScholarshipAgent', $1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)`,
        [
          entry.capability,
          validUuid(entry.syncSubjectId),
          validUuid(entry.opportunityId),
          JSON.stringify(entry.inputSummary ?? {}),
          JSON.stringify(entry.outcomeSummary ?? {}),
          Boolean(entry.userAuthorized),
          Boolean(entry.blockedByAuthGuard),
          entry.status,
          Math.max(0, Math.round(entry.latencyMs)),
        ],
      );
    } catch {
      // Non-fatal audit fallback
    }
  }

  async listAgentActivities(limit = 30) {
    const res = await this.db.query<{
      activity_id: string;
      agent_name: string;
      capability: string;
      status: string;
      user_authorized: boolean;
      blocked_by_auth_guard: boolean;
      outcome_summary: Record<string, unknown> | string;
      latency_ms: number;
      created_at: string | Date;
    }>(
      `SELECT activity_id, agent_name, capability, status, user_authorized,
              blocked_by_auth_guard, outcome_summary, latency_ms, created_at
       FROM agent_activities
       ORDER BY created_at DESC
       LIMIT $1`,
      [Math.min(Math.max(limit, 1), 100)],
    );
    return res.rows.map((r) => ({
      activityId: r.activity_id,
      agentName: r.agent_name,
      capability: r.capability,
      status: r.status,
      userAuthorized: Boolean(r.user_authorized),
      blockedByAuthGuard: Boolean(r.blocked_by_auth_guard),
      outcomeSummary:
        typeof r.outcome_summary === 'string'
          ? (JSON.parse(r.outcome_summary) as Record<string, unknown>)
          : r.outcome_summary,
      latencyMs: Number(r.latency_ms ?? 0),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  /**
   * Safety guard: agent must NEVER submit applications, alter student records,
   * or share documents without explicit user authorization.
   */
  async assertAuthorizedAction(
    capability: string,
    userAuthorized: boolean,
    syncSubjectId?: string,
    opportunityId?: string,
  ): Promise<void> {
    if (!userAuthorized) {
      await this.logActivity({
        capability,
        syncSubjectId,
        opportunityId,
        outcomeSummary: { error: 'EXPLICIT_USER_AUTHORIZATION_REQUIRED' },
        userAuthorized: false,
        blockedByAuthGuard: true,
        status: 'blocked',
        latencyMs: 0,
      });
      throw new Error(
        `AUTHORIZATION_REQUIRED: Autonomous agent blocked "${capability}" without explicit user authorization.`,
      );
    }
  }

  // Capability 1: Discover new scholarships
  async discoverNewScholarships(query = '', regionCode?: string) {
    const t0 = performance.now();
    const out = await this.discoveryAgent.discover(
      {
        scrubbedQuery: query,
        regionCode,
        deadlineFilter: 'all',
        verifiedOnly: false,
        includePendingVerification: true,
        includeExpired: false,
        limit: 450,
        aiConsentGranted: false,
      },
      {
        aiProvider: { providerId: 'deterministic_only', parseDiscoveryFilters: async () => ({ keywords: [], categories: [] }) },
        allowAiProvider: false,
        timeoutMs: 2500,
      },
    );
    await this.logActivity({
      capability: 'discover_scholarships',
      inputSummary: { query, regionCode: regionCode ?? 'ALL' },
      outcomeSummary: { matchedCount: out.result.results.length },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return out.result.results.map((r) => r.opportunity);
  }

  // Capability 2: Read and normalize official source information
  async readAndNormalizeSource(sourceId: string, rawPayload: Record<string, unknown>) {
    const t0 = performance.now();
    const source = await this.oppRepo.getSourceById(sourceId);
    if (!source) throw new Error(`Unknown data source "${sourceId}"`);
    const adapter = this.adapterRegistry.getAdapterForSource(source);
    const normalized = adapter.normalizeSourcePayload(rawPayload);
    await this.logActivity({
      capability: 'read_and_normalize_source',
      inputSummary: { sourceId, adapterId: adapter.adapterId },
      outcomeSummary: { classification: normalized.classification, missingFields: normalized.missingFields },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return { adapterId: adapter.adapterId, ...normalized };
  }

  // Capability 3: Detect expired opportunities
  async detectExpiredOpportunities(now: Date = new Date()) {
    const t0 = performance.now();
    const expiredCount = await this.oppRepo.sweepExpiredDeadlines(now);
    await this.logActivity({
      capability: 'detect_expired_opportunities',
      outcomeSummary: { expiredTransitioned: expiredCount },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return { expiredTransitioned: expiredCount };
  }

  // Capability 4: Detect duplicate scholarships
  async detectDuplicateScholarships() {
    const t0 = performance.now();
    const { items } = await this.oppRepo.listOpportunities({ limit: 400 });
    const groups = new Map<string, OpportunityDTO[]>();
    for (const opp of items) {
      const fp = computeDedupeFingerprint(opp.provider, opp.title, opp.regionCode);
      const arr = groups.get(fp) ?? [];
      arr.push(opp);
      groups.set(fp, arr);
    }
    const duplicates = Array.from(groups.entries())
      .filter(([, arr]) => arr.length > 1)
      .map(([fingerprint, arr]) => ({ fingerprint, count: arr.length, items: arr }));
    await this.logActivity({
      capability: 'detect_duplicate_scholarships',
      outcomeSummary: { duplicateGroups: duplicates.length },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return duplicates;
  }

  // Capability 5: Rule-based Portfolio Eligibility Check (Phase 5 + 6)
  async checkEligibility(
    profile: ExtractedProfileSignals,
    availableDocTypes: string[] = [],
    opts?: { syncSubjectId?: string; userAuthorized?: boolean },
  ): Promise<PortfolioEligibilitySummary> {
    const t0 = performance.now();
    const { items } = await this.oppRepo.listOpportunities({ limit: 1000 });
    const eligible: EvaluatedScholarshipMatch[] = [];
    const potentiallyEligible: EvaluatedScholarshipMatch[] = [];
    const ineligible: EvaluatedScholarshipMatch[] = [];
    const missingSet = new Set<string>();
    const details: PortfolioEligibilitySummary['details'] = [];

    for (const opp of items) {
      const ev = evaluateOpportunityEligibility(
        opp,
        profile as Record<string, unknown>,
        availableDocTypes,
      );
      ev.missingFields.forEach((f) => missingSet.add(f));
      const combinedReasons = [
        ...ev.satisfiedConditions,
        ...ev.unmetConditions,
        ...ev.unverifiedConditions,
      ];

      const matchObj: EvaluatedScholarshipMatch = {
        opportunity: opp,
        eligibilityStatus: ev.status,
        eligibilityLabel: ev.label,
        eligibilityReasons: combinedReasons.length > 0 ? combinedReasons : [ev.whyQualifies],
        missingProfileFields: ev.missingFields,
        missingDocumentTypes: ev.missingDocumentLabels,
        recommendationScore: ev.matchScore,
      };

      if (ev.status === 'eligible') eligible.push(matchObj);
      else if (ev.status === 'not_eligible') ineligible.push(matchObj);
      else potentiallyEligible.push(matchObj);

      const appUrl = opp.applicationUrl ?? opp.sourceUrl;
      details.push({
        opportunityId: opp.id,
        title: opp.title,
        status: ev.status,
        reasons: combinedReasons,
        notApplicableReasons: ev.unmetConditions,
        missingFields: ev.missingFields,
        requiredDocuments: opp.requiredDocuments.map((d) => ({
          docType: d.docType,
          label: d.label,
          mandatory: d.mandatory,
        })),
        missingDocuments: ev.missingDocumentLabels,
        financialAssistanceAdvertised: opp.benefitAmountText ?? opp.benefitSummary,
        paymentFrequency: opp.paymentFrequency ?? 'annual',
        deadlineAt: opp.deadlineAt,
        opensAt: opp.opensAt ?? null,
        renewalDeadlineAt: opp.renewalDeadlineAt ?? null,
        deadlineSource: opp.deadlineSource ?? null,
        deadlineVerifiedAt: opp.deadlineVerifiedAt ?? null,
        officialApplicationUrl: appUrl,
        notificationUrl: opp.notificationUrl ?? null,
      });

      if (opts?.userAuthorized && opts.syncSubjectId && /^[0-9a-f-]{36}$/i.test(opts.syncSubjectId)) {
        await this.db.query(
          `INSERT INTO eligibility_assessments (
             sync_subject_id, opportunity_id, eligibility_status, reasons,
             missing_fields, required_documents, official_application_url,
             satisfied_conditions, unmet_conditions, unverified_conditions,
             missing_documents, application_period_status, official_source,
             explanation_text, match_score
           ) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12, $13::jsonb, $14, $15)
           ON CONFLICT (sync_subject_id, opportunity_id)
           DO UPDATE SET
             eligibility_status = EXCLUDED.eligibility_status,
             reasons = EXCLUDED.reasons,
             missing_fields = EXCLUDED.missing_fields,
             required_documents = EXCLUDED.required_documents,
             official_application_url = EXCLUDED.official_application_url,
             satisfied_conditions = EXCLUDED.satisfied_conditions,
             unmet_conditions = EXCLUDED.unmet_conditions,
             unverified_conditions = EXCLUDED.unverified_conditions,
             missing_documents = EXCLUDED.missing_documents,
             application_period_status = EXCLUDED.application_period_status,
             official_source = EXCLUDED.official_source,
             explanation_text = COALESCE(EXCLUDED.explanation_text, eligibility_assessments.explanation_text),
             match_score = EXCLUDED.match_score,
             assessed_at = NOW()`,
          [
            opts.syncSubjectId,
            opp.id,
            ev.status,
            JSON.stringify(combinedReasons),
            JSON.stringify(ev.missingFields),
            JSON.stringify(opp.requiredDocuments),
            appUrl,
            JSON.stringify(ev.satisfiedConditions),
            JSON.stringify(ev.unmetConditions),
            JSON.stringify(ev.unverifiedConditions),
            JSON.stringify(ev.missingDocuments),
            ev.applicationPeriodStatus,
            JSON.stringify(ev.officialSource),
            ev.whyQualifies,
            ev.matchScore,
          ],
        );
      }
    }

    await this.logActivity({
      capability: 'check_eligibility',
      syncSubjectId: opts?.syncSubjectId,
      userAuthorized: Boolean(opts?.userAuthorized),
      outcomeSummary: {
        eligible: eligible.length,
        potentiallyEligible: potentiallyEligible.length,
        ineligible: ineligible.length,
      },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      eligible,
      potentiallyEligible,
      ineligible,
      missingInformation: Array.from(missingSet),
      details,
    };
  }

  // Capability 6: Explain why a student matches or doesn't match a specific scheme
  async explainStudentMatch(
    opportunityId: string,
    profile: ExtractedProfileSignals,
    availableDocTypes: string[] = [],
  ) {
    const t0 = performance.now();
    const detail = await this.oppRepo.getOpportunityDetail(opportunityId);
    if (!detail) throw new Error(`Scholarship "${opportunityId}" not found.`);
    const ev = evaluateOpportunityEligibility(
      detail.opportunity,
      profile as Record<string, unknown>,
      availableDocTypes,
    );
    const reasons = [
      ...ev.satisfiedConditions,
      ...ev.unmetConditions,
      ...ev.unverifiedConditions,
    ];
    await this.logActivity({
      capability: 'explain_student_match',
      opportunityId,
      outcomeSummary: { status: ev.status, reasonsCount: reasons.length },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return {
      opportunityId,
      title: detail.opportunity.title,
      status: ev.status,
      label: ev.label,
      whyQualifies: ev.whyQualifies,
      reasons,
      satisfiedConditions: ev.satisfiedConditions,
      unmetConditions: ev.unmetConditions,
      unverifiedConditions: ev.unverifiedConditions,
      missingFields: ev.missingFields,
      missingDocuments: ev.missingDocuments,
      applicationPeriodStatus: ev.applicationPeriodStatus,
      officialSource: ev.officialSource,
      officialUrl: ev.officialSource.applicationUrl,
    };
  }

  // Capability 7: Identify missing documents
  async identifyMissingDocuments(opportunityId: string, availableDocTypes: string[]) {
    const t0 = performance.now();
    const detail = await this.oppRepo.getOpportunityDetail(opportunityId);
    if (!detail) throw new Error(`Scholarship "${opportunityId}" not found.`);
    const avail = new Set(availableDocTypes);
    const missing = detail.opportunity.requiredDocuments.filter((d) => d.mandatory && !avail.has(d.docType));
    await this.logActivity({
      capability: 'identify_missing_documents',
      opportunityId,
      outcomeSummary: { missingCount: missing.length },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return {
      opportunityId,
      title: detail.opportunity.title,
      missingDocuments: missing,
      ready: missing.length === 0,
    };
  }

  // Capability 8: Generate personalized application checklist (requires authorization to save)
  async generatePersonalizedChecklist(
    opportunityId: string,
    profile: ExtractedProfileSignals,
    availableDocTypes: string[],
    opts: { syncSubjectId?: string; persist?: boolean; userAuthorized: boolean },
  ) {
    const t0 = performance.now();
    const detail = await this.oppRepo.getOpportunityDetail(opportunityId);
    if (!detail) throw new Error(`Scholarship "${opportunityId}" not found.`);
    const opp = detail.opportunity;
    const avail = new Set(availableDocTypes);
    const ev = evaluateFourStateEligibility(opp.eligibilityRule, profile as Record<string, unknown>, opp.regionCode);

    const checklistItems = [
      ...ev.missingFields.map((f) => ({
        stepId: `profile_${f}`,
        category: 'profile',
        label: `Confirm profile attribute: ${GUIDED_QUESTION_CATALOG[f]?.label ?? f}`,
        completed: false,
      })),
      ...opp.requiredDocuments.map((d) => ({
        stepId: `doc_${d.docType}`,
        category: 'document',
        label: `Prepare ${d.label}${d.mandatory ? ' (Mandatory)' : ' (Optional)'}`,
        completed: avail.has(d.docType),
      })),
      ...opp.steps.map((s, idx) => ({
        stepId: `portal_step_${idx + 1}`,
        category: 'portal_submission',
        label: s,
        completed: false,
      })),
    ];

    if (opts.persist) {
      await this.assertAuthorizedAction(
        'save_application_checklist',
        opts.userAuthorized,
        opts.syncSubjectId,
        opportunityId,
      );
      if (opts.syncSubjectId && /^[0-9a-f-]{36}$/i.test(opts.syncSubjectId)) {
        await this.db.query(
          `INSERT INTO application_checklists (
             sync_subject_id, opportunity_id, checklist_items, user_authorized, authorized_at
           ) VALUES ($1, $2, $3::jsonb, TRUE, NOW())
           ON CONFLICT (sync_subject_id, opportunity_id)
           DO UPDATE SET
             checklist_items = EXCLUDED.checklist_items,
             user_authorized = TRUE,
             authorized_at = NOW(),
             updated_at = NOW()`,
          [opts.syncSubjectId, opportunityId, JSON.stringify(checklistItems)],
        );
      }
    }

    await this.logActivity({
      capability: 'generate_personalized_checklist',
      syncSubjectId: opts.syncSubjectId,
      opportunityId,
      userAuthorized: opts.userAuthorized,
      outcomeSummary: { itemCount: checklistItems.length, persisted: Boolean(opts.persist) },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });

    return {
      opportunityId,
      title: opp.title,
      officialPortalUrl: opp.applicationUrl ?? opp.sourceUrl,
      checklistItems,
      persisted: Boolean(opts.persist && opts.userAuthorized),
      disclaimer: 'ANANTA AI prepares checklists only; applications must be reviewed and submitted on the official portal by the student.',
    };
  }

  // Capability 9: Track deadlines
  async trackDeadlines(syncSubjectId?: string) {
    const t0 = performance.now();
    const { items } = await this.oppRepo.listOpportunities({ limit: 400 });
    const nowMs = Date.now();
    const upcoming = items
      .filter((o) => o.deadlineAt && o.deadlineAt >= nowMs)
      .map((o) => ({
        opportunityId: o.id,
        title: o.title,
        deadlineAt: new Date(o.deadlineAt!).toISOString(),
        daysRemaining: Math.ceil((o.deadlineAt! - nowMs) / (1000 * 60 * 60 * 24)),
        officialUrl: o.applicationUrl ?? o.sourceUrl,
      }))
      .sort((a, b) => a.daysRemaining - b.daysRemaining);

    let generatedAlerts = 0;
    if (syncSubjectId && /^[0-9a-f-]{36}$/i.test(syncSubjectId)) {
      generatedAlerts = await this.notifRepo.generateDeadlineAlertsForSubject(syncSubjectId);
    }
    await this.logActivity({
      capability: 'track_deadlines',
      syncSubjectId,
      outcomeSummary: { upcomingCount: upcoming.length, generatedAlerts },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return { upcoming, generatedAlerts };
  }

  // Capability 10: Recommend next action
  async recommendNextAction(profile: ExtractedProfileSignals, availableDocTypes: string[] = []) {
    const t0 = performance.now();
    const portfolio = await this.checkEligibility(profile, availableDocTypes);
    let recommendation: { action: string; opportunityId?: string; reason: string };
    const topElig = portfolio.eligible[0];
    const topPot = portfolio.potentiallyEligible[0];

    if (topElig && topElig.missingDocumentTypes.length === 0) {
      recommendation = {
        action: `Proceed to official portal guidelines for "${topElig.opportunity.title}"`,
        opportunityId: topElig.opportunity.id,
        reason: 'All hard eligibility criteria and mandatory documents are ready.',
      };
    } else if (topElig) {
      recommendation = {
        action: `Gather missing document(s) (${topElig.missingDocumentTypes.slice(0, 2).join(', ')}) for "${topElig.opportunity.title}"`,
        opportunityId: topElig.opportunity.id,
        reason: 'You satisfy all rule criteria; preparing documents unlocks readiness.',
      };
    } else if (portfolio.missingInformation.length > 0 && topPot) {
      const nextField = portfolio.missingInformation[0]!;
      recommendation = {
        action: `Provide "${GUIDED_QUESTION_CATALOG[nextField]?.label ?? nextField}" to evaluate "${topPot.opportunity.title}"`,
        opportunityId: topPot.opportunity.id,
        reason: 'Essential non-sensitive profile data is missing; AI cannot declare eligibility until verified.',
      };
    } else {
      recommendation = {
        action: 'Broaden region or academic filters in Discover to explore newly verified schemes.',
        reason: 'No exact match found under current filters.',
      };
    }

    await this.logActivity({
      capability: 'recommend_next_action',
      outcomeSummary: recommendation,
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return recommendation;
  }

  // Capability 11 (Task 4/6): Audit official connector health & log to source_sync_logs
  async runConnectorAudit(
    source: OpportunitySource,
    options?: { performNetworkCheck?: boolean; timeoutMs?: number; maxRetries?: number },
  ) {
    const t0 = performance.now();
    const result = await this.adapterRegistry.runSyncWithAudit(source, options);
    await this.logActivity({
      capability: 'recheck_source_verification',
      inputSummary: { sourceId: source.sourceId, performNetworkCheck: Boolean(options?.performNetworkCheck) },
      outcomeSummary: {
        accessible: result.accessible,
        httpStatus: result.httpStatus,
        rateLimited: result.rateLimited,
        retryCount: result.retryCount,
      },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return result;
  }

  // Capability 12 (Task 6): Detect deadline changes and persist audit row in opportunity_change_logs
  async detectDeadlineChanges(
    opportunityId: string,
    nextDates: {
      opensAtIso?: string | null;
      deadlineAtIso?: string | null;
      renewalDeadlineAtIso?: string | null;
      deadlineSource?: string | null;
    },
  ): Promise<{ changed: boolean; previousHash: string | null; newHash: string }> {
    const t0 = performance.now();
    const existingRes = await this.db.query<{
      deadline_hash: string | null;
      opens_at: string | Date | null;
      deadline_at: string | Date | null;
      renewal_deadline_at: string | Date | null;
    }>(
      `SELECT o.deadline_hash, d.opens_at, d.deadline_at, d.renewal_deadline_at
       FROM opportunities o
       LEFT JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
       WHERE o.id = $1`,
      [opportunityId],
    );
    const prev = existingRes.rows[0];
    if (!prev) throw new Error(`Opportunity "${opportunityId}" not found for deadline change detection`);

    const prevSig = prev.deadline_hash ??
      crypto
        .createHash('sha256')
        .update(
          JSON.stringify({
            opensAtIso: prev.opens_at ? new Date(prev.opens_at).toISOString() : null,
            deadlineAtIso: prev.deadline_at ? new Date(prev.deadline_at).toISOString() : null,
            renewalDeadlineAtIso: prev.renewal_deadline_at ? new Date(prev.renewal_deadline_at).toISOString() : null,
          }),
        )
        .digest('hex')
        .slice(0, 32);

    const newSig = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          opensAtIso: nextDates.opensAtIso ?? null,
          deadlineAtIso: nextDates.deadlineAtIso ?? null,
          renewalDeadlineAtIso: nextDates.renewalDeadlineAtIso ?? null,
        }),
      )
      .digest('hex')
      .slice(0, 32);

    const changed = prevSig !== newSig;
    if (changed) {
      await this.db.query(
        `INSERT INTO opportunity_change_logs (opportunity_id, change_type, field_name, previous_value, new_value, detected_by)
         VALUES ($1, 'deadline_changed', 'deadlines', $2, $3, 'AutonomousScholarshipAgent')`,
        [
          opportunityId,
          JSON.stringify({
            hash: prevSig,
            opensAt: prev.opens_at ? new Date(prev.opens_at).toISOString() : null,
            deadlineAt: prev.deadline_at ? new Date(prev.deadline_at).toISOString() : null,
            renewalDeadlineAt: prev.renewal_deadline_at ? new Date(prev.renewal_deadline_at).toISOString() : null,
          }),
          JSON.stringify({
            hash: newSig,
            opensAt: nextDates.opensAtIso ?? null,
            deadlineAt: nextDates.deadlineAtIso ?? null,
            renewalDeadlineAt: nextDates.renewalDeadlineAtIso ?? null,
            deadlineSource: nextDates.deadlineSource ?? null,
          }),
        ],
      );
      await this.db.query(
        `UPDATE opportunities SET deadline_hash = $2, last_change_detected_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [opportunityId, newSig],
      );
    }

    await this.logActivity({
      capability: 'detect_deadline_changes',
      opportunityId,
      outcomeSummary: { changed, previousHash: prevSig, newHash: newSig },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return { changed, previousHash: prevSig, newHash: newSig };
  }

  // Capability 13 (Task 6): Detect eligibility criteria changes cleanly with change audit log
  async detectEligibilityChanges(
    opportunityId: string,
    newRule: EligibilityPredicate,
  ): Promise<{ changed: boolean; previousHash: string | null; newHash: string }> {
    const t0 = performance.now();
    const res = await this.db.query<{ eligibility_hash: string | null }>(
      `SELECT eligibility_hash FROM opportunities WHERE id = $1`,
      [opportunityId],
    );
    const prevRow = res.rows[0];
    if (!prevRow) throw new Error(`Opportunity "${opportunityId}" not found for eligibility change detection`);

    const newHash = crypto.createHash('sha256').update(JSON.stringify(newRule)).digest('hex').slice(0, 32);
    const changed = Boolean(prevRow.eligibility_hash && prevRow.eligibility_hash !== newHash);
    if (changed) {
      await this.db.query(
        `INSERT INTO opportunity_change_logs (opportunity_id, change_type, field_name, previous_value, new_value, detected_by)
         VALUES ($1, 'eligibility_changed', 'eligibility_rule', $2, $3, 'AutonomousScholarshipAgent')`,
        [opportunityId, prevRow.eligibility_hash, newHash],
      );
      await this.db.query(
        `UPDATE opportunities SET eligibility_hash = $2, last_change_detected_at = NOW(), updated_at = NOW() WHERE id = $1`,
        [opportunityId, newHash],
      );
    }

    await this.logActivity({
      capability: 'detect_eligibility_changes',
      opportunityId,
      outcomeSummary: { changed, previousHash: prevRow.eligibility_hash, newHash },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return { changed, previousHash: prevRow.eligibility_hash, newHash };
  }

  // Capability 14 (Task 6): Recheck source verification across official portals
  async recheckSourceVerification(options?: { performNetworkCheck?: boolean; sourceIds?: string[] }) {
    const t0 = performance.now();
    const allSources = await this.oppRepo.listSources();
    const targets = options?.sourceIds?.length
      ? allSources.filter((s) => options.sourceIds!.includes(s.sourceId))
      : allSources;
    const checks = [];
    for (const src of targets) {
      checks.push(
        await this.adapterRegistry.runSyncWithAudit(src, {
          performNetworkCheck: Boolean(options?.performNetworkCheck),
          timeoutMs: 4500,
        }),
      );
    }
    await this.logActivity({
      capability: 'recheck_source_verification',
      outcomeSummary: {
        checked: checks.length,
        accessible: checks.filter((c) => c.accessible).length,
      },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return checks;
  }

  // Capability 15 (Task 6): Generate comprehensive personalized opportunity report
  async generatePersonalizedReport(
    profile: ExtractedProfileSignals,
    availableDocTypes: string[] = [],
    opts?: { syncSubjectId?: string; userAuthorized?: boolean },
  ) {
    const t0 = performance.now();
    const portfolio = await this.checkEligibility(profile, availableDocTypes, opts);
    const deadlines = await this.trackDeadlines(opts?.syncSubjectId);
    const nextAction = await this.recommendNextAction(profile, availableDocTypes);

    const report = {
      generatedAt: new Date().toISOString(),
      eligibleCount: portfolio.eligible.length,
      potentiallyEligibleCount: portfolio.potentiallyEligible.length,
      ineligibleCount: portfolio.ineligible.length,
      missingProfileFields: portfolio.missingInformation,
      topEligible: portfolio.details.filter((d) => d.status === 'eligible').slice(0, 12),
      topPotentiallyEligible: portfolio.details
        .filter((d) => d.status === 'possibly_eligible' || d.status === 'more_information_required')
        .slice(0, 12),
      notApplicableSample: portfolio.details.filter((d) => d.status === 'not_eligible').slice(0, 8),
      urgentDeadlines: deadlines.upcoming.slice(0, 10),
      nextBestAction: nextAction,
    };

    await this.logActivity({
      capability: 'generate_personalized_report',
      syncSubjectId: opts?.syncSubjectId,
      outcomeSummary: {
        eligibleCount: report.eligibleCount,
        potentiallyEligibleCount: report.potentiallyEligibleCount,
        urgentDeadlines: report.urgentDeadlines.length,
      },
      status: 'completed',
      latencyMs: performance.now() - t0,
    });
    return report;
  }

  buildGuidedQuestions(missingFields: string[], locale: 'en' | 'ta'): GuidedProfileQuestion[] {
    const priorityOrder = [
      'educationLevel',
      'courseType',
      'regionCode',
      'annualHouseholdIncomeInr',
      'gender',
      'academicScorePercent',
      'attendedGovtSchool',
      'hasDisabilityCertificate',
      'isOrphanOrDefenseWard',
    ];
    const sorted = Array.from(new Set(missingFields)).sort(
      (a, b) =>
        (priorityOrder.indexOf(a) === -1 ? 99 : priorityOrder.indexOf(a)) -
        (priorityOrder.indexOf(b) === -1 ? 99 : priorityOrder.indexOf(b)),
    );

    const questions: GuidedProfileQuestion[] = [];
    for (const key of sorted.slice(0, 2)) {
      const def = GUIDED_QUESTION_CATALOG[key];
      if (!def) continue;
      questions.push({
        key,
        label: def.label,
        question: locale === 'ta' ? def.ta : def.en,
        valueType: def.valueType,
        options: def.options,
        placeholder: def.placeholder,
      });
    }
    return questions;
  }

  async discoverAndGuide(input: {
    message: string;
    language: 'en' | 'ta';
    aiConsentGranted: boolean;
    storedProfile: Record<string, unknown>;
    availableDocTypes: string[];
    activeOpportunityId?: string;
    syncSubjectId?: string | null;
    aiProvider: AiModelProvider;
    allowAiProvider: boolean;
    timeoutMs: number;
  }): Promise<{
    reply: string;
    extractedSignals: ExtractedProfileSignals;
    matchedOpportunities: EvaluatedScholarshipMatch[];
    missingProfilePromptFields: string[];
    guidedQuestions: GuidedProfileQuestion[];
    citations: string[];
  }> {
    const extractedSignals = extractStudentProfileFromNL(input.message);
    const mergedProfile: Record<string, unknown> = {
      ...input.storedProfile,
      ...Object.fromEntries(
        Object.entries(extractedSignals).filter(([, v]) => v !== undefined && v !== null),
      ),
    };

    const msgLower = input.message.toLowerCase();
    const sections: string[] = [];
    const citations: string[] = [];

    const wantsStats =
      /\b(beneficiar|amount released|crore|disburs|rajya sabha|2021-22|2022-23|2023-24|statistic|historical|data\.gov\.in)\b/i.test(
        msgLower,
      );
    const wantsEligibilityCheck =
      /\b(check|whether|can i apply|am i eligible|qualif|eligible for|eligibility)\b/i.test(msgLower);
    const wantsMissingDocs =
      /\b(missing|which doc|documents?|certificate|checklist)\b/i.test(msgLower);
    const wantsPrepHelp =
      /\b(help me prepare|prepare my application|personal statement|scholarship essay|statement of purpose|financial need|career goals?|achievement summary|draft|form answer|fill)\b/i.test(
        msgLower,
      );
    const wantsNoFee =
      /\b(without\s+(any\s+)?(application\s+)?fees?|no\s+(application\s+)?fees?|free\s+(to\s+)?apply|zero\s+fee)\b/i.test(
        msgLower,
      );
    const wantsSavedStatus =
      /\b(saved\s+application|continue\s+(my\s+)?(saved\s+)?application|application\s+status|my\s+applications?|track(er)?\s+status)\b/i.test(
        msgLower,
      );
    const wantsProcessGuide =
      /\b(guide me|official application process|application process|how to apply|step|procedure|nsp|otr|apaar|e-?district)\b/i.test(
        msgLower,
      );

    if (wantsSavedStatus) {
      if (input.syncSubjectId && /^[0-9a-f-]{36}$/i.test(input.syncSubjectId)) {
        const savedApps = await this.db.query<{
          application_id: string;
          opportunity_id: string;
          portal_status: PortalStatus;
          stage: string;
          confirmed_by_provider: boolean | null;
          receipt_reference: string | null;
          portal_name: string | null;
          official_deadline_at: string | Date | null;
          title: string | null;
          application_url: string | null;
        }>(
          `SELECT ua.application_id, ua.opportunity_id, ua.portal_status, ua.stage,
                  ua.confirmed_by_provider, ua.receipt_reference, ua.portal_name,
                  ua.official_deadline_at, o.title, o.application_url
           FROM user_applications ua
           LEFT JOIN opportunities o ON o.id = ua.opportunity_id
           WHERE ua.sync_subject_id = $1::uuid
           ORDER BY ua.client_updated_at DESC
           LIMIT 8`,
          [input.syncSubjectId],
        );
        if (savedApps.rows.length > 0) {
          const lines = savedApps.rows.map((row, idx) => {
            const canonical = toCanonicalApplicationStatus(
              row.portal_status,
              Boolean(row.confirmed_by_provider),
            );
            const url = row.application_url ?? 'https://scholarships.gov.in';
            citations.push(url);
            return `${idx + 1}. **${row.title ?? row.opportunity_id}** — Status: **${canonical}** (\`${row.portal_status}\`, stage: \`${row.stage}\`)${row.receipt_reference ? ` • Receipt: \`${row.receipt_reference}\`` : ''} • Portal: ${url}`;
          });
          sections.push(
            input.language === 'ta'
              ? `**உங்கள் சேமிக்கப்பட்ட விண்ணப்ப நிலை:**\n${lines.join('\n')}`
              : `**Your Saved & Tracked Applications:**\n${lines.join('\n')}\n_Open "Prepare Application" on any match to continue editing drafts or record an official portal receipt._`,
          );
        } else {
          sections.push(
            input.language === 'ta'
              ? '**உங்கள் சேமிக்கப்பட்ட விண்ணப்ப நிலை:** இன்னும் சேமிக்கப்பட்ட விண்ணப்பங்கள் இல்லை. முதலில் ஒரு உதவித்தொகையைத் தேர்ந்தெடுத்து "Save Application in Progress" என்பதைக் கிளிக் செய்யவும்.'
              : '**Your Saved & Tracked Applications:** No persisted applications found for your account yet. Select any match below and click **Prepare Application** -> **Save Application in Progress** to begin.',
          );
        }
      } else {
        sections.push(
          input.language === 'ta'
            ? '**உங்கள் சேமிக்கப்பட்ட விண்ணப்ப நிலை:** உங்கள் விண்ணப்ப நிலையைப் பார்க்க உள்நுழையவும்.'
            : '**Your Saved & Tracked Applications:** Sign in with your student session so ANANTA AI can load your persisted application drafts and submission receipts.',
        );
      }
    }

    if (wantsStats) {
      const statsRes = await this.eduStatsAgent.answerQuestion(input.message);
      if (statsRes.answered) {
        sections.push(
          input.language === 'ta'
            ? `**வரலாற்று அரசுப் புள்ளிவிவரம் (data.gov.in):**\n${statsRes.answer}\n_${statsRes.disclaimer}_`
            : `**Verified Historical Statistics (data.gov.in):**\n${statsRes.answer}\n_${statsRes.disclaimer}_`,
        );
        for (const c of statsRes.citations) citations.push(c.officialDatasetUrl);
      }
    }

    // Resolve explicitly referenced or named scholarship if activeOpportunityId or title hint is present
    let focusedOpp: OpportunityDTO | null = null;
    if (input.activeOpportunityId && /^[0-9a-f-]{36}$/i.test(input.activeOpportunityId)) {
      const detail = await this.oppRepo.getOpportunityDetail(input.activeOpportunityId);
      focusedOpp = detail?.opportunity ?? null;
    }

    // Fetch verified catalog cleanly so profile-based NL discovery, eligibility, docs & steps use actual DB records
    const discoveryOutcome = await this.discoveryAgent.discover(
      {
        scrubbedQuery: input.message,
        regionCode: typeof mergedProfile.regionCode === 'string' ? mergedProfile.regionCode : undefined,
        deadlineFilter: 'all',
        includePendingVerification: true,
        includeExpired: false,
        limit: 16,
        aiConsentGranted: input.aiConsentGranted,
      },
      {
        aiProvider: input.aiProvider,
        allowAiProvider: input.allowAiProvider,
        timeoutMs: input.timeoutMs,
      },
    );

    const candidateResults = [...discoveryOutcome.result.results];
    if (candidateResults.length < 40) {
      const fullCatalog = await this.discoveryAgent.discover(
        {
          scrubbedQuery: '',
          deadlineFilter: 'all',
          includePendingVerification: true,
          includeExpired: false,
          limit: 450,
          aiConsentGranted: false,
        },
        {
          aiProvider: input.aiProvider,
          allowAiProvider: false,
          timeoutMs: 1500,
        },
      );
      const seen = new Set(candidateResults.map((r) => r.opportunity.id));
      for (const extra of fullCatalog.result.results) {
        if (!seen.has(extra.opportunity.id)) {
          candidateResults.push(extra);
        }
      }
    }

    if (!focusedOpp) {
      const msgTokens = msgLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 4 && !new Set(['scholarship', 'check', 'apply', 'whether', 'prepare', 'application', 'document', 'missing', 'guide', 'process', 'official']).has(t));
      if (msgTokens.length > 0) {
        let bestTitleScore = 0;
        for (const item of candidateResults) {
          const titleLower = item.opportunity.title.toLowerCase();
          const score = msgTokens.filter((tok) => titleLower.includes(tok)).length;
          if (score >= 2 && score > bestTitleScore) {
            bestTitleScore = score;
            focusedOpp = item.opportunity;
          }
        }
      }
    }

    const statusWeight: Record<Stage5EligibilityStatus, number> = {
      eligible: 110,
      possibly_eligible: 75,
      more_information_required: 55,
      eligibility_cannot_be_verified: 15,
      not_eligible: -50,
    };

    const missingPromptFields = new Set<string>();
    const evaluatedMatches: EvaluatedScholarshipMatch[] = candidateResults
      .map((item) => {
        const opp = item.opportunity;
        const ev = evaluateOpportunityEligibility(opp, mergedProfile, input.availableDocTypes);
        for (const f of ev.missingFields) missingPromptFields.add(f);

        const missingDocs = ev.missingDocuments.map((d) => d.label);

        let recScore = statusWeight[ev.status] + (item.matchScore ?? 0) * 10;
        if (opp.regionCode === mergedProfile.regionCode) recScore += 22;
        if (
          typeof mergedProfile.courseType === 'string' &&
          (opp.courseTypes ?? []).includes(mergedProfile.courseType)
        ) {
          recScore += 18;
        }
        if (wantsNoFee) {
          const text = `${opp.summary ?? ''} ${opp.benefitSummary ?? ''} ${(opp.steps ?? []).join(' ')}`.toLowerCase();
          const mentionsPaidFee =
            /\bapplication\s+fee\b/.test(text) && !/\b(no|zero|nil|free)\s+(application\s+)?fee\b/.test(text);
          if (opp.sector === 'government' && !mentionsPaidFee) recScore += 25;
          if (mentionsPaidFee) recScore -= 120;
        }
        if (missingDocs.length === 0) recScore += 10;

        const reasons = [
          ...ev.satisfiedConditions.slice(0, 3),
          ...(ev.status === 'not_eligible'
            ? ev.unmetConditions.slice(0, 2)
            : ev.unverifiedConditions.slice(0, 2)),
        ];
        if (reasons.length === 0) reasons.push(ev.whyQualifies);

        citations.push(opp.applicationUrl ?? opp.sourceUrl);
        return {
          opportunity: opp,
          eligibilityStatus: ev.status,
          eligibilityLabel: ev.label,
          eligibilityReasons: reasons,
          missingProfileFields: ev.missingFields,
          missingDocumentTypes: missingDocs,
          recommendationScore: Number(recScore.toFixed(2)),
        };
      })
      .sort((a, b) => b.recommendationScore - a.recommendationScore);

    const primaryOpp = focusedOpp ?? evaluatedMatches[0]?.opportunity ?? null;

    if (wantsEligibilityCheck && focusedOpp) {
      const ev = evaluateOpportunityEligibility(focusedOpp, mergedProfile, input.availableDocTypes);
      const portalUrl = ev.officialSource.applicationUrl;
      citations.unshift(ev.officialSource.sourceUrl, portalUrl);
      sections.push(
        [
          `**Eligibility Assessment — ${focusedOpp.title}**`,
          `• Deterministic Verdict: **${ev.label}** (${ev.whyQualifies})`,
          ev.satisfiedConditions.length > 0
            ? `• Conditions Satisfied: ${ev.satisfiedConditions.join('; ')}`
            : null,
          ev.unmetConditions.length > 0
            ? `• Blocking Reasons: ${ev.unmetConditions.join('; ')}`
            : null,
          ev.unverifiedConditions.length > 0
            ? `• Unverified / Missing Details: ${ev.unverifiedConditions.join('; ')}`
            : null,
          `• Missing Documents: ${ev.missingDocumentLabels.length > 0 ? ev.missingDocumentLabels.join(', ') : 'None (completeness check only; portal verifies originals)'}`,
          `• Official Rules & Portal: ${ev.officialSource.sourceUrl}`,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    }

    if (wantsMissingDocs) {
      const targetList = focusedOpp
        ? [focusedOpp]
        : evaluatedMatches.filter((m) => m.eligibilityStatus !== 'not_eligible').slice(0, 3).map((m) => m.opportunity);
      const docLines = targetList.map((opp) => {
        const ev = evaluateOpportunityEligibility(opp, mergedProfile, input.availableDocTypes);
        const readyCount = opp.requiredDocuments.filter(
          (d) => !ev.missingDocuments.some((m) => m.docType === d.docType),
        ).length;
        return `• **${opp.title}** (${readyCount}/${opp.requiredDocuments.length} ready): ${
          ev.missingDocumentLabels.length > 0
            ? `Missing — ${ev.missingDocumentLabels.join(', ')}`
            : 'All listed mandatory documents present locally'
        }`;
      });
      sections.push(
        `**Document Completeness Check** _(checks uploaded document types locally; official government verification happens on the official portal)_:\n${
          docLines.join('\n') || '• No target scholarship selected yet.'
        }`,
      );
    }

    if (wantsPrepHelp && primaryOpp) {
      const ev = evaluateOpportunityEligibility(primaryOpp, mergedProfile, input.availableDocTypes);
      const portalCap = getPortalIntegrationCapability(
        primaryOpp.provenance?.connectorId,
        primaryOpp.applicationUrl ?? primaryOpp.sourceUrl,
      );
      citations.unshift(primaryOpp.applicationUrl ?? primaryOpp.sourceUrl);
      sections.push(
        [
          `**Application Preparation Brief — ${primaryOpp.title}**`,
          `• Official Portal: ${portalCap.officialUrl} (${portalCap.authorizedApiAvailable ? 'Official API' : 'Guided Official Portal — Manual Student Submission'})`,
          `• Eligibility Check: **${ev.label}**`,
          `• Pre-fillable Profile Values: State=${String(mergedProfile.regionCode ?? 'Not set')}, Level=${String(mergedProfile.educationLevel ?? 'Not set')}, Course=${String(mergedProfile.courseType ?? 'Not set')}`,
          ev.missingDocumentLabels.length > 0
            ? `• Documents Needed Before Applying: ${ev.missingDocumentLabels.join(', ')}`
            : '• All mandatory document slots have matching files in your Vault.',
          `• Required Steps:\n  ${primaryOpp.steps.map((s, i) => `${i + 1}. ${s}`).join('\n  ')}`,
          `• Transparency Note: ANANTA AI helps draft answers and verify completeness, but never submits without your confirmation or bypasses ${portalCap.portalName} login/OTP/CAPTCHA.`,
        ].join('\n'),
      );
    }

    if (wantsProcessGuide) {
      const targetOpp = primaryOpp;
      const portalCap = getPortalIntegrationCapability(
        targetOpp?.provenance?.connectorId,
        targetOpp?.applicationUrl ?? targetOpp?.sourceUrl ?? 'https://scholarships.gov.in',
      );
      citations.push(portalCap.officialUrl);
      const customSteps =
        targetOpp && targetOpp.steps.length > 0
          ? targetOpp.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
          : '1. Complete portal registration -> 2. Select scheme -> 3. Enter academic & income details -> 4. Upload documents -> 5. Submit and record Application ID.';
      sections.push(
        input.language === 'ta'
          ? `**அதிகாரப்பூர்வ விண்ணப்ப வழிகாட்டி (${portalCap.portalName} — ${portalCap.officialUrl}):**\n• உள்நுழைவு முறைகள்: ${portalCap.loginMethods.join(', ')}.\n• பாதுகாப்பு: ANANTA AI ஒருபோதும் OTP அல்லது கடவுச்சொல்லைக் கேட்காது.\n• படிகள்:\n${customSteps}`
          : `**Official Application Process Guide (${portalCap.portalName} — ${portalCap.officialUrl}):**\n• Login methods: ${portalCap.loginMethods.join(', ')}.\n• Integration Capability: ${portalCap.honestDisclosure}\n• Security guarantee: ANANTA AI never collects OTPs, passwords, or Aadhaar PINs.\n• Verified Portal Steps:\n${customSteps}`,
      );
    }

    const topVisible = evaluatedMatches.slice(0, 6);
    if (wantsNoFee && topVisible.length > 0) {
      sections.push(
        input.language === 'ta'
          ? '**விண்ணப்பக் கட்டணமில்லா முன்னுரிமை:** அதிகாரப்பூர்வ அரசு மற்றும் CSR போர்ட்டல்களில் நேரடி விண்ணப்பக் கட்டணம் இல்லாத திட்டங்களுக்கு முன்னுரிமை அளிக்கப்பட்டுள்ளது.'
          : '**Zero-Application-Fee Prioritization:** Ranked official government and verified zero-fee portals first (verify final portal notices directly before applying).',
      );
    }
    if (topVisible.length > 0 && !wantsEligibilityCheck) {
      const summaryLines = topVisible.map((m, idx) => {
        const reasonPreview = m.eligibilityReasons[0] ?? 'Check official criteria';
        const url = m.opportunity.applicationUrl ?? m.opportunity.sourceUrl;
        return `${idx + 1}. **${m.opportunity.title}** (${m.opportunity.provider}) — ${m.opportunity.benefitAmountText ?? m.opportunity.benefitSummary}\n   Status: **${m.eligibilityLabel}** — ${reasonPreview}\n   Official Portal: ${url}`;
      });
      sections.push(
        input.language === 'ta'
          ? `**தனிப்பயனாக்கப்பட்ட உதவித்தொகை பரிந்துரைகள் & தகுதி மதிப்பீடு:**\n${summaryLines.join('\n')}`
          : `**Personalised Scholarship Matches & Eligibility Breakdown:**\n${summaryLines.join('\n')}`,
      );
    }

    const detectedKeys = Object.keys(extractedSignals);
    if (detectedKeys.length > 0) {
      sections.unshift(
        input.language === 'ta'
          ? `**உங்கள் கேள்வியிலிருந்து கண்டறியப்பட்ட விவரங்கள்:** ${detectedKeys.join(', ')}`
          : `**Understood from your message:** ${detectedKeys
              .map((k) => `${GUIDED_QUESTION_CATALOG[k]?.label ?? k}: ${String((extractedSignals as Record<string, unknown>)[k])}`)
              .join(' • ')}`,
      );
    }

    const guidedQuestions = this.buildGuidedQuestions(Array.from(missingPromptFields), input.language);
    if (guidedQuestions.length > 0) {
      sections.push(
        input.language === 'ta'
          ? `**தகுதியை உறுதிப்படுத்த கீழ்க்காணும் தகவலை உள்ளிடவும்:** ${guidedQuestions.map((q) => q.question).join(' / ')}`
          : `**To refine your exact eligibility:** ${guidedQuestions[0]!.question}`,
      );
    }

    return {
      reply: sections.join('\n\n'),
      extractedSignals,
      matchedOpportunities: topVisible,
      missingProfilePromptFields: Array.from(missingPromptFields),
      guidedQuestions,
      citations: Array.from(new Set(citations)),
    };
  }
}
