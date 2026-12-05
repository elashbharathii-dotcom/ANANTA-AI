import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AutonomousScholarshipAgent } from '../src/agents/autonomousScholarshipAgent.js';
import { EnterpriseDataIntelligenceSuite } from '../src/agents/dataIntelligenceAgents.js';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { resetRateLimitBuckets } from '../src/ingestion/complianceGate.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';
import { VERIFIED_SCHOLARSHIP_SEEDS, seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

const ADMIN_TOKEN = 'test_admin_task7_national_16c';

describe('Task 1-7: National Scale Scholarship Intelligence, Deduplication Audit & Connector Sync', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let agent: AutonomousScholarshipAgent;
  let suite: EnterpriseDataIntelligenceSuite;

  beforeAll(async () => {
    resetRateLimitBuckets();
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: ADMIN_TOKEN,
      AUTH_SECRET: 'test_auth_task7_secret_16c',
    });
    app = await createServerApp({ db, env, logger: false });
    agent = new AutonomousScholarshipAgent(db);
    suite = new EnterpriseDataIntelligenceSuite(db);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('seeds >= 150 verified official Indian scholarship & fellowship records with idempotent warm re-seed and zero false duplicates', async () => {
    expect(VERIFIED_SCHOLARSHIP_SEEDS.length).toBeGreaterThanOrEqual(150);

    const warmSeed = await seedVerifiedScholarships(db);
    expect(warmSeed.inserted).toBe(0);
    expect(warmSeed.unchanged).toBeGreaterThanOrEqual(150);

    const summaryRes = await app.inject({
      method: 'GET',
      url: '/api/v1/data-quality/summary',
    });
    expect(summaryRes.statusCode).toBe(200);
    const summary = summaryRes.json();
    expect(summary.totalScholarships).toBeGreaterThanOrEqual(150);
    expect(summary.verifiedScholarships).toBeGreaterThanOrEqual(150);
    expect(summary.duplicateRecordsDetected).toBe(0);
    expect(summary.governmentSourcesCount).toBeGreaterThanOrEqual(20);
    expect(summary.sampleFixturesDisplayedAsVerified).toBe(false);
    expect(typeof summary.upcomingScholarships).toBe('number');
  });

  it('prevents false-positive duplicate flags (Degree vs Diploma) and archives real duplicates non-destructively with audit log', async () => {
    const repo = new OpportunityRepository(db);
    const catalog = await repo.listOpportunities({ limit: 400 });
    const target = catalog.items.find((o) => o.sourceUrl.includes('scholarships.gov.in')) ?? catalog.items[0]!;

    // Verify AICTE Pragati Degree and Diploma are NOT falsely clustered as duplicates
    const initialDups = await suite.duplicateDetection.findDuplicates();
    const pragatiCluster = initialDups.find((c) => c.items.some((i) => i.title.includes('Pragati')));
    expect(pragatiCluster).toBeUndefined();

    // Insert a realistic cross-source near-duplicate copy (different provider string + different key -> unique fingerprint)
    const dupRes = await repo.upsertIngestedDraft(
      {
        sourceId: 'nsp_india',
        externalSourceKey: 'nsp_dup_test_copy_2025',
        title: target.title,
        provider: `${target.provider} (Portal Mirror)`,
        sector: target.sector,
        category: 'scholarship',
        regionCode: target.regionCode,
        geographicScopeType: 'national',
        targetRoles: ['student'],
        whoCanApply: { en: 'Eligible Indian students matching central/state norms' },
        summary: target.summary,
        benefitSummary: target.benefitSummary,
        canonicalSourceUrl: 'https://scholarships.gov.in/dup-test',
        applicationUrl: 'https://scholarships.gov.in/dup-test',
        ruleSourceCitation: 'NSP mirror copy for duplicate audit verification',
        requiredDocuments: [],
        steps: ['Apply on official portal'],
        eligibilityRule: target.eligibilityRule,
        isRolling: true,
        cycleLabel: '2025-26',
        academicYear: '2025-26',
        provenance: {
          connectorId: 'curated_official_baseline',
          sourceType: 'central_govt',
          sourceRecordId: 'nsp_dup_test_copy_2025',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'manual_document_import', actorId: 'test_curator' },
    );
    expect(dupRes.opportunityId).not.toBe(target.id);

    const dupClustersBefore = await suite.duplicateDetection.findDuplicates();
    expect(dupClustersBefore.some((c) => c.items.some((i) => i.id === dupRes.opportunityId))).toBe(true);

    // Resolve via admin endpoint cleanly without deleting row
    const resolveRes = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/data-intelligence/resolve-duplicate',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      payload: {
        canonicalOpportunityId: target.id,
        duplicateOpportunityId: dupRes.opportunityId,
        reason: 'Verified duplicate mirror record during test audit',
        similarityScore: 0.98,
      },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json().archived).toBe(true);

    // Must preserve DB row while removing from live clusters and writing audit trail
    const dbCheck = await db.query<{ archived_duplicate_of: string | null }>(
      `SELECT archived_duplicate_of FROM opportunities WHERE id = $1`,
      [dupRes.opportunityId],
    );
    expect(dbCheck.rows[0]?.archived_duplicate_of).toBe(target.id);

    const auditCheck = await db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM duplicate_resolution_logs WHERE duplicate_opportunity_id = $1`,
      [dupRes.opportunityId],
    );
    expect(Number(auditCheck.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(1);

    const dupClustersAfter = await suite.duplicateDetection.findDuplicates();
    expect(dupClustersAfter.some((c) => c.items.some((i) => i.id === dupRes.opportunityId))).toBe(false);
  });

  it('detects deadline and eligibility rule changes and logs them cleanly in opportunity_change_logs', async () => {
    const repo = new OpportunityRepository(db);
    const first = (await repo.listOpportunities({ limit: 5 })).items[0]!;

    const deadlineCheck = await agent.detectDeadlineChanges(first.id, {
      opensAtIso: '2026-07-01T00:00:00.000Z',
      deadlineAtIso: '2026-11-30T23:59:59.000Z',
      renewalDeadlineAtIso: '2026-12-15T23:59:59.000Z',
      deadlineSource: 'scholarships.gov.in official notice',
    });
    expect(deadlineCheck.changed).toBe(true);

    const eligCheck = await agent.detectEligibilityChanges(first.id, {
      type: 'rule',
      id: 'updated_income_check',
      field: 'annualHouseholdIncomeInr',
      operator: 'lte',
      value: 900000,
      label: 'Updated income ceiling <= Rs 9,00,000',
    });
    expect(eligCheck.changed).toBe(true);

    const changesRes = await app.inject({
      method: 'GET',
      url: '/api/v1/intelligence/changes',
    });
    expect(changesRes.statusCode).toBe(200);
    const changes = changesRes.json().changes as Array<{ opportunity_id: string; change_type: string }>;
    expect(changes.some((c) => c.opportunity_id === first.id && c.change_type === 'deadline_changed')).toBe(true);
    expect(changes.some((c) => c.opportunity_id === first.id && c.change_type === 'eligibility_changed')).toBe(true);
  });

  it('records source_sync_logs safely and enforces per-source rate limit tokens on connector checks', async () => {
    resetRateLimitBuckets();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/sources/check-connectors',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      payload: {
        performNetworkCheck: false,
        sourceIds: ['nsp_india', 'aicte_india', 'ugc_aicte_institutional'],
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.checkedCount).toBe(3);

    const logCount = await db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM source_sync_logs WHERE source_id IN ('nsp_india', 'aicte_india', 'ugc_aicte_institutional')`,
    );
    expect(Number(logCount.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(3);
  });

  it('returns detailed match explanations, non-applicable reasons, financial assistance & action report', async () => {
    const reportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/personalized-report',
      payload: {
        profile: {
          gender: 'female',
          regionCode: 'IN-TN',
          domicileState: 'IN-TN',
          annualHouseholdIncomeInr: 220000,
          educationLevel: 'ug',
          courseType: 'engineering',
          academicScorePercent: 84,
          attendedGovtSchool: true,
        },
        availableDocTypes: ['income_certificate', 'domicile_certificate'],
      },
    });
    expect(reportRes.statusCode).toBe(200);
    const report = reportRes.json();
    expect(report.eligibleCount).toBeGreaterThan(0);
    expect(Array.isArray(report.topEligible)).toBe(true);
    expect(report.topEligible[0]).toHaveProperty('financialAssistanceAdvertised');
    expect(report.topEligible[0]).toHaveProperty('officialApplicationUrl');
    expect(report.topEligible[0]).toHaveProperty('missingDocuments');
    expect(report.topEligible[0]).toHaveProperty('notApplicableReasons');
    expect(Array.isArray(report.notApplicableSample)).toBe(true);
    if (report.notApplicableSample.length > 0) {
      expect(report.notApplicableSample[0].notApplicableReasons.length).toBeGreaterThan(0);
    }
    expect(report.nextBestAction?.action).toBeTruthy();
  });
});
