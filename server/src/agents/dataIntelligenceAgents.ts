import type { SqlDatabase } from '../db/database.js';
import type { DraftOpportunityInput, OpportunityDTO } from '../domain/contracts.js';
import { CsvDatasetImporter, type CsvImportReport } from '../ingestion/csvImporter.js';
import { OfficialSourceAdapterRegistry } from '../ingestion/sourceAdapters.js';
import { OpportunityRepository, computeDedupeFingerprint } from '../repositories/opportunityRepository.js';
import { NotificationAndChatRepository } from '../repositories/notificationAndChatRepository.js';
import { assertSafeAllowlistedHttpsUrl } from '../security/ssrfGuard.js';
import {
  evaluateFourStateEligibility,
  type EvaluatedScholarshipMatch,
  type ExtractedProfileSignals,
} from './autonomousScholarshipAgent.js';
import { OpportunityDiscoveryAgent } from './opportunityDiscoveryAgent.js';

export type AgentName =
  | 'ScholarshipDiscoveryAgent'
  | 'GovernmentSchemeDiscoveryAgent'
  | 'DataExtractionAgent'
  | 'SourceVerificationAgent'
  | 'DuplicateDetectionAgent'
  | 'EligibilityRulesAgent'
  | 'DatabaseIngestionAgent'
  | 'DeadlineMonitoringAgent'
  | 'RecommendationAgent'
  | 'DataQualityMonitoringAgent';

export interface DuplicateCluster {
  normalizedKey: string;
  similarityScore: number;
  items: Array<{ id: string; title: string; provider: string; regionCode: string; verificationStatus: string }>;
}

export interface SourceRefreshOutcome {
  sourceId: string;
  officialUrl: string;
  checkedAt: string;
  accessible: boolean;
  httpStatus: number | null;
  snapshotHash: string | null;
  changedSinceLastCheck: boolean;
  errorMessage: string | null;
  skippedDueToPolicy?: boolean;
}

export interface EnterpriseIntelligenceOverview {
  totals: {
    totalOpportunities: number;
    verifiedOpportunities: number;
    activeOpportunities: number;
    upcomingOpportunities: number;
    pendingVerification: number;
    expiredOpportunities: number;
    incompleteOpportunities: number;
    upcomingDeadlinesCount: number;
    officialSourcesCount: number;
    governmentSourcesCount: number;
    historicalCsvRows: number;
    educationStatisticsRows: number;
    datasetImportsCount: number;
    duplicateRecordsDetected: number;
    openQualityIssues: number;
  };
  lastSynchronization: string | null;
  sources: Array<{
    sourceId: string;
    organisationName: string;
    officialUrl: string;
    sourceCategory: string;
    accessMethod: string;
    reliabilityStatus: string;
    lastSuccessfulSync: string | null;
    consecutiveFailures: number;
    lastErrorDetails: string | null;
  }>;
  datasetImports: CsvImportReport[];
  historicalStatisticsSummary: Array<{
    datasetName: string;
    fileName: string;
    metricCategory: string;
    recordCount: number;
    academicYears: string[];
    totalBeneficiaries: number;
    totalAmountValue: number;
    amountUnit: string;
  }>;
  historicalSampleRecords: Array<{
    recordId: string;
    datasetName: string;
    stateName: string | null;
    districtName: string | null;
    academicYear: string | null;
    levelOrScheme: string;
    beneficiariesCount: number | null;
    amountValue: number | null;
    amountUnit: string | null;
    isSummaryRow: boolean;
  }>;
  qualityIssues: Array<{
    issueId: string;
    entityType: string;
    entityId: string;
    severity: string;
    issueCode: string;
    description: string;
    detectedAt: string;
  }>;
}

function normalizeTokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !['for', 'the', 'and', 'scheme', 'scholarship', 'students'].includes(t)),
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersect = 0;
  for (const item of a) {
    if (b.has(item)) intersect += 1;
  }
  const union = a.size + b.size - intersect;
  return union === 0 ? 0 : intersect / union;
}

/**
 * 1. Scholarship Discovery Agent
 */
export class ScholarshipDiscoveryAgent {
  private readonly discovery: OpportunityDiscoveryAgent;

  constructor(db: SqlDatabase) {
    this.discovery = new OpportunityDiscoveryAgent(db);
  }

  async search(filters: {
    query?: string;
    regionCode?: string;
    educationLevel?: string;
    scholarshipSubCategory?: string;
    academicYear?: string;
    verifiedOnly?: boolean;
    maxFamilyIncomeInr?: number | null;
    minAwardAmountInr?: number | null;
    deadlineFilter?: 'all' | 'open' | 'closing_soon' | 'rolling' | 'closed';
  }): Promise<OpportunityDTO[]> {
    const out = await this.discovery.discover(
      {
        scrubbedQuery: filters.query ?? '',
        regionCode: filters.regionCode,
        categories: ['scholarship', 'private_scholarship'],
        educationLevel: filters.educationLevel,
        scholarshipSubCategory: filters.scholarshipSubCategory,
        academicYear: filters.academicYear,
        verifiedOnly: Boolean(filters.verifiedOnly),
        maxFamilyIncomeInr: filters.maxFamilyIncomeInr,
        minAwardAmountInr: filters.minAwardAmountInr,
        deadlineFilter: filters.deadlineFilter ?? 'all',
        includePendingVerification: !filters.verifiedOnly,
        includeExpired: filters.deadlineFilter === 'closed',
        limit: 100,
        aiConsentGranted: false,
      },
      {
        aiProvider: { providerId: 'deterministic_only', parseDiscoveryFilters: async () => ({ keywords: [], categories: [] }) },
        allowAiProvider: false,
        timeoutMs: 2500,
      },
    );
    return out.result.results.map((r) => r.opportunity);
  }
}

/**
 * 2. Government Scheme Discovery Agent
 */
export class GovernmentSchemeDiscoveryAgent {
  private readonly discovery: OpportunityDiscoveryAgent;

  constructor(db: SqlDatabase) {
    this.discovery = new OpportunityDiscoveryAgent(db);
  }

  async discoverWelfareAndFellowships(regionCode?: string): Promise<OpportunityDTO[]> {
    const out = await this.discovery.discover(
      {
        scrubbedQuery: '',
        regionCode,
        sector: 'government',
        categories: ['government_scheme', 'financial_assistance', 'scholarship', 'agricultural_scheme'],
        deadlineFilter: 'all',
        verifiedOnly: false,
        includePendingVerification: true,
        includeExpired: false,
        limit: 100,
        aiConsentGranted: false,
      },
      {
        aiProvider: { providerId: 'deterministic_only', parseDiscoveryFilters: async () => ({ keywords: [], categories: [] }) },
        allowAiProvider: false,
        timeoutMs: 2500,
      },
    );
    return out.result.results.map((r) => r.opportunity);
  }
}

/**
 * 3. Data Extraction Agent (Deterministic normalization without inventing missing fields)
 */
export class DataExtractionAgent {
  normalizeRawRecord(raw: Record<string, unknown>): {
    normalizedTitle: string;
    normalizedProvider: string;
    academicYear: string;
    missingMandatoryFields: string[];
    completenessScore: number;
  } {
    const title = String(raw.title ?? raw.scheme_name ?? raw.scholarship_name ?? '').trim();
    const provider = String(raw.provider ?? raw.ministry ?? raw.department ?? '').trim();
    const url = String(raw.canonicalSourceUrl ?? raw.official_url ?? raw.source_url ?? '').trim();
    const benefit = String(raw.benefitSummary ?? raw.benefit ?? raw.amount ?? '').trim();
    const academicYear = String(raw.academicYear ?? raw.academic_year ?? '2025-26').trim();

    const missing: string[] = [];
    if (!title) missing.push('title');
    if (!provider) missing.push('provider');
    if (!url || !url.startsWith('https://')) missing.push('official_https_url');
    if (!benefit) missing.push('benefit_amount');
    if (!raw.deadlineAtIso && !raw.deadline && !raw.isRolling) missing.push('closing_deadline');
    if (!raw.opensAtIso && !raw.opening_date) missing.push('opening_date');
    if (!raw.eligibilityRule && !raw.maxFamilyIncomeInr) missing.push('eligibility_rules');

    const score = Math.max(0, Math.round(((7 - missing.length) / 7) * 100));
    return {
      normalizedTitle: title || 'Untitled Scheme Candidate',
      normalizedProvider: provider || 'Unspecified Source Organisation',
      academicYear,
      missingMandatoryFields: missing,
      completenessScore: score,
    };
  }
}

/**
 * 4. Source Verification Agent (Independent metadata & safe accessibility verification;
 * NEVER marks AI-extracted records officially_verified automatically and NEVER bypasses restrictions)
 */
export class SourceVerificationAgent {
  private readonly repo: OpportunityRepository;
  private readonly adapters: OfficialSourceAdapterRegistry;

  constructor(private readonly db: SqlDatabase) {
    this.repo = new OpportunityRepository(db);
    this.adapters = new OfficialSourceAdapterRegistry(db);
  }

  async auditOpportunityMetadata(opportunityId: string): Promise<{
    opportunityId: string;
    hasAllCoreFields: boolean;
    missingMetadata: string[];
    allowedDomainValid: boolean;
  }> {
    const detail = await this.repo.getOpportunityDetail(opportunityId);
    if (!detail) throw new Error(`Opportunity ${opportunityId} not found`);
    const opp = detail.opportunity;
    const source = await this.db.query<{ allowed_domains: string[] }>(
      `SELECT allowed_domains FROM opportunity_sources WHERE source_id = (SELECT source_id FROM opportunities WHERE id = $1)`,
      [opportunityId],
    );
    const allowedDomains = source.rows[0]?.allowed_domains ?? [];
    let allowedDomainValid = false;
    try {
      assertSafeAllowlistedHttpsUrl(opp.sourceUrl, allowedDomains);
      allowedDomainValid = true;
    } catch {
      allowedDomainValid = false;
    }

    const missingMetadata: string[] = [];
    if (!opp.sourceUrl) missingMetadata.push('official_source_url');
    if (!opp.provider) missingMetadata.push('source_organization');
    if (!opp.academicYear) missingMetadata.push('academic_year');
    if (!opp.lastVerifiedAt) missingMetadata.push('last_verified_date');
    if (!opp.opensAt) missingMetadata.push('opening_date');
    if (!opp.deadlineAt) missingMetadata.push('closing_date');
    if (!opp.benefitSummary) missingMetadata.push('benefit_amount');
    if (!opp.requiredDocuments.length) missingMetadata.push('required_documents');

    return {
      opportunityId,
      hasAllCoreFields: missingMetadata.length === 0 && allowedDomainValid,
      missingMetadata,
      allowedDomainValid,
    };
  }

  async refreshOfficialSources(options?: {
    performNetworkHeadCheck?: boolean;
    timeoutMs?: number;
  }): Promise<SourceRefreshOutcome[]> {
    const sources = await this.repo.listSources();
    const outcomes: SourceRefreshOutcome[] = [];
    const doNetwork = Boolean(options?.performNetworkHeadCheck);

    for (const src of sources) {
      const checkedAt = new Date().toISOString();
      let accessible = false;
      let httpStatus: number | null = null;
      let snapshotHash: string | null = null;
      let errorMessage: string | null = null;
      let changedSinceLastCheck = false;

      if (!doNetwork) {
        const res = await this.adapters.runSyncWithAudit(src, {
          performNetworkCheck: false,
          timeoutMs: options?.timeoutMs,
        });
        outcomes.push({
          sourceId: src.sourceId,
          officialUrl: src.officialUrl,
          checkedAt: res.checkedAt,
          accessible: false,
          httpStatus: res.httpStatus,
          snapshotHash: res.snapshotHash,
          changedSinceLastCheck: false,
          errorMessage: 'Scheduled offline policy verification completed (network HEAD probe disabled).',
          skippedDueToPolicy: true,
        });
        continue;
      }

      try {
        const prev = await this.db.query<{ last_snapshot_hash: string | null }>(
          `SELECT last_snapshot_hash FROM opportunity_sources WHERE source_id = $1`,
          [src.sourceId],
        );
        const res = await this.adapters.runSyncWithAudit(src, {
          performNetworkCheck: true,
          timeoutMs: options?.timeoutMs ?? 5000,
          maxRetries: 1,
        });
        changedSinceLastCheck = Boolean(
          prev.rows[0]?.last_snapshot_hash &&
            res.snapshotHash &&
            prev.rows[0].last_snapshot_hash !== res.snapshotHash,
        );
        outcomes.push({
          sourceId: src.sourceId,
          officialUrl: src.officialUrl,
          checkedAt: res.checkedAt,
          accessible: res.accessible,
          httpStatus: res.httpStatus,
          snapshotHash: res.snapshotHash,
          changedSinceLastCheck,
          errorMessage: res.accessible ? null : res.reason,
        });
      } catch (err) {
        accessible = false;
        errorMessage = err instanceof Error ? err.message : 'Network/TLS probe failed safely';
        outcomes.push({
          sourceId: src.sourceId,
          officialUrl: src.officialUrl,
          checkedAt,
          accessible,
          httpStatus,
          snapshotHash,
          changedSinceLastCheck,
          errorMessage,
        });
      }
    }

    return outcomes;
  }
}

/**
 * 5. Duplicate Detection Agent
 */
export class DuplicateDetectionAgent {
  constructor(private readonly db: SqlDatabase) {}

  async findDuplicates(similarityThreshold = 0.88): Promise<DuplicateCluster[]> {
    const res = await this.db.query<{
      id: string;
      external_source_key: string;
      title: string;
      provider: string;
      region_code: string;
      canonical_source_url: string;
      verification_status: string;
      education_levels: string[];
      allowed_categories: string[];
    }>(
      `SELECT id, external_source_key, title, provider, region_code, canonical_source_url,
              verification_status, education_levels, allowed_categories
       FROM opportunities
       WHERE verification_status <> 'rejected'
         AND archived_duplicate_of IS NULL
       ORDER BY title ASC`,
    );

    const rows = res.rows;
    const clusters: DuplicateCluster[] = [];
    const seenIds = new Set<string>();

    const extractDistinctQualifiers = (title: string): string => {
      const lower = title.toLowerCase();
      const markers: string[] = [];
      for (const kw of [
        'degree', 'diploma', 'pre-matric', 'pre matric', 'post-matric', 'post matric',
        'single girl child', 'undergraduate', 'postgraduate', 'doctoral', 'phd', 'jrf',
        'sc ', ' st ', ' obc ', ' ews ', ' minority ', ' disability', ' oversea',
      ]) {
        if (lower.includes(kw)) markers.push(kw.trim());
      }
      return markers.sort().join(',');
    };

    const urlHostOf = (rawUrl: string): string => {
      try {
        return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        return '';
      }
    };

    // 1. Exact deterministic match by (provider + title + region) OR exact external_source_key
    const byFp = new Map<string, typeof rows>();
    for (const r of rows) {
      const fp = computeDedupeFingerprint(r.provider, r.title, r.region_code);
      const list = byFp.get(fp) ?? [];
      list.push(r);
      byFp.set(fp, list);
    }
    for (const [fp, group] of byFp.entries()) {
      if (group.length > 1) {
        group.forEach((g) => seenIds.add(g.id));
        clusters.push({
          normalizedKey: fp,
          similarityScore: 1,
          items: group.map((g) => ({
            id: g.id,
            title: g.title,
            provider: g.provider,
            regionCode: g.region_code,
            verificationStatus: g.verification_status,
          })),
        });
      }
    }

    // 2. High-confidence normalized name + official URL host match (prevents Degree/Diploma/Category false positives)
    const tokenized = rows.map((r) => ({
      row: r,
      tokens: normalizeTokens(r.title),
      qualifiers: extractDistinctQualifiers(r.title),
      host: urlHostOf(r.canonical_source_url),
      provNorm: r.provider.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
    }));
    for (let i = 0; i < tokenized.length; i += 1) {
      const a = tokenized[i]!;
      if (seenIds.has(a.row.id)) continue;
      const matches: typeof rows = [a.row];
      let bestSim = 0;

      for (let j = i + 1; j < tokenized.length; j += 1) {
        const b = tokenized[j]!;
        if (seenIds.has(b.row.id)) continue;
        if (a.row.region_code !== b.row.region_code) continue;
        if (a.qualifiers !== b.qualifiers) continue;
        if (a.host && b.host && a.host !== b.host && a.provNorm !== b.provNorm) continue;

        const sim = jaccardSimilarity(a.tokens, b.tokens);
        if (sim >= similarityThreshold) {
          matches.push(b.row);
          bestSim = Math.max(bestSim, sim);
        }
      }

      if (matches.length > 1) {
        matches.forEach((m) => seenIds.add(m.id));
        clusters.push({
          normalizedKey: Array.from(a.tokens).slice(0, 4).join('_'),
          similarityScore: Number(bestSim.toFixed(2)),
          items: matches.map((g) => ({
            id: g.id,
            title: g.title,
            provider: g.provider,
            regionCode: g.region_code,
            verificationStatus: g.verification_status,
          })),
        });
      }
    }

    return clusters;
  }

  /**
   * Archives a duplicate opportunity non-destructively while recording immutable audit logs.
   */
  async archiveDuplicateWithAudit(input: {
    primaryId: string;
    duplicateId: string;
    resolvedBy: string;
    similarityScore?: number;
    details?: string;
  }): Promise<{ archived: boolean; primaryId: string; duplicateId: string }> {
    return this.db.transaction(async (tx) => {
      const dupRes = await tx.query<{
        id: string;
        title: string;
        provider: string;
        external_source_key: string;
        canonical_source_url: string;
        verification_status: string;
        content_hash: string;
      }>(
        `SELECT id, title, provider, external_source_key, canonical_source_url, verification_status, content_hash
         FROM opportunities WHERE id = $1`,
        [input.duplicateId],
      );
      const dup = dupRes.rows[0];
      if (!dup) throw new Error(`Duplicate opportunity ${input.duplicateId} not found`);

      await tx.query(
        `UPDATE opportunities
         SET archived_duplicate_of = $2,
             verification_status = 'rejected',
             updated_at = NOW()
         WHERE id = $1`,
        [input.duplicateId, input.primaryId],
      );

      await tx.query(
        `INSERT INTO duplicate_resolution_logs (
           primary_opportunity_id, duplicate_opportunity_id, provider, scheme_key,
           normalized_title, official_url, match_method, similarity_score,
           resolution_action, resolved_by, details
         ) VALUES ($1, $2, $3, $4, $5, $6, 'provider_title_url', $7, 'archived_duplicate', $8, $9)`,
        [
          input.primaryId,
          input.duplicateId,
          dup.provider,
          dup.external_source_key,
          dup.title.toLowerCase().trim(),
          dup.canonical_source_url,
          input.similarityScore ?? 1,
          input.resolvedBy,
          input.details ?? 'Duplicate archived cleanly with audit history preserved.',
        ],
      );

      await tx.query(
        `INSERT INTO verification_history (
           opportunity_id, previous_status, new_status, actor_type, actor_id,
           evidence_url, content_hash_at_review, notes
         ) VALUES ($1, $2, 'rejected', 'ingestion_pipeline', $3, $4, $5, $6)`,
        [
          input.duplicateId,
          dup.verification_status,
          input.resolvedBy,
          dup.canonical_source_url,
          dup.content_hash,
          `Archived as duplicate of ${input.primaryId}`,
        ],
      );

      return { archived: true, primaryId: input.primaryId, duplicateId: input.duplicateId };
    });
  }
}

/**
 * 6. Eligibility Rules Agent (Deterministic 4-state matching + non-PII match cache)
 */
export class EligibilityRulesAgent {
  private readonly repo: OpportunityRepository;

  constructor(private readonly db: SqlDatabase) {
    this.repo = new OpportunityRepository(db);
  }

  async evaluateForProfile(
    profile: ExtractedProfileSignals,
    availableDocTypes: string[],
    syncSubjectId?: string,
  ): Promise<EvaluatedScholarshipMatch[]> {
    const { items } = await this.repo.listOpportunities({ limit: 100 });
    const matches: EvaluatedScholarshipMatch[] = [];

    for (const opp of items) {
      const evalRes = evaluateFourStateEligibility(
        opp.eligibilityRule,
        profile as Record<string, unknown>,
        opp.regionCode,
      );
      const availSet = new Set(availableDocTypes);
      const missingDocumentTypes = opp.requiredDocuments
        .filter((d) => d.mandatory && !availSet.has(d.docType))
        .map((d) => d.label);

      const recScore =
        (evalRes.status === 'eligible'
          ? 85
          : evalRes.status === 'possibly_eligible'
            ? 65
            : evalRes.status === 'more_information_required'
              ? 45
              : 10) +
        (opp.verificationStatus === 'officially_verified' ? 10 : 0) -
        Math.min(20, missingDocumentTypes.length * 4);

      const matchObj: EvaluatedScholarshipMatch = {
        opportunity: opp,
        eligibilityStatus: evalRes.status,
        eligibilityLabel: evalRes.label,
        eligibilityReasons: evalRes.reasons,
        missingProfileFields: evalRes.missingFields,
        missingDocumentTypes,
        recommendationScore: Number(Math.max(0, Math.min(100, recScore)).toFixed(1)),
      };
      matches.push(matchObj);

      if (syncSubjectId && /^[0-9a-f-]{36}$/i.test(syncSubjectId)) {
        const dbStatus =
          evalRes.status === 'more_information_required'
            ? 'more_info_required'
            : evalRes.status;
        await this.db.query(
          `INSERT INTO user_opportunity_matches (
             sync_subject_id, opportunity_id, eligibility_status, match_score,
             reasons, missing_fields, missing_documents
           ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)
           ON CONFLICT (sync_subject_id, opportunity_id)
           DO UPDATE SET
             eligibility_status = EXCLUDED.eligibility_status,
             match_score = EXCLUDED.match_score,
             reasons = EXCLUDED.reasons,
             missing_fields = EXCLUDED.missing_fields,
             missing_documents = EXCLUDED.missing_documents,
             evaluated_at = NOW()`,
          [
            syncSubjectId,
            opp.id,
            dbStatus,
            matchObj.recommendationScore,
            JSON.stringify(matchObj.eligibilityReasons),
            JSON.stringify(matchObj.missingProfileFields),
            JSON.stringify(matchObj.missingDocumentTypes),
          ],
        );
      }
    }

    return matches;
  }
}

/**
 * 7. Database Ingestion Agent
 */
export class DatabaseIngestionAgent {
  private readonly importer: CsvDatasetImporter;
  private readonly repo: OpportunityRepository;

  constructor(db: SqlDatabase) {
    this.importer = new CsvDatasetImporter(db);
    this.repo = new OpportunityRepository(db);
  }

  async ingestAllDatasets(): Promise<{ totalFiles: number; reports: CsvImportReport[] }> {
    return this.importer.importAllLocalDatasets();
  }

  async ingestCsv(fileName: string, content: string): Promise<CsvImportReport> {
    return this.importer.importCsvContent(fileName, content);
  }

  async ingestValidatedDraft(draft: DraftOpportunityInput, actorId: string) {
    return this.repo.upsertIngestedDraft(draft, { mode: 'manual_document_import', actorId });
  }
}

/**
 * 8. Deadline Monitoring Agent
 */
export class DeadlineMonitoringAgent {
  private readonly repo: OpportunityRepository;
  private readonly notifRepo: NotificationAndChatRepository;

  constructor(private readonly db: SqlDatabase) {
    this.repo = new OpportunityRepository(db);
    this.notifRepo = new NotificationAndChatRepository(db);
  }

  async monitorAndNotify(now: Date = new Date()): Promise<{
    expiredTransitioned: number;
    closingSoonFlagged: number;
    notificationsDispatched: number;
  }> {
    const expiredTransitioned = await this.repo.sweepExpiredDeadlines(now);

    const soonDeadline = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const closingSoonRes = await this.db.query<{
      id: string;
      title: string;
      deadline_at: string | Date;
    }>(
      `SELECT o.id, o.title, d.deadline_at
       FROM opportunities o
       JOIN deadlines d ON d.opportunity_id = o.id AND d.is_current_cycle = TRUE
       WHERE o.verification_status IN ('officially_verified', 'awaiting_verification')
         AND d.is_rolling = FALSE
         AND d.deadline_at IS NOT NULL
         AND d.deadline_at >= $1
         AND d.deadline_at <= $2`,
      [now.toISOString(), soonDeadline],
    );

    for (const row of closingSoonRes.rows) {
      await this.db.query(
        `UPDATE opportunities SET application_status = 'closing_soon', updated_at = NOW() WHERE id = $1`,
        [row.id],
      );
    }

    // Generate deduplicated deadline alerts for users tracking or saving opportunities
    const subjectsRes = await this.db.query<{ sync_subject_id: string }>(
      `SELECT DISTINCT sync_subject_id FROM saved_opportunities
       UNION
       SELECT DISTINCT sync_subject_id FROM user_applications`,
    );
    let notificationsDispatched = 0;
    for (const s of subjectsRes.rows) {
      const inserted = await this.notifRepo.generateDeadlineAlertsForSubject(s.sync_subject_id);
      notificationsDispatched += inserted;
    }

    return {
      expiredTransitioned,
      closingSoonFlagged: closingSoonRes.rows.length,
      notificationsDispatched,
    };
  }
}

/**
 * 9. Recommendation Agent
 */
export class RecommendationAgent {
  private readonly eligibilityAgent: EligibilityRulesAgent;

  constructor(db: SqlDatabase) {
    this.eligibilityAgent = new EligibilityRulesAgent(db);
  }

  async recommendTop(
    profile: ExtractedProfileSignals,
    availableDocTypes: string[],
    limit = 8,
  ): Promise<EvaluatedScholarshipMatch[]> {
    const all = await this.eligibilityAgent.evaluateForProfile(profile, availableDocTypes);
    return all
      .filter((m) => m.eligibilityStatus !== 'not_eligible')
      .sort((a, b) => b.recommendationScore - a.recommendationScore)
      .slice(0, limit);
  }
}

/**
 * 10. Data Quality Monitoring Agent
 */
export class DataQualityMonitoringAgent {
  constructor(private readonly db: SqlDatabase) {}

  async runAudit(): Promise<{
    auditedOpportunities: number;
    issuesDetected: number;
    resolvedCount: number;
    averageCompletenessScore: number;
  }> {
    const res = await this.db.query<{
      id: string;
      title: string;
      verification_status: string;
      application_status: string;
      last_verified_at: string | Date | null;
      benefit_amount_text: string | null;
      data_completeness_score: string | number | null;
      deadline_at: string | Date | null;
      is_rolling: boolean | null;
    }>(
      `SELECT o.id, o.title, o.verification_status, o.application_status,
              o.last_verified_at, o.benefit_amount_text, o.data_completeness_score,
              d.deadline_at, d.is_rolling
       FROM opportunities o
       LEFT JOIN LATERAL (
         SELECT deadline_at, is_rolling FROM deadlines
         WHERE opportunity_id = o.id AND is_current_cycle = TRUE
         ORDER BY created_at DESC LIMIT 1
       ) d ON TRUE
       WHERE o.verification_status <> 'rejected'`,
    );

    const nowMs = Date.now();
    const staleCutoffMs = 90 * 24 * 60 * 60 * 1000;
    let issuesDetected = 0;
    let totalCompleteness = 0;

    for (const row of res.rows) {
      totalCompleteness += Number(row.data_completeness_score ?? 100);

      if (row.verification_status === 'awaiting_verification') {
        await this.upsertIssue(
          'opportunity',
          row.id,
          'info',
          'PENDING_VERIFICATION',
          `"${row.title}" is awaiting independent verification against its official portal.`,
        );
        issuesDetected += 1;
      } else {
        await this.resolveIssue('opportunity', row.id, 'PENDING_VERIFICATION');
      }

      if (row.last_verified_at && nowMs - new Date(row.last_verified_at).getTime() > staleCutoffMs) {
        await this.upsertIssue(
          'opportunity',
          row.id,
          'warning',
          'VERIFICATION_STALE_90D',
          `"${row.title}" has not been re-verified within the past 90 days.`,
        );
        issuesDetected += 1;
      } else {
        await this.resolveIssue('opportunity', row.id, 'VERIFICATION_STALE_90D');
      }

      if (!row.deadline_at && !row.is_rolling) {
        await this.upsertIssue(
          'opportunity',
          row.id,
          'info',
          'PORTAL_CYCLE_DATES_VARIABLE',
          `"${row.title}" opening/closing dates vary per annual official portal cycle — verify live portal link before submission.`,
        );
        issuesDetected += 1;
      } else {
        await this.resolveIssue('opportunity', row.id, 'PORTAL_CYCLE_DATES_VARIABLE');
      }
    }

    const openRes = await this.db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM data_quality_issues WHERE resolved = FALSE`,
    );
    const resolvedRes = await this.db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM data_quality_issues WHERE resolved = TRUE`,
    );

    return {
      auditedOpportunities: res.rows.length,
      issuesDetected: Number(openRes.rows[0]?.cnt ?? issuesDetected),
      resolvedCount: Number(resolvedRes.rows[0]?.cnt ?? 0),
      averageCompletenessScore:
        res.rows.length > 0 ? Number((totalCompleteness / res.rows.length).toFixed(1)) : 100,
    };
  }

  private async upsertIssue(
    entityType: 'opportunity' | 'source' | 'csv_import',
    entityId: string,
    severity: 'critical' | 'warning' | 'info',
    issueCode: string,
    description: string,
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO data_quality_issues (entity_type, entity_id, severity, issue_code, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (entity_type, entity_id, issue_code)
       DO UPDATE SET severity = EXCLUDED.severity, description = EXCLUDED.description, resolved = FALSE, resolved_at = NULL`,
      [entityType, entityId, severity, issueCode, description],
    );
  }

  private async resolveIssue(entityType: string, entityId: string, issueCode: string): Promise<void> {
    await this.db.query(
      `UPDATE data_quality_issues
       SET resolved = TRUE, resolved_at = NOW()
       WHERE entity_type = $1 AND entity_id = $2 AND issue_code = $3 AND resolved = FALSE`,
      [entityType, entityId, issueCode],
    );
  }
}

/**
 * Facade Orchestrator exposing all 10 agents + Enterprise Data Intelligence summary.
 */
export class EnterpriseDataIntelligenceSuite {
  readonly scholarshipDiscovery: ScholarshipDiscoveryAgent;
  readonly schemeDiscovery: GovernmentSchemeDiscoveryAgent;
  readonly dataExtraction: DataExtractionAgent;
  readonly sourceVerification: SourceVerificationAgent;
  readonly duplicateDetection: DuplicateDetectionAgent;
  readonly eligibilityRules: EligibilityRulesAgent;
  readonly databaseIngestion: DatabaseIngestionAgent;
  readonly deadlineMonitoring: DeadlineMonitoringAgent;
  readonly recommendation: RecommendationAgent;
  readonly dataQuality: DataQualityMonitoringAgent;

  constructor(private readonly db: SqlDatabase) {
    this.scholarshipDiscovery = new ScholarshipDiscoveryAgent(db);
    this.schemeDiscovery = new GovernmentSchemeDiscoveryAgent(db);
    this.dataExtraction = new DataExtractionAgent();
    this.sourceVerification = new SourceVerificationAgent(db);
    this.duplicateDetection = new DuplicateDetectionAgent(db);
    this.eligibilityRules = new EligibilityRulesAgent(db);
    this.databaseIngestion = new DatabaseIngestionAgent(db);
    this.deadlineMonitoring = new DeadlineMonitoringAgent(db);
    this.recommendation = new RecommendationAgent(db);
    this.dataQuality = new DataQualityMonitoringAgent(db);
  }

  async runFullMaintenanceSweep(options?: { performNetworkHeadCheck?: boolean }) {
    const dead = await this.deadlineMonitoring.monitorAndNotify();
    const sources = await this.sourceVerification.refreshOfficialSources({
      performNetworkHeadCheck: Boolean(options?.performNetworkHeadCheck),
    });
    const duplicates = await this.duplicateDetection.findDuplicates();
    const quality = await this.dataQuality.runAudit();
    return {
      executedAt: new Date().toISOString(),
      agentsRun: [
        'DeadlineMonitoringAgent',
        'SourceVerificationAgent',
        'DuplicateDetectionAgent',
        'DataQualityMonitoringAgent',
      ] as AgentName[],
      deadlineMonitoring: dead,
      sourcesChecked: sources.length,
      sourcesAccessible: sources.filter((s) => s.accessible).length,
      duplicateClusters: duplicates,
      dataQuality: quality,
    };
  }

  async getEnterpriseOverview(): Promise<EnterpriseIntelligenceOverview> {
    const [
      oppCounts,
      sourcesRows,
      importsRows,
      histSummaryRows,
      histSampleRows,
      dqRows,
      eduStatsCount,
      lastSyncRow,
      upcomingDeadlinesRow,
      dupClusters,
    ] = await Promise.all([
      this.db.query<{
        total_cnt: string | number;
        verified_cnt: string | number;
        active_cnt: string | number;
        upcoming_cnt: string | number;
        pending_cnt: string | number;
        expired_cnt: string | number;
        incomplete_cnt: string | number;
      }>(`
        SELECT
          COUNT(*) FILTER (WHERE archived_duplicate_of IS NULL AND verification_status <> 'rejected') AS total_cnt,
          COUNT(*) FILTER (WHERE archived_duplicate_of IS NULL AND verification_status = 'officially_verified') AS verified_cnt,
          COUNT(*) FILTER (
            WHERE archived_duplicate_of IS NULL
              AND verification_status IN ('officially_verified', 'awaiting_verification')
              AND application_status NOT IN ('upcoming', 'closed')
          ) AS active_cnt,
          COUNT(*) FILTER (
            WHERE archived_duplicate_of IS NULL
              AND (
                application_status = 'upcoming'
                OR EXISTS (
                  SELECT 1 FROM deadlines d
                  WHERE d.opportunity_id = opportunities.id
                    AND d.is_current_cycle = TRUE
                    AND d.opens_at IS NOT NULL
                    AND d.opens_at > NOW()
                )
              )
              AND verification_status NOT IN ('rejected', 'expired')
          ) AS upcoming_cnt,
          COUNT(*) FILTER (WHERE archived_duplicate_of IS NULL AND verification_status = 'awaiting_verification') AS pending_cnt,
          COUNT(*) FILTER (WHERE archived_duplicate_of IS NULL AND (verification_status = 'expired' OR application_status = 'closed')) AS expired_cnt,
          COUNT(*) FILTER (WHERE archived_duplicate_of IS NULL AND application_status = 'information_incomplete') AS incomplete_cnt
        FROM opportunities
      `),
      this.db.query<{
        source_id: string;
        organisation_name: string;
        official_url: string;
        source_category: string;
        access_method: string;
        source_reliability_status: string;
        last_successful_sync: string | Date | null;
        consecutive_failures: number | null;
        last_error_details: string | null;
      }>(`
        SELECT source_id, organisation_name, official_url, source_category, access_method,
               source_reliability_status, last_successful_sync, consecutive_failures, last_error_details
        FROM opportunity_sources
        ORDER BY source_id ASC
      `),
      this.db.query<{
        import_id: string;
        file_name: string;
        file_hash: string;
        detected_schema_type: string;
        classification: string;
        detected_columns: string[] | string;
        field_mapping: Record<string, string> | string;
        total_rows: number;
        inserted_rows: number;
        updated_rows: number;
        duplicate_rows: number;
        historical_stat_rows: number;
        incomplete_rows: number;
        quarantined_rows: number;
        status: string;
        import_report: { warnings?: string[]; notes?: string } | string;
        imported_at: string | Date;
      }>(`
        SELECT import_id, file_name, file_hash, detected_schema_type, classification,
               detected_columns, field_mapping, total_rows, inserted_rows, updated_rows,
               duplicate_rows, historical_stat_rows, incomplete_rows, quarantined_rows,
               status, import_report, imported_at
        FROM dataset_imports
        ORDER BY imported_at DESC
        LIMIT 30
      `),
      this.db.query<{
        dataset_name: string;
        file_name: string;
        metric_category: string;
        record_cnt: string | number;
        years: string[];
        sum_ben: string | number | null;
        sum_amt: string | number | null;
        amount_unit: string | null;
      }>(`
        SELECT
          dataset_name,
          MIN(file_name) AS file_name,
          MIN(metric_category) AS metric_category,
          COUNT(*) AS record_cnt,
          ARRAY_AGG(DISTINCT academic_year) FILTER (WHERE academic_year IS NOT NULL) AS years,
          COALESCE(SUM(beneficiaries_count) FILTER (WHERE is_summary_row = FALSE), 0) AS sum_ben,
          COALESCE(SUM(amount_value) FILTER (WHERE is_summary_row = FALSE), 0) AS sum_amt,
          MIN(amount_unit) AS amount_unit
        FROM historical_csv_statistics
        GROUP BY dataset_name
        ORDER BY dataset_name ASC
      `),
      this.db.query<{
        record_id: string;
        dataset_name: string;
        state_name: string | null;
        district_name: string | null;
        academic_year: string | null;
        level_or_scheme: string;
        beneficiaries_count: string | number | null;
        amount_value: string | number | null;
        amount_unit: string | null;
        is_summary_row: boolean;
      }>(`
        SELECT record_id, dataset_name, state_name, district_name, academic_year,
               level_or_scheme, beneficiaries_count, amount_value, amount_unit, is_summary_row
        FROM historical_csv_statistics
        ORDER BY imported_at DESC, dataset_name ASC, academic_year DESC NULLS LAST
        LIMIT 40
      `),
      this.db.query<{
        issue_id: string;
        entity_type: string;
        entity_id: string;
        severity: string;
        issue_code: string;
        description: string;
        detected_at: string | Date;
      }>(`
        SELECT issue_id, entity_type, entity_id, severity, issue_code, description, detected_at
        FROM data_quality_issues
        WHERE resolved = FALSE
        ORDER BY (severity = 'critical') DESC, (severity = 'warning') DESC, detected_at DESC
        LIMIT 50
      `),
      this.db.query<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM education_statistics`),
      this.db.query<{ max_ts: string | Date | null }>(`
        SELECT GREATEST(
          (SELECT MAX(last_successful_sync) FROM opportunity_sources),
          (SELECT MAX(imported_at) FROM dataset_imports),
          (SELECT MAX(last_verified_at) FROM opportunities)
        ) AS max_ts
      `),
      this.db.query<{ cnt: string | number }>(`
        SELECT COUNT(*) AS cnt
        FROM deadlines d
        JOIN opportunities o ON o.id = d.opportunity_id
        WHERE o.archived_duplicate_of IS NULL
          AND d.is_current_cycle = TRUE
          AND d.deadline_at IS NOT NULL
          AND d.deadline_at >= NOW()
          AND d.deadline_at <= NOW() + INTERVAL '30 days'
          AND o.verification_status <> 'rejected'
      `),
      this.duplicateDetection.findDuplicates(),
    ]);

    const parseJsonSafe = <T,>(v: unknown, fb: T): T => {
      if (typeof v === 'string') {
        try {
          return JSON.parse(v) as T;
        } catch {
          return fb;
        }
      }
      return (v as T) ?? fb;
    };

    const counts = oppCounts.rows[0]!;
    const histTotalCount = histSummaryRows.rows.reduce((acc, r) => acc + Number(r.record_cnt ?? 0), 0);
    const govSourcesCnt = sourcesRows.rows.filter((s) =>
      ['scholarship_portal', 'government_scheme_portal', 'open_government_data', 'state_portal', 'university_institutional'].includes(
        s.source_category,
      ),
    ).length;
    const dupRowCount = dupClusters.reduce((acc, c) => acc + Math.max(0, c.items.length - 1), 0);

    return {
      totals: {
        totalOpportunities: Number(counts.total_cnt ?? 0),
        verifiedOpportunities: Number(counts.verified_cnt ?? 0),
        activeOpportunities: Number(counts.active_cnt ?? 0),
        upcomingOpportunities: Number(counts.upcoming_cnt ?? 0),
        pendingVerification: Number(counts.pending_cnt ?? 0),
        expiredOpportunities: Number(counts.expired_cnt ?? 0),
        incompleteOpportunities: Number(counts.incomplete_cnt ?? 0),
        upcomingDeadlinesCount: Number(upcomingDeadlinesRow.rows[0]?.cnt ?? 0),
        officialSourcesCount: sourcesRows.rows.length,
        governmentSourcesCount: govSourcesCnt,
        historicalCsvRows: histTotalCount,
        educationStatisticsRows: Number(eduStatsCount.rows[0]?.cnt ?? 0),
        datasetImportsCount: importsRows.rows.length,
        duplicateRecordsDetected: dupRowCount,
        openQualityIssues: dqRows.rows.length,
      },
      lastSynchronization: lastSyncRow.rows[0]?.max_ts
        ? new Date(lastSyncRow.rows[0].max_ts).toISOString()
        : null,
      sources: sourcesRows.rows.map((s) => ({
        sourceId: s.source_id,
        organisationName: s.organisation_name,
        officialUrl: s.official_url,
        sourceCategory: s.source_category,
        accessMethod: s.access_method,
        reliabilityStatus: s.source_reliability_status,
        lastSuccessfulSync: s.last_successful_sync ? new Date(s.last_successful_sync).toISOString() : null,
        consecutiveFailures: Number(s.consecutive_failures ?? 0),
        lastErrorDetails: s.last_error_details,
      })),
      datasetImports: importsRows.rows.map((im) => {
        const rep = parseJsonSafe<{ warnings?: string[]; notes?: string }>(im.import_report, {});
        return {
          importId: im.import_id,
          fileName: im.file_name,
          fileHash: im.file_hash,
          detectedSchemaType: im.detected_schema_type as CsvImportReport['detectedSchemaType'],
          classification: im.classification as CsvImportReport['classification'],
          status: im.status as CsvImportReport['status'],
          detectedColumns: parseJsonSafe<string[]>(im.detected_columns, []),
          fieldMapping: parseJsonSafe<Record<string, string>>(im.field_mapping, {}),
          totalRows: Number(im.total_rows ?? 0),
          insertedRows: Number(im.inserted_rows ?? 0),
          updatedRows: Number(im.updated_rows ?? 0),
          duplicateRows: Number(im.duplicate_rows ?? 0),
          historicalStatRows: Number(im.historical_stat_rows ?? 0),
          incompleteRows: Number(im.incomplete_rows ?? 0),
          quarantinedRows: Number(im.quarantined_rows ?? 0),
          warnings: rep.warnings ?? [],
          notes: rep.notes ?? '',
          importedAt: new Date(im.imported_at).toISOString(),
        };
      }),
      historicalStatisticsSummary: histSummaryRows.rows.map((h) => ({
        datasetName: h.dataset_name,
        fileName: h.file_name,
        metricCategory: h.metric_category,
        recordCount: Number(h.record_cnt ?? 0),
        academicYears: Array.isArray(h.years) ? h.years : [],
        totalBeneficiaries: Number(h.sum_ben ?? 0),
        totalAmountValue: Number(h.sum_amt ?? 0),
        amountUnit: h.amount_unit ?? '',
      })),
      historicalSampleRecords: histSampleRows.rows.map((r) => ({
        recordId: r.record_id,
        datasetName: r.dataset_name,
        stateName: r.state_name,
        districtName: r.district_name,
        academicYear: r.academic_year,
        levelOrScheme: r.level_or_scheme,
        beneficiariesCount: r.beneficiaries_count !== null ? Number(r.beneficiaries_count) : null,
        amountValue: r.amount_value !== null ? Number(r.amount_value) : null,
        amountUnit: r.amount_unit,
        isSummaryRow: Boolean(r.is_summary_row),
      })),
      qualityIssues: dqRows.rows.map((q) => ({
        issueId: q.issue_id,
        entityType: q.entity_type,
        entityId: q.entity_id,
        severity: q.severity,
        issueCode: q.issue_code,
        description: q.description,
        detectedAt: new Date(q.detected_at).toISOString(),
      })),
    };
  }
}
