import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import type { AiModelProvider } from '../src/core/aiProvider.js';
import { AnantaCoreOrchestrator } from '../src/core/anantaCore.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { mapDataGovRecordToDraft } from '../src/ingestion/connectors/dataGovInConnector.js';
import { IngestionPipeline } from '../src/ingestion/pipeline.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';

describe('Ingestion Verification Workflow, Discovery Agent & API Endpoints', () => {
  let db: SqlDatabase;
  let repo: OpportunityRepository;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    repo = new OpportunityRepository(db);
  });

  afterAll(async () => {
    await db.close();
  });

  it('ingests drafts into awaiting_verification, deduplicates unchanged payloads, verifies cleanly, and sweeps expired deadlines', async () => {
    const pipeline = new IngestionPipeline(db);
    const sampleOpenFuture = new Date(Date.now() + 30 * 86400_000).toISOString();
    const pastDeadline = new Date(Date.now() - 2 * 86400_000).toISOString();

    const mapped = mapDataGovRecordToDraft('ogd_test_resource', {
      record_id: 'ogd_rec_001',
      scheme_name: 'Tamil Nadu Micro Irrigation Farmer Assistance',
      ministry: 'Ministry of Agriculture',
      category: 'agricultural_scheme',
      region_code: 'IN-TN',
      target_roles: ['farmer'],
      official_url: 'https://data.gov.in/catalog/irrigation-test',
      summary: 'Capital support for drip and sprinkler irrigation equipment.',
      benefit_summary: 'Subsidy assistance on micro-irrigation unit installation.',
      deadline_at: sampleOpenFuture,
    });
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;

    const firstSync = await pipeline.syncFromDraftBatch('data_gov_in', [mapped.draft], {
      mode: 'automated_sync',
    });
    expect(firstSync.syncStatus).toBe('succeeded');
    expect(firstSync.recordsInserted).toBe(1);

    // Re-running identical payload deduplicates without creating another row
    const secondSync = await pipeline.syncFromDraftBatch('data_gov_in', [mapped.draft], {
      mode: 'automated_sync',
    });
    expect(secondSync.recordsInserted).toBe(0);
    expect(secondSync.recordsUpdated).toBe(0);

    const queue = await repo.listVerificationQueue();
    expect(queue).toHaveLength(1);
    const oppId = queue[0]!.id;

    // Human reviewer approves against allowlisted official URL
    const verified = await repo.verifyOrRejectOpportunity(oppId, {
      decision: 'officially_verified',
      actorId: 'reviewer_01',
      evidenceUrl: 'https://data.gov.in/catalog/irrigation-test',
      notes: 'Verified against OGD dataset record.',
    });
    expect(verified.newStatus).toBe('officially_verified');

    const detail = await repo.getOpportunityDetail(oppId);
    expect(detail?.opportunity.verificationStatus).toBe('officially_verified');
    expect(detail?.opportunity.isSampleFixture).toBe(false);
    expect(detail?.verificationHistory.length).toBeGreaterThanOrEqual(2);

    // Expired opportunity test: ingest past-deadline manual NSP entry and run sweeper
    const expiredOutcome = await repo.upsertIngestedDraft(
      {
        externalSourceKey: 'nsp_old_cycle_test',
        sourceId: 'nsp_india',
        title: 'Closed Merit Scholarship Cycle Test',
        provider: 'NSP Test Circular',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Higher Education Students'],
        whoCanApply: { en: 'Students matching official circular rules' },
        summary: 'Expired cycle test entry for deadline sweeper verification.',
        benefitSummary: 'Tuition reimbursement.',
        canonicalSourceUrl: 'https://scholarships.gov.in/public/circular-expired-test',
        integrationMode: 'guided_portal',
        steps: ['Apply on portal'],
        simpleSteps: [],
        commonQuestions: [],
        eligibilityRule: {
          type: 'rule',
          id: 'r_open_nsp',
          field: 'regionCode',
          operator: 'exists',
          label: 'Residency region provided',
          isHardRequirement: false,
        },
        ruleSourceCitation: 'https://scholarships.gov.in/public/circular-expired-test',
        educationLevels: [],
        requiredDocuments: [],
        cycleLabel: 'AY 2024-25',
        deadlineAtIso: pastDeadline,
        isRolling: false,
        provenance: {
          connectorId: 'nsp_manual',
          sourceType: 'central_govt',
          sourceRecordId: 'nsp_old_cycle_test',
          fetchedAt: Date.now(),
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'manual_document_import', actorId: 'curator_01' },
    );

    const sweptCount = await repo.sweepExpiredDeadlines();
    expect(sweptCount).toBe(1);
    const expiredDetail = await repo.getOpportunityDetail(expiredOutcome.opportunityId);
    expect(expiredDetail?.opportunity.verificationStatus).toBe('expired');
  });

  it('serves API endpoints with admin RBAC, grounded Discovery Agent results, honest empty state, and circuit-breaker fallback', async () => {
    const env = loadEnv({
      PORT: '8787',
      ADMIN_API_TOKEN: 'super_secret_admin_token_for_tests_1234',
      CORS_ORIGIN: 'http://localhost:5173',
    });
    const app = await createServerApp({ db, env, logger: false });

    const health = await app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');

    // Admin endpoint rejects unauthenticated caller
    const unauthQueue = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/verification-queue',
    });
    expect(unauthQueue.statusCode).toBe(401);

    // Discovery query matches farmer irrigation in Tamil Nadu cleanly
    const discoveryMatch = await app.inject({
      method: 'POST',
      url: '/api/v1/discovery/query',
      payload: {
        scrubbedQuery: 'farm irrigation in Tamil Nadu',
        includePendingVerification: true,
      },
    });
    expect(discoveryMatch.statusCode).toBe(200);
    const matchBody = discoveryMatch.json();
    expect(matchBody.executionMode).toBe('deterministic_local');
    expect(matchBody.data.results).toHaveLength(1);
    expect(matchBody.data.results[0].opportunity.title).toContain('Irrigation');
    expect(matchBody.data.results[0].opportunity.isSampleFixture).toBe(false);

    // Discovery query returns honest empty state without hallucinating
    const discoveryEmpty = await app.inject({
      method: 'POST',
      url: '/api/v1/discovery/query',
      payload: {
        scrubbedQuery: 'quantum astronaut lunar residency grant',
      },
    });
    expect(discoveryEmpty.statusCode).toBe(200);
    expect(discoveryEmpty.json().data.results).toHaveLength(0);
    expect(discoveryEmpty.json().data.emptyStateGuidance.message).toContain(
      'does not invent',
    );

    // Verify zero-PII audit event recorded
    const auditRes = await db.query<{ cnt: string | number }>(
      'SELECT COUNT(*) AS cnt FROM core_audit_events',
    );
    expect(Number(auditRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(2);

    // Verify circuit-breaker / degraded fallback when an AI provider throws
    const flakyProvider: AiModelProvider = {
      providerId: 'mock_flaky_ai',
      async parseDiscoveryFilters() {
        throw new Error('Upstream provider timeout');
      },
    };
    const core = new AnantaCoreOrchestrator(db, flakyProvider);
    const degraded = await core.runDiscovery({
      scrubbedQuery: 'irrigation farmer',
      deadlineFilter: 'all',
      includePendingVerification: true,
      includeExpired: false,
      limit: 20,
      aiConsentGranted: true,
    });
    expect(degraded.executionMode).toBe('degraded_deterministic');
    expect(degraded.data.results).toHaveLength(1);

    await app.close();
  });
});
