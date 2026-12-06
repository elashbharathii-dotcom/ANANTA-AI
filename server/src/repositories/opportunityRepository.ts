import crypto from 'node:crypto';
import type { z } from 'zod';
import type { SqlDatabase } from '../db/database.js';
import {
  type DraftOpportunityInput,
  DraftOpportunityInputSchema,
  type EligibilityPredicate,
  type OpportunityDTO,
  type OpportunitySource,
  type RequiredDocumentSpec,
} from '../domain/contracts.js';
import { assertSafeAllowlistedHttpsUrl } from '../security/ssrfGuard.js';
import { evaluateSourceCompliance } from '../ingestion/complianceGate.js';

export interface OpportunityFilterOptions {
  category?: string;
  regionCode?: string;
  targetRole?: string;
  academicYear?: string;
  scholarshipSubCategory?: string;
  educationLevel?: string;
  provider?: string;
  sortBy?: 'verified_recent' | 'award_desc' | 'deadline_asc' | 'title_asc';
  verifiedOnly?: boolean;
  verificationStatus?: 'officially_verified' | 'awaiting_verification' | 'expired';
  limit?: number;
  offset?: number;
}

export interface CatalogStatsSummary {
  totalOpportunities: number;
  officiallyVerified: number;
  awaitingVerification: number;
  expired: number;
  rejected: number;
  openOrRolling: number;
  upcoming: number;
  closed: number;
  unconfirmedCycle: number;
  byCategory: Record<string, number>;
  bySector: Record<string, number>;
  topRegions: Array<{ regionCode: string; count: number }>;
}

export function computeCompletenessScore(draft: DraftOpportunityInput): number {
  let score = 0;
  if (draft.canonicalSourceUrl) score += 15;
  if (draft.provider && draft.provider.length >= 2) score += 10;
  if (draft.academicYear) score += 10;
  if (draft.benefitAmountText || draft.awardAmountMinInr || draft.awardAmountMaxInr) score += 15;
  if (draft.eligibilityRule) score += 15;
  if (draft.requiredDocuments.length > 0) score += 10;
  if (draft.steps.length > 0) score += 10;
  if (draft.deadlineAtIso || draft.isRolling || draft.cycleLabel) score += 10;
  if (draft.opensAtIso) score += 5;
  return Math.min(100, score);
}

export interface UpsertDraftOutcome {
  opportunityId: string;
  action: 'inserted' | 'updated' | 'unchanged';
  verificationStatus: 'awaiting_verification' | 'officially_verified' | 'expired' | 'rejected';
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computeContentHash(draft: DraftOpportunityInput): string {
  const canonical = stableJson({
    title: draft.title,
    provider: draft.provider,
    sector: draft.sector,
    category: draft.category,
    regionCode: draft.regionCode,
    whoCanApply: draft.whoCanApply,
    summary: draft.summary,
    benefitSummary: draft.benefitSummary,
    benefitAmountText: draft.benefitAmountText ?? null,
    awardAmountMinInr: draft.awardAmountMinInr ?? null,
    awardAmountMaxInr: draft.awardAmountMaxInr ?? null,
    maxFamilyIncomeInr: draft.maxFamilyIncomeInr ?? null,
    minMarksPercent: draft.minMarksPercent ?? null,
    allowedGenders: draft.allowedGenders ?? [],
    allowedCategories: draft.allowedCategories ?? [],
    courseTypes: draft.courseTypes ?? [],
    educationLevels: draft.educationLevels ?? [],
    canonicalSourceUrl: draft.canonicalSourceUrl,
    eligibilityRule: draft.eligibilityRule,
    requiredDocuments: draft.requiredDocuments,
    deadlineAtIso: draft.deadlineAtIso ?? null,
    steps: draft.steps,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function computeDedupeFingerprint(
  provider: string,
  title: string,
  regionCode: string,
): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const base = `${norm(provider)}|${norm(title)}|${regionCode.toUpperCase().trim()}`;
  return crypto.createHash('sha256').update(base).digest('hex').slice(0, 32);
}

function toTimestampMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? null : parsed;
}

function parseJsonField<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

export class OpportunityRepository {
  constructor(private readonly db: SqlDatabase) {}

  async listSources(): Promise<OpportunitySource[]> {
    const res = await this.db.query<{
      source_id: string;
      organisation_name: string;
      official_url: string;
      allowed_domains: string[];
      source_category: OpportunitySource['sourceCategory'];
      access_method: OpportunitySource['accessMethod'];
      access_permission_and_terms: string;
      permission_verified_at: string | Date | null;
      update_frequency: string;
      last_successful_sync: string | Date | null;
      source_reliability_status: OpportunitySource['sourceReliabilityStatus'];
      rate_limit_rpm: number;
    }>(
      `SELECT source_id, organisation_name, official_url, allowed_domains, source_category,
              access_method, access_permission_and_terms, permission_verified_at,
              update_frequency, last_successful_sync, source_reliability_status, rate_limit_rpm
       FROM opportunity_sources
       ORDER BY source_id ASC`,
    );

    return res.rows.map((r) => ({
      sourceId: r.source_id,
      organisationName: r.organisation_name,
      officialUrl: r.official_url,
      allowedDomains: Array.isArray(r.allowed_domains) ? r.allowed_domains : [],
      sourceCategory: r.source_category,
      accessMethod: r.access_method,
      accessPermissionAndTerms: r.access_permission_and_terms,
      permissionVerifiedAt: r.permission_verified_at
        ? new Date(r.permission_verified_at).toISOString()
        : null,
      updateFrequency: r.update_frequency,
      lastSuccessfulSync: r.last_successful_sync
        ? new Date(r.last_successful_sync).toISOString()
        : null,
      sourceReliabilityStatus: r.source_reliability_status,
      rateLimitRpm: Number(r.rate_limit_rpm),
    }));
  }

  async getSourceById(sourceId: string): Promise<OpportunitySource | null> {
    const sources = await this.listSources();
    return sources.find((s) => s.sourceId === sourceId) ?? null;
  }

  async upsertIngestedDraft(
    rawInput: z.input<typeof DraftOpportunityInputSchema>,
    options: { mode: 'automated_sync' | 'manual_document_import'; actorId?: string },
  ): Promise<UpsertDraftOutcome> {
    const draft = DraftOpportunityInputSchema.parse(rawInput);
    const source = await this.getSourceById(draft.sourceId);
    if (!source) {
      throw new Error(`Unknown opportunity source "${draft.sourceId}"`);
    }

    const compliance = evaluateSourceCompliance(source, {
      mode: options.mode,
      targetUrl: draft.canonicalSourceUrl,
    });
    if (!compliance.allowed) {
      throw new Error(compliance.reason ?? 'Blocked by source compliance gate');
    }

    if (draft.sourceNoticeUrl) {
      assertSafeAllowlistedHttpsUrl(draft.sourceNoticeUrl, source.allowedDomains);
    }
    if (draft.applicationUrl) {
      assertSafeAllowlistedHttpsUrl(draft.applicationUrl, source.allowedDomains);
    }

    const contentHash = computeContentHash(draft);
    const dedupeFingerprint = computeDedupeFingerprint(
      draft.provider,
      draft.title,
      draft.regionCode,
    );

    return this.db.transaction(async (tx) => {
      const existing = await tx.query<{
        id: string;
        content_hash: string;
        verification_status: 'awaiting_verification' | 'officially_verified' | 'expired' | 'rejected';
      }>(
        `SELECT id, content_hash, verification_status
         FROM opportunities
         WHERE (source_id = $1 AND external_source_key = $2)
            OR dedupe_fingerprint = $3
         LIMIT 1`,
        [draft.sourceId, draft.externalSourceKey, dedupeFingerprint],
      );

      const found = existing.rows[0];
      if (found && found.content_hash === contentHash) {
        await tx.query(
          'UPDATE opportunities SET last_url_check_at = NOW(), updated_at = NOW() WHERE id = $1',
          [found.id],
        );
        return {
          opportunityId: found.id,
          action: 'unchanged',
          verificationStatus: found.verification_status,
        };
      }

      const actorId = options.actorId ?? `${draft.sourceId}_pipeline`;
      const completenessScore = draft.dataCompletenessScore ?? computeCompletenessScore(draft);
      const effectiveAppStatus =
        completenessScore < 65 && draft.applicationStatus === 'verify_portal'
          ? 'information_incomplete'
          : (draft.applicationStatus ?? 'verify_portal');
      let opportunityId: string;
      let action: 'inserted' | 'updated';

      if (found) {
        opportunityId = found.id;
        action = 'updated';
        await tx.query(
          `UPDATE opportunities
           SET external_source_key = $2,
               title = $3,
               simple_title = $4::jsonb,
               provider = $5,
               sector = $6,
               category = $7,
               region_code = $8,
               geographic_scope_type = $9,
               geographic_scope = $10::jsonb,
               target_roles = $11,
               eligible_groups = $12,
               who_can_apply = $13::jsonb,
               summary = $14,
               simple_summary = $15::jsonb,
               benefit_summary = $16,
               benefit_amount_text = $17,
               award_amount_min_inr = $29,
               award_amount_max_inr = $30,
               max_family_income_inr = $31,
               min_marks_percent = $32,
               allowed_genders = $33,
               allowed_categories = $34,
               course_types = $35,
               education_levels = $36,
               academic_year = $37,
               application_status = $38,
               scholarship_sub_category = $39,
               data_completeness_score = $40,
               department = $41,
               notification_url = $42,
               min_family_income_inr = $43,
               payment_frequency = $44,
               renewal_conditions = $45,
               domicile_required = $46,
               disability_percent_min = $47,
               official_logo_url = $48,
               official_scheme_image_url = $49,
               canonical_source_url = $18,
               application_url = $19,
               published_at = $20,
               integration_mode = $21,
               application_schema = $22::jsonb,
               verification_status = 'awaiting_verification',
               steps = $23::jsonb,
               simple_steps = $24::jsonb,
               common_questions = $25::jsonb,
               provenance = $26::jsonb,
               dedupe_fingerprint = $27,
               content_hash = $28,
               updated_at = NOW()
           WHERE id = $1`,
          [
            opportunityId,
            draft.externalSourceKey,
            draft.title,
            draft.simpleTitle ? JSON.stringify(draft.simpleTitle) : null,
            draft.provider,
            draft.sector,
            draft.category,
            draft.regionCode,
            draft.geographicScopeType,
            draft.geographicScope ? JSON.stringify(draft.geographicScope) : null,
            draft.targetRoles,
            draft.eligibleGroups,
            JSON.stringify(draft.whoCanApply),
            draft.summary,
            draft.simpleSummary ? JSON.stringify(draft.simpleSummary) : null,
            draft.benefitSummary,
            draft.benefitAmountText ?? null,
            draft.canonicalSourceUrl,
            draft.applicationUrl ?? draft.canonicalSourceUrl,
            draft.publishedAtIso ?? null,
            draft.integrationMode,
            draft.applicationSchema ? JSON.stringify(draft.applicationSchema) : null,
            JSON.stringify(draft.steps),
            JSON.stringify(draft.simpleSteps),
            JSON.stringify(draft.commonQuestions),
            JSON.stringify(draft.provenance),
            dedupeFingerprint,
            contentHash,
            draft.awardAmountMinInr ?? null,
            draft.awardAmountMaxInr ?? null,
            draft.maxFamilyIncomeInr ?? null,
            draft.minMarksPercent ?? null,
            draft.allowedGenders ?? [],
            draft.allowedCategories ?? [],
            draft.courseTypes ?? [],
            draft.educationLevels ?? [],
            draft.academicYear ?? '2025-26',
            effectiveAppStatus,
            draft.scholarshipSubCategory ?? null,
            completenessScore,
            draft.department ?? null,
            draft.notificationUrl ?? null,
            draft.minFamilyIncomeInr ?? null,
            draft.paymentFrequency ?? (/month/i.test(draft.benefitSummary) ? 'monthly' : 'annual'),
            draft.renewalConditions ?? null,
            Boolean(draft.domicileRequired),
            draft.disabilityPercentMin ?? null,
            draft.officialLogoUrl ?? null,
            draft.officialSchemeImageUrl ?? null,
          ],
        );
      } else {
        action = 'inserted';
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO opportunities (
             external_source_key, source_id, title, simple_title, provider, sector, category,
             region_code, geographic_scope_type, geographic_scope, target_roles, eligible_groups,
             who_can_apply, summary, simple_summary, benefit_summary, benefit_amount_text,
             canonical_source_url, application_url, published_at, integration_mode, application_schema,
             verification_status, steps, simple_steps, common_questions,
             provenance, dedupe_fingerprint, content_hash,
             award_amount_min_inr, award_amount_max_inr, max_family_income_inr, min_marks_percent,
             allowed_genders, allowed_categories, course_types, education_levels,
             academic_year, application_status, scholarship_sub_category, data_completeness_score,
             department, notification_url, min_family_income_inr, payment_frequency,
             renewal_conditions, domicile_required, disability_percent_min,
             official_logo_url, official_scheme_image_url
           ) VALUES (
             $1, $2, $3, $4::jsonb, $5, $6, $7,
             $8, $9, $10::jsonb, $11, $12,
             $13::jsonb, $14, $15::jsonb, $16, $17,
             $18, $19, $20, $21, $22::jsonb,
             'awaiting_verification', $23::jsonb, $24::jsonb, $25::jsonb,
             $26::jsonb, $27, $28,
             $29, $30, $31, $32,
             $33, $34, $35, $36,
             $37, $38, $39, $40,
             $41, $42, $43, $44,
             $45, $46, $47, $48, $49
           ) RETURNING id`,
          [
            draft.externalSourceKey,
            draft.sourceId,
            draft.title,
            draft.simpleTitle ? JSON.stringify(draft.simpleTitle) : null,
            draft.provider,
            draft.sector,
            draft.category,
            draft.regionCode,
            draft.geographicScopeType,
            draft.geographicScope ? JSON.stringify(draft.geographicScope) : null,
            draft.targetRoles,
            draft.eligibleGroups,
            JSON.stringify(draft.whoCanApply),
            draft.summary,
            draft.simpleSummary ? JSON.stringify(draft.simpleSummary) : null,
            draft.benefitSummary,
            draft.benefitAmountText ?? null,
            draft.canonicalSourceUrl,
            draft.applicationUrl ?? draft.canonicalSourceUrl,
            draft.publishedAtIso ?? null,
            draft.integrationMode,
            draft.applicationSchema ? JSON.stringify(draft.applicationSchema) : null,
            JSON.stringify(draft.steps),
            JSON.stringify(draft.simpleSteps),
            JSON.stringify(draft.commonQuestions),
            JSON.stringify(draft.provenance),
            dedupeFingerprint,
            contentHash,
            draft.awardAmountMinInr ?? null,
            draft.awardAmountMaxInr ?? null,
            draft.maxFamilyIncomeInr ?? null,
            draft.minMarksPercent ?? null,
            draft.allowedGenders ?? [],
            draft.allowedCategories ?? [],
            draft.courseTypes ?? [],
            draft.educationLevels ?? [],
            draft.academicYear ?? '2025-26',
            effectiveAppStatus,
            draft.scholarshipSubCategory ?? null,
            completenessScore,
            draft.department ?? null,
            draft.notificationUrl ?? null,
            draft.minFamilyIncomeInr ?? null,
            draft.paymentFrequency ?? (/month/i.test(draft.benefitSummary) ? 'monthly' : 'annual'),
            draft.renewalConditions ?? null,
            Boolean(draft.domicileRequired),
            draft.disabilityPercentMin ?? null,
            draft.officialLogoUrl ?? null,
            draft.officialSchemeImageUrl ?? null,
          ],
        );
        opportunityId = inserted.rows[0]!.id;
      }

      // Sync normalized scholarship_benefits row
      const benefitType =
        draft.scholarshipSubCategory === 'research_fellowship'
          ? 'research_fellowship'
          : draft.scholarshipSubCategory === 'overseas'
            ? 'overseas_grant'
            : draft.scholarshipSubCategory === 'disability'
              ? 'disability_allowance'
              : 'comprehensive';
      await tx.query(
        `INSERT INTO scholarship_benefits (
           opportunity_id, benefit_type, amount_min_inr, amount_max_inr, frequency, notes
         ) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (opportunity_id, benefit_type)
         DO UPDATE SET
           amount_min_inr = EXCLUDED.amount_min_inr,
           amount_max_inr = EXCLUDED.amount_max_inr,
           frequency = EXCLUDED.frequency,
           notes = EXCLUDED.notes`,
        [
          opportunityId,
          benefitType,
          draft.awardAmountMinInr ?? null,
          draft.awardAmountMaxInr ?? null,
          /month/i.test(draft.benefitSummary) ? 'monthly' : 'annual',
          draft.benefitSummary.slice(0, 400),
        ],
      );

      // Versioned eligibility rule update
      await tx.query(
        'UPDATE eligibility_rules SET is_active = FALSE WHERE opportunity_id = $1 AND is_active = TRUE',
        [opportunityId],
      );
      const maxVerRes = await tx.query<{ max_ver: number | null }>(
        'SELECT MAX(rule_version) AS max_ver FROM eligibility_rules WHERE opportunity_id = $1',
        [opportunityId],
      );
      const nextVer = (Number(maxVerRes.rows[0]?.max_ver ?? 0) || 0) + 1;
      await tx.query(
        `INSERT INTO eligibility_rules (
           opportunity_id, rule_version, is_active, predicate_json,
           min_age, max_age, max_annual_income_inr, education_levels,
           allowed_region_codes, rule_source_citation
         ) VALUES ($1, $2, TRUE, $3::jsonb, $4, $5, $6, $7, $8, $9)`,
        [
          opportunityId,
          nextVer,
          JSON.stringify(draft.eligibilityRule),
          draft.minAge ?? null,
          draft.maxAge ?? null,
          draft.maxAnnualIncomeInr ?? null,
          draft.educationLevels,
          [draft.regionCode],
          draft.ruleSourceCitation,
        ],
      );

      // Replace required documents
      await tx.query('DELETE FROM required_documents WHERE opportunity_id = $1', [opportunityId]);
      for (let i = 0; i < draft.requiredDocuments.length; i += 1) {
        const doc = draft.requiredDocuments[i]!;
        await tx.query(
          `INSERT INTO required_documents (
             opportunity_id, doc_type, label, mandatory, validity_window_days,
             issuing_authority, notes, sort_order
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            opportunityId,
            doc.docType,
            doc.label,
            doc.mandatory,
            doc.maxAgeDays ?? null,
            doc.issuingAuthority ?? null,
            doc.notes ?? null,
            i,
          ],
        );
      }

      // Detect & audit eligibility / deadline changes on update before writing new child rows
      const newEligibilityHash = crypto
        .createHash('sha256')
        .update(stableJson(draft.eligibilityRule))
        .digest('hex');
      const newDeadlineHash = crypto
        .createHash('sha256')
        .update(
          stableJson({
            opensAtIso: draft.opensAtIso ?? null,
            deadlineAtIso: draft.deadlineAtIso ?? null,
            renewalDeadlineAtIso: draft.renewalDeadlineAtIso ?? null,
            isRolling: draft.isRolling,
          }),
        )
        .digest('hex');

      if (action === 'updated') {
        const oldMeta = await tx.query<{ eligibility_hash: string | null; deadline_hash: string | null }>(
          `SELECT eligibility_hash, deadline_hash FROM opportunities WHERE id = $1`,
          [opportunityId],
        );
        const prevElig = oldMeta.rows[0]?.eligibility_hash;
        const prevDead = oldMeta.rows[0]?.deadline_hash;
        if (prevElig && prevElig !== newEligibilityHash) {
          await tx.query(
            `INSERT INTO opportunity_change_logs (opportunity_id, change_type, field_name, previous_value, new_value, detected_by)
             VALUES ($1, 'eligibility_changed', 'eligibility_rule', $2, $3, $4)`,
            [opportunityId, prevElig, newEligibilityHash, actorId],
          );
        }
        if (prevDead && prevDead !== newDeadlineHash) {
          await tx.query(
            `INSERT INTO opportunity_change_logs (opportunity_id, change_type, field_name, previous_value, new_value, detected_by)
             VALUES ($1, 'deadline_changed', 'deadlines', $2, $3, $4)`,
            [opportunityId, prevDead, newDeadlineHash, actorId],
          );
        }
      }

      await tx.query(
        `UPDATE opportunities
         SET eligibility_hash = $2,
             deadline_hash = $3,
             last_change_detected_at = CASE WHEN $4 THEN NOW() ELSE last_change_detected_at END
         WHERE id = $1`,
        [opportunityId, newEligibilityHash, newDeadlineHash, action === 'updated'],
      );

      // Update current deadline cycle
      await tx.query(
        'UPDATE deadlines SET is_current_cycle = FALSE WHERE opportunity_id = $1 AND is_current_cycle = TRUE',
        [opportunityId],
      );
      await tx.query(
        `INSERT INTO deadlines (
           opportunity_id, cycle_label, opens_at, deadline_at, renewal_deadline_at,
           deadline_source, deadline_verified_at, renewal_cycle_days,
           is_rolling, is_current_cycle, source_notice_url
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10)`,
        [
          opportunityId,
          draft.cycleLabel,
          draft.opensAtIso ?? null,
          draft.deadlineAtIso ?? null,
          draft.renewalDeadlineAtIso ?? null,
          draft.deadlineSource ?? draft.sourceNoticeUrl ?? draft.canonicalSourceUrl,
          draft.deadlineVerifiedAtIso ?? null,
          draft.renewalCycleDays ?? null,
          draft.isRolling,
          draft.sourceNoticeUrl ?? draft.canonicalSourceUrl,
        ],
      );

      // Append immutable verification audit entry
      await tx.query(
        `INSERT INTO verification_history (
           opportunity_id, previous_status, new_status, actor_type, actor_id,
           evidence_url, content_hash_at_review, notes
         ) VALUES ($1, $2, 'awaiting_verification', 'ingestion_pipeline', $3, $4, $5, $6)`,
        [
          opportunityId,
          found?.verification_status ?? null,
          actorId,
          draft.canonicalSourceUrl,
          contentHash,
          action === 'inserted'
            ? 'New record ingested into verification queue.'
            : 'Source payload changed; queued for re-verification.',
        ],
      );

      return {
        opportunityId,
        action,
        verificationStatus: 'awaiting_verification',
      };
    });
  }

  async verifyOrRejectOpportunity(
    opportunityId: string,
    input: {
      decision: 'officially_verified' | 'rejected';
      actorId: string;
      evidenceUrl: string;
      notes?: string;
    },
  ): Promise<{ opportunityId: string; newStatus: 'officially_verified' | 'rejected' }> {
    return this.db.transaction(async (tx) => {
      const oppRes = await tx.query<{
        id: string;
        source_id: string;
        verification_status: string;
        content_hash: string;
        provenance: unknown;
      }>(
        'SELECT id, source_id, verification_status, content_hash, provenance FROM opportunities WHERE id = $1',
        [opportunityId],
      );
      const row = oppRes.rows[0];
      if (!row) {
        throw new Error(`Opportunity "${opportunityId}" not found`);
      }

      const sourceRes = await tx.query<{ allowed_domains: string[] }>(
        'SELECT allowed_domains FROM opportunity_sources WHERE source_id = $1',
        [row.source_id],
      );
      const allowedDomains = sourceRes.rows[0]?.allowed_domains ?? [];
      assertSafeAllowlistedHttpsUrl(input.evidenceUrl, allowedDomains);

      const provenance = parseJsonField<Record<string, unknown>>(row.provenance, {});
      if (input.decision === 'officially_verified') {
        provenance.verifiedBy = 'human_reviewer';
      }

      await tx.query(
        `UPDATE opportunities
         SET verification_status = $2,
             last_verified_at = CASE WHEN $2 = 'officially_verified' THEN NOW() ELSE last_verified_at END,
             provenance = $3::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [opportunityId, input.decision, JSON.stringify(provenance)],
      );

      await tx.query(
        `INSERT INTO verification_history (
           opportunity_id, previous_status, new_status, actor_type, actor_id,
           evidence_url, content_hash_at_review, notes
         ) VALUES ($1, $2, $3, 'human_reviewer', $4, $5, $6, $7)`,
        [
          opportunityId,
          row.verification_status,
          input.decision,
          input.actorId,
          input.evidenceUrl,
          row.content_hash,
          input.notes ?? null,
        ],
      );

      return { opportunityId, newStatus: input.decision };
    });
  }

  async sweepExpiredDeadlines(now: Date = new Date()): Promise<number> {
    return this.db.transaction(async (tx) => {
      const due = await tx.query<{
        id: string;
        verification_status: string;
        canonical_source_url: string;
        content_hash: string;
      }>(
        `SELECT o.id, o.verification_status, o.canonical_source_url, o.content_hash
         FROM opportunities o
         JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
         WHERE o.verification_status IN ('officially_verified', 'awaiting_verification')
           AND d.is_rolling = FALSE
           AND d.deadline_at IS NOT NULL
           AND d.deadline_at < $1`,
        [now.toISOString()],
      );

      for (const row of due.rows) {
        await tx.query(
          `UPDATE opportunities
           SET verification_status = 'expired',
               application_status = 'expired',
               updated_at = NOW()
           WHERE id = $1`,
          [row.id],
        );
        await tx.query(
          `INSERT INTO verification_history (
             opportunity_id, previous_status, new_status, actor_type, actor_id,
             evidence_url, content_hash_at_review, notes
           ) VALUES ($1, $2, 'expired', 'deadline_sweeper', 'system_deadline_sweeper', $3, $4, $5)`,
          [
            row.id,
            row.verification_status,
            row.canonical_source_url,
            row.content_hash,
            `Automatically transitioned to expired after deadline passed (${now.toISOString()}).`,
          ],
        );
      }

      return due.rows.length;
    });
  }

  async listVerificationQueue(limit = 50): Promise<
    Array<{
      id: string;
      title: string;
      provider: string;
      sourceId: string;
      canonicalSourceUrl: string;
      updatedAt: string;
    }>
  > {
    const res = await this.db.query<{
      id: string;
      title: string;
      provider: string;
      source_id: string;
      canonical_source_url: string;
      updated_at: string | Date;
    }>(
      `SELECT id, title, provider, source_id, canonical_source_url, updated_at
       FROM opportunities
       WHERE verification_status = 'awaiting_verification'
       ORDER BY updated_at ASC
       LIMIT $1`,
      [limit],
    );
    return res.rows.map((r) => ({
      id: r.id,
      title: r.title,
      provider: r.provider,
      sourceId: r.source_id,
      canonicalSourceUrl: r.canonical_source_url,
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  async hydrateOpportunityRows(ids: string[]): Promise<OpportunityDTO[]> {
    if (ids.length === 0) return [];
    const res = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM v_verified_opportunities_public WHERE id = ANY($1::uuid[])`,
      [ids],
    );

    const docsRes = await this.db.query<{
      opportunity_id: string;
      doc_type: RequiredDocumentSpec['docType'];
      label: string;
      mandatory: boolean;
      validity_window_days: number | null;
    }>(
      `SELECT opportunity_id, doc_type, label, mandatory, validity_window_days
       FROM required_documents
       WHERE opportunity_id = ANY($1::uuid[])
       ORDER BY sort_order ASC`,
      [ids],
    );

    const docsByOpp = new Map<string, RequiredDocumentSpec[]>();
    for (const d of docsRes.rows) {
      const list = docsByOpp.get(d.opportunity_id) ?? [];
      list.push({
        docType: d.doc_type,
        label: d.label,
        mandatory: Boolean(d.mandatory),
        maxAgeDays: d.validity_window_days !== null ? Number(d.validity_window_days) : null,
      });
      docsByOpp.set(d.opportunity_id, list);
    }

    const byId = new Map<string, OpportunityDTO>();
    for (const r of res.rows) {
      const id = String(r.id);
      const dto: OpportunityDTO = {
        id,
        title: String(r.title),
        simpleTitle: parseJsonField(r.simple_title, undefined),
        provider: String(r.provider),
        sector: r.sector as OpportunityDTO['sector'],
        category: r.category as OpportunityDTO['category'],
        regionCode: String(r.region_code),
        geographicScope: parseJsonField(r.geographic_scope, undefined),
        targetRoles: Array.isArray(r.target_roles) ? (r.target_roles as string[]) : [],
        eligibleGroups: Array.isArray(r.eligible_groups) ? (r.eligible_groups as string[]) : [],
        whoCanApply: parseJsonField(r.who_can_apply, undefined),
        summary: String(r.summary),
        simpleSummary: parseJsonField(r.simple_summary, undefined),
        benefitSummary: String(r.benefit_summary),
        benefitAmountText:
          r.benefit_amount_text !== null && r.benefit_amount_text !== undefined
            ? String(r.benefit_amount_text)
            : null,
        awardAmountMinInr:
          r.award_amount_min_inr !== null && r.award_amount_min_inr !== undefined
            ? Number(r.award_amount_min_inr)
            : null,
        awardAmountMaxInr:
          r.award_amount_max_inr !== null && r.award_amount_max_inr !== undefined
            ? Number(r.award_amount_max_inr)
            : null,
        maxFamilyIncomeInr:
          r.max_family_income_inr !== null && r.max_family_income_inr !== undefined
            ? Number(r.max_family_income_inr)
            : null,
        minMarksPercent:
          r.min_marks_percent !== null && r.min_marks_percent !== undefined
            ? Number(r.min_marks_percent)
            : null,
        minAge:
          r.min_age !== null && r.min_age !== undefined ? Number(r.min_age) : null,
        maxAge:
          r.max_age !== null && r.max_age !== undefined ? Number(r.max_age) : null,
        isRolling: Boolean(r.is_rolling),
        allowedGenders: Array.isArray(r.allowed_genders) ? (r.allowed_genders as string[]) : [],
        allowedCategories: Array.isArray(r.allowed_categories) ? (r.allowed_categories as string[]) : [],
        courseTypes: Array.isArray(r.course_types) ? (r.course_types as string[]) : [],
        educationLevels: Array.isArray(r.education_levels) ? (r.education_levels as string[]) : [],
        academicYear: r.academic_year ? String(r.academic_year) : '2025-26',
        applicationStatus:
          (r.application_status as OpportunityDTO['applicationStatus']) ?? 'verify_portal',
        scholarshipSubCategory:
          r.scholarship_sub_category !== null && r.scholarship_sub_category !== undefined
            ? String(r.scholarship_sub_category)
            : null,
        dataCompletenessScore:
          r.data_completeness_score !== null && r.data_completeness_score !== undefined
            ? Number(r.data_completeness_score)
            : 100,
        department: r.department ? String(r.department) : null,
        notificationUrl: r.notification_url ? String(r.notification_url) : null,
        minFamilyIncomeInr:
          r.min_family_income_inr !== null && r.min_family_income_inr !== undefined
            ? Number(r.min_family_income_inr)
            : null,
        paymentFrequency:
          (r.payment_frequency as OpportunityDTO['paymentFrequency']) ?? 'annual',
        renewalConditions: r.renewal_conditions ? String(r.renewal_conditions) : null,
        domicileRequired: Boolean(r.domicile_required),
        disabilityPercentMin:
          r.disability_percent_min !== null && r.disability_percent_min !== undefined
            ? Number(r.disability_percent_min)
            : null,
        sourceUrl: String(r.canonical_source_url),
        applicationUrl: r.application_url ? String(r.application_url) : String(r.canonical_source_url),
        officialLogoUrl: r.official_logo_url ? String(r.official_logo_url) : null,
        officialSchemeImageUrl: r.official_scheme_image_url ? String(r.official_scheme_image_url) : null,
        dataFreshnessStatus: (() => {
          const vs = String(r.verification_status ?? '');
          const deadlineMs = toTimestampMs(r.deadline_at);
          const rolling = Boolean(r.is_rolling);
          if (vs === 'expired' || (deadlineMs !== null && deadlineMs < Date.now() && !rolling)) {
            return 'expired' as const;
          }
          if (vs !== 'officially_verified') {
            return 'unverified' as const;
          }
          const checkMs = toTimestampMs(r.last_url_check_at);
          const httpCode = r.last_url_http_status !== null && r.last_url_http_status !== undefined
            ? Number(r.last_url_http_status)
            : null;
          if (
            checkMs !== null &&
            Date.now() - checkMs <= 24 * 60 * 60 * 1000 &&
            httpCode !== null &&
            httpCode >= 200 &&
            httpCode < 400
          ) {
            return 'live' as const;
          }
          return 'cached' as const;
        })(),
        publishedAt: toTimestampMs(r.published_at),
        integrationMode: (r.integration_mode as OpportunityDTO['integrationMode']) ?? 'guided_portal',
        applicationSchema: parseJsonField(r.application_schema, null),
        verificationStatus: r.verification_status as OpportunityDTO['verificationStatus'],
        isSampleFixture: false,
        lastVerifiedAt: toTimestampMs(r.last_verified_at),
        opensAt: toTimestampMs(r.opens_at),
        deadlineAt: toTimestampMs(r.deadline_at),
        renewalDeadlineAt: toTimestampMs(r.renewal_deadline_at),
        deadlineSource: r.deadline_source ? String(r.deadline_source) : null,
        deadlineVerifiedAt: toTimestampMs(r.deadline_verified_at),
        renewalCycleDays:
          r.renewal_cycle_days !== null && r.renewal_cycle_days !== undefined
            ? Number(r.renewal_cycle_days)
            : null,
        eligibilityRule: parseJsonField<EligibilityPredicate>(r.eligibility_predicate, {
          type: 'rule',
          id: 'r_region_open',
          field: 'regionCode',
          operator: 'exists',
          label: 'Residency region provided',
          isHardRequirement: false,
        }),
        requiredDocuments: docsByOpp.get(id) ?? [],
        steps: parseJsonField<string[]>(r.steps, []),
        simpleSteps: parseJsonField(r.simple_steps, undefined),
        commonQuestions: parseJsonField(r.common_questions, undefined),
        provenance: parseJsonField(r.provenance, undefined),
      };
      byId.set(id, dto);
    }

    return ids.map((id) => byId.get(id)).filter((x): x is OpportunityDTO => Boolean(x));
  }

  async listOpportunities(
    filters: OpportunityFilterOptions = {},
  ): Promise<{ items: OpportunityDTO[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.verificationStatus) {
      params.push(filters.verificationStatus);
      conditions.push(`verification_status = $${params.length}`);
    } else if (filters.verifiedOnly) {
      conditions.push(`verification_status = 'officially_verified'`);
    } else {
      conditions.push(`verification_status IN ('officially_verified', 'awaiting_verification')`);
    }

    if (filters.academicYear && filters.academicYear !== 'all') {
      params.push(filters.academicYear);
      conditions.push(`academic_year = $${params.length}`);
    }

    if (filters.scholarshipSubCategory && filters.scholarshipSubCategory !== 'all') {
      params.push(filters.scholarshipSubCategory);
      conditions.push(`scholarship_sub_category = $${params.length}`);
    }

    if (filters.educationLevel && filters.educationLevel !== 'all') {
      params.push(filters.educationLevel.toLowerCase());
      conditions.push(`(cardinality(education_levels) = 0 OR $${params.length} = ANY(education_levels))`);
    }

    if (filters.category && filters.category !== 'all') {
      params.push(filters.category);
      conditions.push(`category = $${params.length}`);
    }

    if (filters.regionCode && filters.regionCode !== 'all') {
      params.push(filters.regionCode);
      conditions.push(`(region_code = $${params.length} OR region_code = 'IN' OR region_code = 'GLOBAL')`);
    }

    if (filters.targetRole) {
      params.push(filters.targetRole);
      conditions.push(`$${params.length} = ANY(target_roles)`);
    }

    if (filters.provider && filters.provider !== 'all' && filters.provider.trim().length > 0) {
      params.push(`%${filters.provider.trim()}%`);
      conditions.push(`provider ILIKE $${params.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 1000);
    const offset = Math.max(filters.offset ?? 0, 0);

    let orderClause = `ORDER BY (verification_status = 'officially_verified') DESC, deadline_at ASC NULLS LAST, title ASC`;
    if (filters.sortBy === 'award_desc') {
      orderClause = `ORDER BY COALESCE(award_amount_max_inr, award_amount_min_inr, 0) DESC, (verification_status = 'officially_verified') DESC, title ASC`;
    } else if (filters.sortBy === 'deadline_asc') {
      orderClause = `ORDER BY is_rolling ASC, deadline_at ASC NULLS LAST, (verification_status = 'officially_verified') DESC, title ASC`;
    } else if (filters.sortBy === 'title_asc') {
      orderClause = `ORDER BY title ASC`;
    }

    const countRes = await this.db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM v_verified_opportunities_public ${whereClause}`,
      params,
    );

    const idRes = await this.db.query<{ id: string }>(
      `SELECT id FROM v_verified_opportunities_public
       ${whereClause}
       ${orderClause}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset],
    );

    const items = await this.hydrateOpportunityRows(idRes.rows.map((r) => r.id));
    return {
      items,
      total: Number(countRes.rows[0]?.cnt ?? 0),
    };
  }

  async getCatalogStats(): Promise<CatalogStatsSummary> {
    const statusRes = await this.db.query<{ verification_status: string; cnt: string | number }>(
      `SELECT verification_status, COUNT(*) AS cnt
       FROM opportunities
       GROUP BY verification_status`,
    );
    let officiallyVerified = 0;
    let awaitingVerification = 0;
    let expired = 0;
    let rejected = 0;
    for (const row of statusRes.rows) {
      const count = Number(row.cnt ?? 0);
      if (row.verification_status === 'officially_verified') officiallyVerified = count;
      else if (row.verification_status === 'awaiting_verification') awaitingVerification = count;
      else if (row.verification_status === 'expired') expired = count;
      else if (row.verification_status === 'rejected') rejected = count;
    }

    const cycleRes = await this.db.query<{
      open_or_rolling: string | number;
      upcoming: string | number;
      closed: string | number;
      unconfirmed_cycle: string | number;
    }>(
      `SELECT
         COUNT(*) FILTER (
           WHERE verification_status IN ('officially_verified', 'awaiting_verification')
             AND (is_rolling = TRUE OR (deadline_at IS NOT NULL AND deadline_at >= NOW() AND (opens_at IS NULL OR opens_at <= NOW())))
         ) AS open_or_rolling,
         COUNT(*) FILTER (
           WHERE verification_status IN ('officially_verified', 'awaiting_verification')
             AND opens_at IS NOT NULL AND opens_at > NOW()
         ) AS upcoming,
         COUNT(*) FILTER (
           WHERE verification_status = 'expired' OR (deadline_at IS NOT NULL AND deadline_at < NOW() AND is_rolling = FALSE)
         ) AS closed,
         COUNT(*) FILTER (
           WHERE verification_status IN ('officially_verified', 'awaiting_verification')
             AND is_rolling = FALSE AND opens_at IS NULL AND deadline_at IS NULL
         ) AS unconfirmed_cycle
       FROM v_verified_opportunities_public`,
    );
    const cycleRow = cycleRes.rows[0];

    const categoryRes = await this.db.query<{ category: string; cnt: string | number }>(
      `SELECT category, COUNT(*) AS cnt
       FROM opportunities
       WHERE verification_status IN ('officially_verified', 'awaiting_verification')
       GROUP BY category`,
    );
    const byCategory: Record<string, number> = {};
    for (const row of categoryRes.rows) {
      byCategory[row.category] = Number(row.cnt ?? 0);
    }

    const sectorRes = await this.db.query<{ sector: string; cnt: string | number }>(
      `SELECT sector, COUNT(*) AS cnt
       FROM opportunities
       WHERE verification_status IN ('officially_verified', 'awaiting_verification')
       GROUP BY sector`,
    );
    const bySector: Record<string, number> = {};
    for (const row of sectorRes.rows) {
      bySector[row.sector] = Number(row.cnt ?? 0);
    }

    const regionRes = await this.db.query<{ region_code: string; cnt: string | number }>(
      `SELECT region_code, COUNT(*) AS cnt
       FROM opportunities
       WHERE verification_status IN ('officially_verified', 'awaiting_verification')
       GROUP BY region_code
       ORDER BY cnt DESC, region_code ASC
       LIMIT 40`,
    );

    return {
      totalOpportunities: officiallyVerified + awaitingVerification + expired + rejected,
      officiallyVerified,
      awaitingVerification,
      expired,
      rejected,
      openOrRolling: Number(cycleRow?.open_or_rolling ?? 0),
      upcoming: Number(cycleRow?.upcoming ?? 0),
      closed: Number(cycleRow?.closed ?? 0),
      unconfirmedCycle: Number(cycleRow?.unconfirmed_cycle ?? 0),
      byCategory,
      bySector,
      topRegions: regionRes.rows.map((r) => ({
        regionCode: r.region_code,
        count: Number(r.cnt ?? 0),
      })),
    };
  }

  async getOpportunityDetail(id: string): Promise<{
    opportunity: OpportunityDTO;
    verificationHistory: Array<{
      verificationId: string;
      previousStatus: string | null;
      newStatus: string;
      actorType: string;
      actorId: string;
      evidenceUrl: string;
      verifiedAt: string;
      notes: string | null;
    }>;
  } | null> {
    const items = await this.hydrateOpportunityRows([id]);
    const opportunity = items[0];
    if (!opportunity) return null;

    const histRes = await this.db.query<{
      verification_id: string;
      previous_status: string | null;
      new_status: string;
      actor_type: string;
      actor_id: string;
      evidence_url: string;
      verified_at: string | Date;
      notes: string | null;
    }>(
      `SELECT verification_id, previous_status, new_status, actor_type, actor_id,
              evidence_url, verified_at, notes
       FROM verification_history
       WHERE opportunity_id = $1
       ORDER BY verified_at DESC`,
      [id],
    );

    return {
      opportunity,
      verificationHistory: histRes.rows.map((h) => ({
        verificationId: h.verification_id,
        previousStatus: h.previous_status,
        newStatus: h.new_status,
        actorType: h.actor_type,
        actorId: h.actor_id,
        evidenceUrl: h.evidence_url,
        verifiedAt: new Date(h.verified_at).toISOString(),
        notes: h.notes,
      })),
    };
  }
}
