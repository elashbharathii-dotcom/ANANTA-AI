import { Type, type FunctionDeclaration } from '@google/genai';
import { z } from 'zod';
import {
  evaluateFourStateEligibility,
  type FourStateEligibilityStatus,
} from '../agents/autonomousScholarshipAgent.js';
import { EducationStatisticsIntelligenceAgent } from '../agents/educationStatisticsAgent.js';
import { OpportunityDiscoveryAgent } from '../agents/opportunityDiscoveryAgent.js';
import type { SqlDatabase } from '../db/database.js';
import {
  toCanonicalApplicationStatus,
  type PortalStatus,
} from '../repositories/applicationRepository.js';
import { NotificationAndChatRepository } from '../repositories/notificationAndChatRepository.js';
import { OpportunityRepository } from '../repositories/opportunityRepository.js';
import { assertSafeAllowlistedHttpsUrl } from '../security/ssrfGuard.js';

export interface DomainModuleDescriptor {
  domainId:
    | 'education_scholarships'
    | 'government_welfare'
    | 'public_services'
    | 'accessibility_assistance'
    | 'emergency_navigation'
    | 'healthcare_navigation';
  title: string;
  active: boolean;
  safetyPolicy: string;
}

export const UNIVERSAL_DOMAIN_MODULES: readonly DomainModuleDescriptor[] = [
  {
    domainId: 'education_scholarships',
    title: 'Education & Scholarships',
    active: true,
    safetyPolicy: 'Deterministic eligibility matching against verified government & foundation rules.',
  },
  {
    domainId: 'government_welfare',
    title: 'Government Welfare Schemes',
    active: true,
    safetyPolicy: 'Verified central/state portal linkage with zero-PII draft preparation.',
  },
  {
    domainId: 'public_services',
    title: 'Public Services Navigation',
    active: true,
    safetyPolicy: 'Guides users to official NIC / state civic portals without credential collection.',
  },
  {
    domainId: 'accessibility_assistance',
    title: 'Accessibility & Disability Support',
    active: true,
    safetyPolicy: 'Supports UDID / AICTE Saksham verification with strict sensitive-data minimization.',
  },
  {
    domainId: 'emergency_navigation',
    title: 'Emergency Information Navigation',
    active: true,
    safetyPolicy: 'Directs users immediately to official national helplines (112, NDMA) without delay.',
  },
  {
    domainId: 'healthcare_navigation',
    title: 'Healthcare Scheme Navigation',
    active: true,
    safetyPolicy:
      'Navigation to verified public health schemes (e.g., AB-PMJAY) only. Never diagnoses or substitutes qualified clinicians.',
  },
] as const;

export const GEMINI_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'searchScholarships',
    description: 'Search officially verified scholarships in the ANANTA database by query, state/region code, sector, gender, course, or max income.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Plain keywords e.g. Pragati, Tamil Nadu, diploma' },
        regionCode: { type: Type.STRING, description: 'Region code e.g. IN, IN-TN, IN-AS' },
        gender: { type: Type.STRING, description: 'female, male, other, or all' },
        courseType: { type: Type.STRING, description: 'engineering, diploma, undergraduate, etc.' },
        maxFamilyIncomeInr: { type: Type.NUMBER, description: 'Annual household income in INR' },
        noApplicationFee: {
          type: Type.BOOLEAN,
          description: 'When true, prioritize zero-application-fee government & CSR scholarships.',
        },
      },
    },
  },
  {
    name: 'getScholarshipDetails',
    description: 'Retrieve complete verified rules, benefits, official portal URL, and audit trail for a specific scholarship UUID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING, description: 'UUID of the opportunity record' },
      },
      required: ['opportunityId'],
    },
  },
  {
    name: 'verifyScholarshipSource',
    description: 'Check official domain allowlist, reliability status, and portal permissions for an opportunity source.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
      },
      required: ['opportunityId'],
    },
  },
  {
    name: 'checkEligibility',
    description: 'Evaluate 4-state eligibility (Eligible, Possibly eligible, More information required, Not eligible) using deterministic rules and student attributes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
        profile: {
          type: Type.OBJECT,
          description: 'Student eligibility fields such as gender, regionCode, educationLevel, courseType, annualHouseholdIncomeInr, academicScorePercent, hasDisabilityCertificate, attendedGovtSchool',
        },
      },
      required: ['opportunityId'],
    },
  },
  {
    name: 'compareEligibilityRequirements',
    description: 'Compare eligibility outcomes side-by-side across up to 4 verified scholarship UUIDs.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        profile: { type: Type.OBJECT },
      },
      required: ['opportunityIds'],
    },
  },
  {
    name: 'identifyMissingDocuments',
    description: 'Compare mandatory scholarship documents against the student consented available document types.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
        availableDocTypes: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['opportunityId'],
    },
  },
  {
    name: 'generateApplicationChecklist',
    description: 'Generate an official step-by-step preparation checklist for a verified scholarship.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
      },
      required: ['opportunityId'],
    },
  },
  {
    name: 'saveScholarship',
    description: 'Save a verified scholarship to the user shortlist (requires explicit user confirmation).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
      },
      required: ['opportunityId'],
    },
  },
  {
    name: 'getUpcomingDeadlines',
    description: 'Fetch active upcoming scholarship deadlines and renewal cycles from the database.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        withinDays: { type: Type.NUMBER },
      },
    },
  },
  {
    name: 'createReminder',
    description: 'Create a deduplicated in-app notification reminder (requires explicit user confirmation).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
        title: { type: Type.STRING },
        message: { type: Type.STRING },
      },
      required: ['title', 'message'],
    },
  },
  {
    name: 'updateApplicationProgress',
    description:
      'Update user pre-submission application preparation stage (requires explicit user confirmation; never marks submitted without portal receipt evidence).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        opportunityId: { type: Type.STRING },
        stage: {
          type: Type.STRING,
          description:
            'discovered | eligibility_evaluated | document_gap_check | gathering_documents | ready_to_apply | in_progress',
        },
      },
      required: ['opportunityId', 'stage'],
    },
  },
  {
    name: 'getSavedApplications',
    description: 'Read the signed-in student saved bookmarks and persisted in-progress/submitted scholarship applications.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: { type: Type.NUMBER, description: 'Max number of tracked applications/bookmarks to return (default 10)' },
      },
    },
  },
  {
    name: 'searchOfficialGovernmentSchemes',
    description: 'Search central/state government schemes and grounded data.gov.in historical education statistics.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING },
        regionCode: { type: Type.STRING },
      },
    },
  },
];

const CONSEQUENTIAL_TOOLS = new Set([
  'saveScholarship',
  'createReminder',
  'updateApplicationProgress',
]);

export interface ToolExecutionOutcome {
  toolName: string;
  executed: boolean;
  confirmationRequired: boolean;
  result: Record<string, unknown>;
}

export class UniversalToolRegistry {
  private readonly repo: OpportunityRepository;
  private readonly discovery: OpportunityDiscoveryAgent;
  private readonly eduStats: EducationStatisticsIntelligenceAgent;
  private readonly notifRepo: NotificationAndChatRepository;

  constructor(private readonly db: SqlDatabase) {
    this.repo = new OpportunityRepository(db);
    this.discovery = new OpportunityDiscoveryAgent(db);
    this.eduStats = new EducationStatisticsIntelligenceAgent(db);
    this.notifRepo = new NotificationAndChatRepository(db);
  }

  async execute(input: {
    toolName: string;
    args: Record<string, unknown>;
    syncSubjectId: string;
    userConfirmed: boolean;
    sessionId?: string;
    fallbackProfile?: Record<string, unknown>;
    availableDocTypes?: string[];
  }): Promise<ToolExecutionOutcome> {
    const isConsequential = CONSEQUENTIAL_TOOLS.has(input.toolName);
    if (isConsequential && !input.userConfirmed) {
      const pending: ToolExecutionOutcome = {
        toolName: input.toolName,
        executed: false,
        confirmationRequired: true,
        result: {
          status: 'awaiting_user_confirmation',
          message: `Action "${input.toolName}" modifies user records and requires explicit confirmation before execution.`,
        },
      };
      await this.recordExecution(input.sessionId, input.toolName, input.args, true, false, 'awaiting_confirmation', pending.result);
      return pending;
    }

    let result: Record<string, unknown>;
    let status: 'executed' | 'failed' = 'executed';

    try {
      switch (input.toolName) {
        case 'searchScholarships': {
          const parsed = z
            .object({
              query: z.string().max(300).default(''),
              regionCode: z.string().max(32).optional(),
              gender: z.enum(['all', 'female', 'male', 'other']).optional(),
              courseType: z.string().max(64).optional(),
              maxFamilyIncomeInr: z.number().nonnegative().optional(),
              noApplicationFee: z.boolean().optional(),
            })
            .parse(input.args);

          const res = await this.discovery.discover(
            {
              scrubbedQuery: parsed.query,
              regionCode: parsed.regionCode,
              gender: parsed.gender,
              courseType: parsed.courseType,
              maxFamilyIncomeInr: parsed.maxFamilyIncomeInr,
              deadlineFilter: 'all',
              includePendingVerification: true,
              includeExpired: false,
              limit: parsed.noApplicationFee ? 16 : 8,
              aiConsentGranted: false,
            },
            { aiProvider: { providerId: 'deterministic_only', parseDiscoveryFilters: async () => ({ keywords: [], categories: [] }) }, allowAiProvider: false, timeoutMs: 2000 },
          );
          const filteredResults = parsed.noApplicationFee
            ? res.result.results
                .filter((r) => {
                  const text = `${r.opportunity.summary ?? ''} ${r.opportunity.benefitSummary ?? ''} ${(r.opportunity.steps ?? []).join(' ')}`.toLowerCase();
                  const mentionsPaidFee =
                    /\bapplication\s+fee\b/.test(text) && !/\b(no|zero|nil|free)\s+(application\s+)?fee\b/.test(text);
                  return !mentionsPaidFee;
                })
                .sort((a, b) => {
                  const aGov = a.opportunity.sector === 'government' ? 1 : 0;
                  const bGov = b.opportunity.sector === 'government' ? 1 : 0;
                  return bGov - aGov;
                })
                .slice(0, 8)
            : res.result.results.slice(0, 8);
          result = {
            count: filteredResults.length,
            noApplicationFeeApplied: Boolean(parsed.noApplicationFee),
            items: filteredResults.map((r) => ({
              id: r.opportunity.id,
              title: r.opportunity.title,
              provider: r.opportunity.provider,
              sector: r.opportunity.sector ?? 'government',
              benefitAmountText: r.opportunity.benefitAmountText,
              regionCode: r.opportunity.regionCode,
              verificationStatus: r.opportunity.verificationStatus,
              applicationUrl: r.opportunity.applicationUrl ?? r.opportunity.sourceUrl,
            })),
          };
          break;
        }

        case 'getScholarshipDetails': {
          const { opportunityId } = z.object({ opportunityId: z.string().uuid() }).parse(input.args);
          const detail = await this.repo.getOpportunityDetail(opportunityId);
          if (!detail) throw new Error('Scholarship record not found');
          result = {
            opportunity: detail.opportunity,
            verificationHistoryCount: detail.verificationHistory.length,
          };
          break;
        }

        case 'verifyScholarshipSource': {
          const { opportunityId } = z.object({ opportunityId: z.string().uuid() }).parse(input.args);
          const detail = await this.repo.getOpportunityDetail(opportunityId);
          if (!detail) throw new Error('Opportunity not found');
          const rowRes = await this.db.query<{ source_id: string }>(
            'SELECT source_id FROM opportunities WHERE id = $1',
            [opportunityId],
          );
          const sourceId = rowRes.rows[0]?.source_id;
          const source = sourceId ? await this.repo.getSourceById(sourceId) : null;
          let domainAllowlisted = false;
          if (source) {
            try {
              assertSafeAllowlistedHttpsUrl(detail.opportunity.sourceUrl, source.allowedDomains);
              domainAllowlisted = true;
            } catch {
              domainAllowlisted = false;
            }
          }
          result = {
            opportunityId,
            verificationStatus: detail.opportunity.verificationStatus,
            sourceOrganisation: source?.organisationName ?? detail.opportunity.provider,
            sourceReliabilityStatus: source?.sourceReliabilityStatus ?? 'unknown',
            domainAllowlisted,
            officialUrl: detail.opportunity.sourceUrl,
            auditEntries: detail.verificationHistory.length,
          };
          break;
        }

        case 'checkEligibility': {
          const parsed = z
            .object({
              opportunityId: z.string().uuid(),
              profile: z.record(z.string(), z.unknown()).optional(),
            })
            .parse(input.args);
          const detail = await this.repo.getOpportunityDetail(parsed.opportunityId);
          if (!detail) throw new Error('Opportunity not found');
          const mergedProfile = { ...(input.fallbackProfile ?? {}), ...(parsed.profile ?? {}) };
          const ev = evaluateFourStateEligibility(
            detail.opportunity.eligibilityRule,
            mergedProfile,
            detail.opportunity.regionCode,
          );
          result = {
            opportunityId: parsed.opportunityId,
            title: detail.opportunity.title,
            eligibilityStatus: ev.status,
            eligibilityLabel: ev.label,
            reasons: ev.reasons,
            missingFields: ev.missingFields,
          };
          break;
        }

        case 'compareEligibilityRequirements': {
          const parsed = z
            .object({
              opportunityIds: z.array(z.string().uuid()).min(1).max(4),
              profile: z.record(z.string(), z.unknown()).optional(),
            })
            .parse(input.args);
          const mergedProfile = { ...(input.fallbackProfile ?? {}), ...(parsed.profile ?? {}) };
          const items = await this.repo.hydrateOpportunityRows(parsed.opportunityIds);
          result = {
            comparisons: items.map((opp) => {
              const ev = evaluateFourStateEligibility(opp.eligibilityRule, mergedProfile, opp.regionCode);
              return {
                id: opp.id,
                title: opp.title,
                benefit: opp.benefitAmountText ?? opp.benefitSummary,
                status: ev.status,
                label: ev.label,
                reasons: ev.reasons,
                missingFields: ev.missingFields,
              };
            }),
          };
          break;
        }

        case 'identifyMissingDocuments': {
          const parsed = z
            .object({
              opportunityId: z.string().uuid(),
              availableDocTypes: z.array(z.string()).optional(),
            })
            .parse(input.args);
          const detail = await this.repo.getOpportunityDetail(parsed.opportunityId);
          if (!detail) throw new Error('Opportunity not found');
          const avail = new Set(parsed.availableDocTypes ?? input.availableDocTypes ?? []);
          const mandatoryDocs = detail.opportunity.requiredDocuments.filter((d) => d.mandatory);
          const missing = mandatoryDocs.filter((d) => !avail.has(d.docType));
          result = {
            opportunityId: parsed.opportunityId,
            title: detail.opportunity.title,
            totalMandatory: mandatoryDocs.length,
            missingCount: missing.length,
            missingDocuments: missing.map((d) => ({ docType: d.docType, label: d.label })),
            ready: missing.length === 0,
          };
          break;
        }

        case 'generateApplicationChecklist': {
          const { opportunityId } = z.object({ opportunityId: z.string().uuid() }).parse(input.args);
          const detail = await this.repo.getOpportunityDetail(opportunityId);
          if (!detail) throw new Error('Opportunity not found');
          const opp = detail.opportunity;
          result = {
            opportunityId,
            title: opp.title,
            portalUrl: opp.applicationUrl ?? opp.sourceUrl,
            integrationMode: opp.integrationMode ?? 'guided_portal',
            requiredDocuments: opp.requiredDocuments.map((d) => d.label),
            steps: opp.steps,
            securityNotice: 'ANANTA AI never collects NSP passwords, OTPs, or Aadhaar PINs.',
          };
          break;
        }

        case 'saveScholarship': {
          const { opportunityId } = z.object({ opportunityId: z.string().uuid() }).parse(input.args);
          await this.db.query(
            `INSERT INTO saved_opportunities (sync_subject_id, opportunity_id)
             VALUES ($1, $2)
             ON CONFLICT (sync_subject_id, opportunity_id) DO NOTHING`,
            [input.syncSubjectId, opportunityId],
          );
          result = { saved: true, opportunityId };
          break;
        }

        case 'getUpcomingDeadlines': {
          const { withinDays } = z.object({ withinDays: z.number().int().positive().default(60) }).parse(input.args);
          const res = await this.db.query<{
            id: string;
            title: string;
            cycle_label: string;
            deadline_at: string | Date | null;
            is_rolling: boolean;
            application_url: string;
          }>(
            `SELECT id, title, cycle_label, deadline_at, is_rolling, application_url
             FROM v_verified_opportunities_public
             WHERE verification_status IN ('officially_verified', 'awaiting_verification')
               AND (deadline_at IS NULL OR (deadline_at >= NOW() AND deadline_at <= NOW() + ($1::text || ' days')::interval))
             ORDER BY deadline_at ASC NULLS LAST
             LIMIT 12`,
            [withinDays],
          );
          result = {
            items: res.rows.map((r) => ({
              opportunityId: r.id,
              title: r.title,
              cycleLabel: r.cycle_label,
              deadlineAt: r.deadline_at ? new Date(r.deadline_at).toISOString() : null,
              isRolling: Boolean(r.is_rolling),
              applicationUrl: r.application_url,
            })),
          };
          break;
        }

        case 'createReminder': {
          const parsed = z
            .object({
              opportunityId: z.string().uuid().optional(),
              title: z.string().min(3).max(160),
              message: z.string().min(3).max(500),
            })
            .parse(input.args);
          const inserted = await this.notifRepo.upsertNotification({
            syncSubjectId: input.syncSubjectId,
            notificationType: 'saved_reminder',
            title: parsed.title,
            message: parsed.message,
            opportunityId: parsed.opportunityId ?? null,
            dedupeKey: `universal_rem_${parsed.opportunityId ?? parsed.title.slice(0, 24)}`,
          });
          result = { created: inserted.inserted, title: parsed.title };
          break;
        }

        case 'updateApplicationProgress': {
          const parsed = z
            .object({
              opportunityId: z.string().uuid(),
              stage: z.enum([
                'discovered',
                'eligibility_evaluated',
                'document_gap_check',
                'gathering_documents',
                'ready_to_apply',
                'in_progress',
              ]),
            })
            .parse(input.args);
          await this.db.query(
            `INSERT INTO user_applications (sync_subject_id, opportunity_id, stage, portal_status)
             VALUES ($1, $2, $3, 'preparing')
             ON CONFLICT (sync_subject_id, opportunity_id)
             DO UPDATE SET stage = EXCLUDED.stage, client_updated_at = NOW()`,
            [input.syncSubjectId, parsed.opportunityId, parsed.stage],
          );
          result = { updated: true, opportunityId: parsed.opportunityId, stage: parsed.stage };
          break;
        }

        case 'getSavedApplications': {
          const { limit } = z
            .object({ limit: z.number().int().min(1).max(25).default(10) })
            .parse(input.args);
          const appsRes = await this.db.query<{
            application_id: string;
            opportunity_id: string;
            portal_status: PortalStatus;
            stage: string;
            confirmed_by_provider: boolean | null;
            receipt_reference: string | null;
            portal_name: string | null;
            official_deadline_at: string | Date | null;
            client_updated_at: string | Date;
            title: string | null;
            application_url: string | null;
          }>(
            `SELECT ua.application_id, ua.opportunity_id, ua.portal_status, ua.stage,
                    ua.confirmed_by_provider, ua.receipt_reference, ua.portal_name,
                    ua.official_deadline_at, ua.client_updated_at,
                    o.title, o.application_url
             FROM user_applications ua
             LEFT JOIN opportunities o ON o.id = ua.opportunity_id
             WHERE ua.sync_subject_id = $1::uuid
             ORDER BY ua.client_updated_at DESC
             LIMIT $2`,
            [input.syncSubjectId, limit],
          );
          const savedRes = await this.db.query<{
            opportunity_id: string;
            title: string | null;
            application_url: string | null;
            saved_at: string | Date;
          }>(
            `SELECT s.opportunity_id, o.title, o.application_url, s.saved_at
             FROM saved_opportunities s
             LEFT JOIN opportunities o ON o.id = s.opportunity_id
             WHERE s.sync_subject_id = $1::uuid
             ORDER BY s.saved_at DESC
             LIMIT $2`,
            [input.syncSubjectId, limit],
          );
          result = {
            applicationsCount: appsRes.rows.length,
            applications: appsRes.rows.map((r) => ({
              applicationId: r.application_id,
              opportunityId: r.opportunity_id,
              title: r.title ?? 'Scholarship Application',
              portalName: r.portal_name ?? 'Official Portal',
              portalStatus: r.portal_status,
              canonicalStatus: toCanonicalApplicationStatus(
                r.portal_status,
                Boolean(r.confirmed_by_provider),
              ),
              stage: r.stage,
              receiptReference: r.receipt_reference,
              officialDeadlineAt: r.official_deadline_at
                ? new Date(r.official_deadline_at).toISOString()
                : null,
              updatedAt: new Date(r.client_updated_at).toISOString(),
              applicationUrl: r.application_url,
            })),
            savedBookmarksCount: savedRes.rows.length,
            savedBookmarks: savedRes.rows.map((r) => ({
              opportunityId: r.opportunity_id,
              title: r.title ?? 'Saved Scholarship',
              applicationUrl: r.application_url,
              savedAt: new Date(r.saved_at).toISOString(),
            })),
          };
          break;
        }

        case 'searchOfficialGovernmentSchemes': {
          const parsed = z
            .object({ query: z.string().max(300).default(''), regionCode: z.string().max(32).optional() })
            .parse(input.args);
          const [discRes, statsRes] = await Promise.all([
            this.discovery.discover(
              {
                scrubbedQuery: parsed.query,
                regionCode: parsed.regionCode,
                sector: 'government',
                deadlineFilter: 'all',
                includePendingVerification: true,
                includeExpired: false,
                limit: 8,
                aiConsentGranted: false,
              },
              { aiProvider: { providerId: 'deterministic_only', parseDiscoveryFilters: async () => ({ keywords: [], categories: [] }) }, allowAiProvider: false, timeoutMs: 2000 },
            ),
            this.eduStats.answerQuestion(parsed.query || 'AICTE Pragati'),
          ]);
          result = {
            schemesCount: discRes.result.results.length,
            schemes: discRes.result.results.map((r) => ({
              id: r.opportunity.id,
              title: r.opportunity.title,
              provider: r.opportunity.provider,
              benefitAmountText: r.opportunity.benefitAmountText,
              sourceUrl: r.opportunity.sourceUrl,
            })),
            historicalEducationStats: statsRes.answered
              ? { answer: statsRes.answer, disclaimer: statsRes.disclaimer }
              : null,
          };
          break;
        }

        default:
          throw new Error(`Unknown tool "${input.toolName}"`);
      }
    } catch (err) {
      status = 'failed';
      result = { error: err instanceof Error ? err.message : 'Tool execution error' };
    }

    await this.recordExecution(
      input.sessionId,
      input.toolName,
      input.args,
      isConsequential,
      input.userConfirmed,
      status,
      result,
    );

    return {
      toolName: input.toolName,
      executed: status === 'executed',
      confirmationRequired: false,
      result,
    };
  }

  private async recordExecution(
    sessionId: string | undefined,
    toolName: string,
    args: Record<string, unknown>,
    confirmationRequired: boolean,
    userConfirmed: boolean,
    status: 'executed' | 'awaiting_confirmation' | 'denied' | 'failed',
    result: Record<string, unknown>,
  ): Promise<void> {
    if (!sessionId) return;
    try {
      await this.db.query(
        `INSERT INTO universal_tool_executions (
           session_id, tool_name, sanitized_args, confirmation_required,
           user_confirmed, execution_status, result_payload
         ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7::jsonb)`,
        [
          sessionId,
          toolName,
          JSON.stringify(args),
          confirmationRequired,
          userConfirmed,
          status,
          JSON.stringify(result),
        ],
      );
    } catch {
      // Non-fatal persistence guard
    }
  }
}

export type FourStateResultMap = {
  id: string;
  title: string;
  provider: string;
  benefit: string;
  status: FourStateEligibilityStatus;
  label: string;
  reasons: string[];
  missingFields: string[];
  missingDocuments: string[];
  officialUrl: string;
};
