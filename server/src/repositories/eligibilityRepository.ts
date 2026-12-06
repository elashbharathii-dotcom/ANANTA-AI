import type { SqlDatabase } from '../db/database.js';
import type { OpportunityDTO } from '../domain/contracts.js';
import {
  computeProfileSnapshotHash,
  evaluateOpportunityEligibility,
  type Stage5EligibilityEvaluation,
  type Stage5EligibilityStatus,
} from '../engine/eligibilityEngine.js';
import { OpportunityRepository } from './opportunityRepository.js';

export interface SavedEligibilityAssessmentRow {
  assessmentId: string;
  syncSubjectId: string;
  opportunityId: string;
  title: string;
  provider: string;
  category: string;
  regionCode: string;
  benefitSummary: string;
  eligibilityStatus: Stage5EligibilityStatus;
  eligibilityLabel: string;
  whyQualifies: string;
  satisfiedConditions: string[];
  unmetConditions: string[];
  unverifiedConditions: string[];
  missingFields: string[];
  missingDocuments: Array<{ docType: string; label: string; mandatory: boolean }>;
  applicationPeriodStatus: string;
  officialSource: Record<string, unknown>;
  officialApplicationUrl: string | null;
  explanationText: string | null;
  reassessmentReason: string | null;
  matchScore: number;
  assessedAt: string;
}

export interface EligibilityMatchHistoryRow {
  historyId: string;
  opportunityId: string;
  title: string;
  provider: string;
  previousStatus: string | null;
  newStatus: Stage5EligibilityStatus;
  triggerEvent: string;
  satisfiedConditions: string[];
  unmetConditions: string[];
  unverifiedConditions: string[];
  missingDocuments: Array<{ docType: string; label: string; mandatory: boolean }>;
  applicationPeriodStatus: string;
  assessedAt: string;
}

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return (val as T) ?? fallback;
}

export class EligibilityAssessmentRepository {
  private readonly oppRepo: OpportunityRepository;

  constructor(private readonly db: SqlDatabase) {
    this.oppRepo = new OpportunityRepository(db);
  }

  /**
   * Loads the persisted student profile and document readiness/verified documents
   * into a deterministic profile signal object.
   */
  async loadStudentSignalsFromDb(syncSubjectId: string): Promise<{
    found: boolean;
    userId: string | null;
    profile: Record<string, unknown>;
    availableDocTypes: string[];
    scholarshipInterests: string[];
    onboardingCompleted: boolean;
    onboardingStep: number;
    profileCompletionPercent: number;
  }> {
    const profRes = await this.db.query<Record<string, unknown>>(
      `SELECT * FROM student_profiles WHERE sync_subject_id = $1::uuid LIMIT 1`,
      [syncSubjectId],
    );
    const row = profRes.rows[0];
    if (!row) {
      return {
        found: false,
        userId: null,
        profile: {},
        availableDocTypes: [],
        scholarshipInterests: [],
        onboardingCompleted: false,
        onboardingStep: 1,
        profileCompletionPercent: 0,
      };
    }

    const docsMetaRes = await this.db.query<{ doc_type: string }>(
      `SELECT DISTINCT doc_type FROM student_document_metadata WHERE sync_subject_id = $1::uuid`,
      [syncSubjectId],
    );

    const docReadinessObj = parseJsonSafe<Record<string, string>>(row.document_readiness, {});
    const readyDocTypes = Object.entries(docReadinessObj)
      .filter(([, st]) => st === 'ready')
      .map(([dt]) => dt);
    const allDocTypes = Array.from(new Set([...readyDocTypes, ...docsMetaRes.rows.map((d) => d.doc_type)]));

    const circumstances = Array.isArray(row.family_circumstances)
      ? (row.family_circumstances as string[])
      : [];
    const eligCats = Array.isArray(row.eligibility_categories)
      ? (row.eligibility_categories as string[])
      : [];
    const mergedTags = new Set([...circumstances, ...eligCats]);

    const normalizedGender =
      row.gender === 'female' || row.gender === 'male' || row.gender === 'other'
        ? row.gender
        : undefined;

    const dobStr =
      row.date_of_birth instanceof Date
        ? row.date_of_birth.toISOString().slice(0, 10)
        : typeof row.date_of_birth === 'string'
          ? row.date_of_birth
          : undefined;

    return {
      found: true,
      userId: row.user_id ? String(row.user_id) : null,
      profile: {
        age: row.age !== null && row.age !== undefined ? Number(row.age) : undefined,
        dateOfBirth: dobStr,
        gender: normalizedGender,
        regionCode: row.state_code ? String(row.state_code) : undefined,
        domicileState: row.domicile_state
          ? String(row.domicile_state)
          : row.state_code
            ? String(row.state_code)
            : undefined,
        annualHouseholdIncomeInr:
          row.annual_household_income_inr !== null && row.annual_household_income_inr !== undefined
            ? Number(row.annual_household_income_inr)
            : undefined,
        educationLevel: row.education_level ? String(row.education_level) : undefined,
        courseType: row.course_type ? String(row.course_type) : undefined,
        institutionName: row.institution_name ? String(row.institution_name) : undefined,
        socialCategory: row.social_category ? String(row.social_category) : undefined,
        eligibilityCategories: eligCats,
        academicScorePercent:
          row.academic_score_percent !== null && row.academic_score_percent !== undefined
            ? Number(row.academic_score_percent)
            : undefined,
        hasDisabilityCertificate:
          row.disability_status !== null && row.disability_status !== undefined
            ? Boolean(row.disability_status)
            : undefined,
        disabilityPercent:
          row.disability_percent !== null && row.disability_percent !== undefined
            ? Number(row.disability_percent)
            : undefined,
        isOrphanOrDefenseWard: mergedTags.has('orphan_or_defense_ward'),
        attendedGovtSchool: mergedTags.has('govt_school_alumni'),
      },
      availableDocTypes: allDocTypes,
      scholarshipInterests: Array.isArray(row.scholarship_interests)
        ? (row.scholarship_interests as string[])
        : [],
      onboardingCompleted: Boolean(row.onboarding_completed),
      onboardingStep: Number(row.onboarding_step ?? 1),
      profileCompletionPercent: Number(row.profile_completion_percent ?? 0),
    };
  }

  /**
   * Evaluates and persists eligibility assessments for a student across the full
   * verified catalog (or a specific scholarship) and records match history whenever
   * assessment status changes or an explicit manual check runs.
   */
  async evaluateAndPersistForStudent(input: {
    syncSubjectId: string;
    userId?: string | null;
    profileOverride?: Record<string, unknown>;
    availableDocTypesOverride?: string[];
    opportunityId?: string;
    triggerEvent: 'manual_evaluation' | 'profile_updated' | 'document_updated' | 'recommendation_sync';
    recordAllHistory?: boolean;
  }): Promise<{
    assessedCount: number;
    historyRecordedCount: number;
    profileSnapshotHash: string;
    results: Array<{
      opportunity: OpportunityDTO;
      evaluation: Stage5EligibilityEvaluation;
    }>;
  }> {
    const dbSignals = await this.loadStudentSignalsFromDb(input.syncSubjectId);
    const effectiveProfile = input.profileOverride ?? dbSignals.profile;
    const effectiveDocs = input.availableDocTypesOverride ?? dbSignals.availableDocTypes;
    const effectiveUserId = input.userId ?? dbSignals.userId;
    const snapshotHash = computeProfileSnapshotHash(effectiveProfile, effectiveDocs);

    let opportunities: OpportunityDTO[] = [];
    if (input.opportunityId) {
      const detail = await this.oppRepo.getOpportunityDetail(input.opportunityId);
      if (detail) opportunities = [detail.opportunity];
    } else {
      const { items } = await this.oppRepo.listOpportunities({ limit: 1000 });
      opportunities = items;
    }

    const existingRes = await this.db.query<{
      opportunity_id: string;
      eligibility_status: string;
      profile_snapshot_hash: string | null;
    }>(
      `SELECT opportunity_id, eligibility_status, profile_snapshot_hash
       FROM eligibility_assessments
       WHERE sync_subject_id = $1::uuid`,
      [input.syncSubjectId],
    );
    const prevMap = new Map(existingRes.rows.map((r) => [r.opportunity_id, r]));

    const results: Array<{
      opportunity: OpportunityDTO;
      evaluation: Stage5EligibilityEvaluation;
    }> = [];
    let historyRecordedCount = 0;

    await this.db.transaction(async (tx) => {
      for (const opp of opportunities) {
        const evaluation = evaluateOpportunityEligibility(opp, effectiveProfile, effectiveDocs);
        results.push({ opportunity: opp, evaluation });

        const prev = prevMap.get(opp.id);
        const reasonsCombined = [
          ...evaluation.satisfiedConditions,
          ...evaluation.unmetConditions,
          ...evaluation.unverifiedConditions,
        ];

        await tx.query(
          `INSERT INTO eligibility_assessments (
             sync_subject_id, user_id, opportunity_id, eligibility_status,
             reasons, missing_fields, required_documents, official_application_url,
             satisfied_conditions, unmet_conditions, unverified_conditions,
             missing_documents, application_period_status, official_source,
             explanation_text, profile_snapshot_hash, reassessment_reason, match_score
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4,
             $5::jsonb, $6::jsonb, $7::jsonb, $8,
             $9::jsonb, $10::jsonb, $11::jsonb,
             $12::jsonb, $13, $14::jsonb,
             $15, $16, $17, $18
           )
           ON CONFLICT (sync_subject_id, opportunity_id)
           DO UPDATE SET
             user_id = COALESCE(EXCLUDED.user_id, eligibility_assessments.user_id),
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
             profile_snapshot_hash = EXCLUDED.profile_snapshot_hash,
             reassessment_reason = EXCLUDED.reassessment_reason,
             match_score = EXCLUDED.match_score,
             assessed_at = NOW()`,
          [
            input.syncSubjectId,
            effectiveUserId,
            opp.id,
            evaluation.status,
            JSON.stringify(reasonsCombined),
            JSON.stringify(evaluation.missingFields),
            JSON.stringify(opp.requiredDocuments),
            evaluation.officialSource.applicationUrl,
            JSON.stringify(evaluation.satisfiedConditions),
            JSON.stringify(evaluation.unmetConditions),
            JSON.stringify(evaluation.unverifiedConditions),
            JSON.stringify(evaluation.missingDocuments),
            evaluation.applicationPeriodStatus,
            JSON.stringify(evaluation.officialSource),
            evaluation.whyQualifies,
            snapshotHash,
            input.triggerEvent,
            evaluation.matchScore,
          ],
        );

        const statusChanged = !prev || prev.eligibility_status !== evaluation.status;
        const shouldRecordHistory =
          statusChanged ||
          Boolean(input.recordAllHistory) ||
          (input.triggerEvent === 'profile_updated' && prev.profile_snapshot_hash !== snapshotHash && evaluation.status === 'eligible');

        if (shouldRecordHistory) {
          await tx.query(
            `INSERT INTO eligibility_match_history (
               sync_subject_id, user_id, opportunity_id, previous_status, new_status,
               trigger_event, satisfied_conditions, unmet_conditions, unverified_conditions,
               missing_documents, application_period_status, official_source, profile_snapshot_hash
             ) VALUES (
               $1::uuid, $2::uuid, $3::uuid, $4, $5,
               $6, $7::jsonb, $8::jsonb, $9::jsonb,
               $10::jsonb, $11, $12::jsonb, $13
             )`,
            [
              input.syncSubjectId,
              effectiveUserId,
              opp.id,
              prev?.eligibility_status ?? null,
              evaluation.status,
              input.triggerEvent,
              JSON.stringify(evaluation.satisfiedConditions),
              JSON.stringify(evaluation.unmetConditions),
              JSON.stringify(evaluation.unverifiedConditions),
              JSON.stringify(evaluation.missingDocuments),
              evaluation.applicationPeriodStatus,
              JSON.stringify(evaluation.officialSource),
              snapshotHash,
            ],
          );
          historyRecordedCount += 1;
        }
      }
    });

    return {
      assessedCount: results.length,
      historyRecordedCount,
      profileSnapshotHash: snapshotHash,
      results,
    };
  }

  async saveExplanationText(
    syncSubjectId: string,
    opportunityId: string,
    explanationText: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE eligibility_assessments
       SET explanation_text = $3
       WHERE sync_subject_id = $1::uuid AND opportunity_id = $2::uuid`,
      [syncSubjectId, opportunityId, explanationText],
    );
  }

  async listSavedAssessments(
    syncSubjectId: string,
    opts?: { status?: Stage5EligibilityStatus; limit?: number; offset?: number },
  ): Promise<{ items: SavedEligibilityAssessmentRow[]; counts: Record<Stage5EligibilityStatus, number> }> {
    const countsRes = await this.db.query<{ eligibility_status: Stage5EligibilityStatus; cnt: string | number }>(
      `SELECT eligibility_status, COUNT(*) AS cnt
       FROM eligibility_assessments
       WHERE sync_subject_id = $1::uuid
       GROUP BY eligibility_status`,
      [syncSubjectId],
    );
    const counts: Record<Stage5EligibilityStatus, number> = {
      eligible: 0,
      possibly_eligible: 0,
      more_information_required: 0,
      not_eligible: 0,
      eligibility_cannot_be_verified: 0,
    };
    for (const r of countsRes.rows) {
      counts[r.eligibility_status] = Number(r.cnt ?? 0);
    }

    const params: unknown[] = [syncSubjectId];
    let statusFilterSql = '';
    if (opts?.status) {
      params.push(opts.status);
      statusFilterSql = `AND ea.eligibility_status = $${params.length}`;
    }
    const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 600);
    const offset = Math.max(opts?.offset ?? 0, 0);
    params.push(limit, offset);

    const res = await this.db.query<{
      assessment_id: string;
      sync_subject_id: string;
      opportunity_id: string;
      title: string;
      provider: string;
      category: string;
      region_code: string;
      benefit_summary: string;
      eligibility_status: Stage5EligibilityStatus;
      reasons: unknown;
      missing_fields: unknown;
      satisfied_conditions: unknown;
      unmet_conditions: unknown;
      unverified_conditions: unknown;
      missing_documents: unknown;
      application_period_status: string;
      official_source: unknown;
      official_application_url: string | null;
      explanation_text: string | null;
      reassessment_reason: string | null;
      match_score: string | number | null;
      assessed_at: string | Date;
    }>(
      `SELECT ea.assessment_id, ea.sync_subject_id, ea.opportunity_id,
              o.title, o.provider, o.category, o.region_code, o.benefit_summary,
              ea.eligibility_status, ea.reasons, ea.missing_fields,
              ea.satisfied_conditions, ea.unmet_conditions, ea.unverified_conditions,
              ea.missing_documents, ea.application_period_status, ea.official_source,
              ea.official_application_url, ea.explanation_text, ea.reassessment_reason,
              ea.match_score, ea.assessed_at
       FROM eligibility_assessments ea
       JOIN opportunities o ON o.id = ea.opportunity_id
       WHERE ea.sync_subject_id = $1::uuid
         ${statusFilterSql}
       ORDER BY ea.match_score DESC, ea.assessed_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    const labelMap: Record<Stage5EligibilityStatus, string> = {
      eligible: 'Eligible',
      possibly_eligible: 'Potentially eligible',
      not_eligible: 'Not eligible',
      more_information_required: 'Requires additional information',
      eligibility_cannot_be_verified: 'Eligibility cannot be verified',
    };

    const items: SavedEligibilityAssessmentRow[] = res.rows.map((r) => ({
      assessmentId: r.assessment_id,
      syncSubjectId: r.sync_subject_id,
      opportunityId: r.opportunity_id,
      title: r.title,
      provider: r.provider,
      category: r.category,
      regionCode: r.region_code,
      benefitSummary: r.benefit_summary,
      eligibilityStatus: r.eligibility_status,
      eligibilityLabel: labelMap[r.eligibility_status] ?? r.eligibility_status,
      whyQualifies: r.explanation_text ?? '',
      satisfiedConditions: parseJsonSafe<string[]>(r.satisfied_conditions, []),
      unmetConditions: parseJsonSafe<string[]>(r.unmet_conditions, []),
      unverifiedConditions: parseJsonSafe<string[]>(r.unverified_conditions, []),
      missingFields: parseJsonSafe<string[]>(r.missing_fields, []),
      missingDocuments: parseJsonSafe<Array<{ docType: string; label: string; mandatory: boolean }>>(
        r.missing_documents,
        [],
      ),
      applicationPeriodStatus: r.application_period_status,
      officialSource: parseJsonSafe<Record<string, unknown>>(r.official_source, {}),
      officialApplicationUrl: r.official_application_url,
      explanationText: r.explanation_text,
      reassessmentReason: r.reassessment_reason,
      matchScore: Number(r.match_score ?? 0),
      assessedAt: new Date(r.assessed_at).toISOString(),
    }));

    return { items, counts };
  }

  async listMatchHistory(
    syncSubjectId: string,
    opts?: { opportunityId?: string; limit?: number },
  ): Promise<EligibilityMatchHistoryRow[]> {
    const params: unknown[] = [syncSubjectId];
    let oppSql = '';
    if (opts?.opportunityId) {
      params.push(opts.opportunityId);
      oppSql = `AND h.opportunity_id = $${params.length}::uuid`;
    }
    const limit = Math.min(Math.max(opts?.limit ?? 60, 1), 250);
    params.push(limit);

    const res = await this.db.query<{
      history_id: string;
      opportunity_id: string;
      title: string;
      provider: string;
      previous_status: string | null;
      new_status: Stage5EligibilityStatus;
      trigger_event: string;
      satisfied_conditions: unknown;
      unmet_conditions: unknown;
      unverified_conditions: unknown;
      missing_documents: unknown;
      application_period_status: string;
      assessed_at: string | Date;
    }>(
      `SELECT h.history_id, h.opportunity_id, o.title, o.provider,
              h.previous_status, h.new_status, h.trigger_event,
              h.satisfied_conditions, h.unmet_conditions, h.unverified_conditions,
              h.missing_documents, h.application_period_status, h.assessed_at
       FROM eligibility_match_history h
       JOIN opportunities o ON o.id = h.opportunity_id
       WHERE h.sync_subject_id = $1::uuid
         ${oppSql}
       ORDER BY h.assessed_at DESC
       LIMIT $${params.length}`,
      params,
    );

    return res.rows.map((r) => ({
      historyId: r.history_id,
      opportunityId: r.opportunity_id,
      title: r.title,
      provider: r.provider,
      previousStatus: r.previous_status,
      newStatus: r.new_status,
      triggerEvent: r.trigger_event,
      satisfiedConditions: parseJsonSafe<string[]>(r.satisfied_conditions, []),
      unmetConditions: parseJsonSafe<string[]>(r.unmet_conditions, []),
      unverifiedConditions: parseJsonSafe<string[]>(r.unverified_conditions, []),
      missingDocuments: parseJsonSafe<Array<{ docType: string; label: string; mandatory: boolean }>>(
        r.missing_documents,
        [],
      ),
      applicationPeriodStatus: r.application_period_status,
      assessedAt: new Date(r.assessed_at).toISOString(),
    }));
  }
}
