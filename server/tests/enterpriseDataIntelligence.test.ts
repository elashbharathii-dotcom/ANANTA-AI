import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { EnterpriseDataIntelligenceSuite } from '../src/agents/dataIntelligenceAgents.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { CsvDatasetImporter } from '../src/ingestion/csvImporter.js';
import { seedVerifiedScholarships, VERIFIED_SCHOLARSHIP_SEEDS } from '../src/seed/verifiedScholarships.js';

const ADMIN_TOKEN = 'test_enterprise_admin_token_16chars';

describe('ANANTA Enterprise Data Intelligence — Comprehensive Catalog, Multi-Format CSVs, 10 Agents & Quality QA', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let suite: EnterpriseDataIntelligenceSuite;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: ADMIN_TOKEN,
      AUTH_SECRET: 'test_hmac_auth_secret_at_least_16',
    });
    app = await createServerApp({ db, env, logger: false });
    suite = new EnterpriseDataIntelligenceSuite(db);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('populates India-wide scholarship catalog across categories, exposes compatibility SQL views, and supports sub-category/verifiedOnly discovery', async () => {
    expect(VERIFIED_SCHOLARSHIP_SEEDS.length).toBeGreaterThanOrEqual(20);

    // Check relational compatibility views over authoritative tables
    const viewsRes = await db.query<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM scholarships`);
    expect(Number(viewsRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(18);

    const sourcesViewRes = await db.query<{ cnt: string | number }>(`SELECT COUNT(*) AS cnt FROM official_sources`);
    expect(Number(sourcesViewRes.rows[0]?.cnt ?? 0)).toBeGreaterThanOrEqual(15);

    // Query fellowship specialization with verifiedOnly=true
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/discovery/query',
      payload: {
        scrubbedQuery: '',
        scholarshipSubCategory: 'research_fellowship',
        verifiedOnly: true,
        academicYear: '2025-26',
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      data: { results: Array<{ opportunity: { title: string; verificationStatus: string } }> };
    };
    expect(body.data.results.length).toBeGreaterThanOrEqual(2);
    expect(body.data.results.every((r) => r.opportunity.verificationStatus === 'officially_verified')).toBe(true);
    expect(body.data.results.some((r) => r.opportunity.title.includes('NFSC') || r.opportunity.title.includes('INSPIRE'))).toBe(true);
  });

  it('imports all 9 uploaded CSV datasets idempotently, skips SHA-256 duplicates, rejects commodity CSVs, and preserves incomplete opportunity rows', async () => {
    const firstImport = await suite.databaseIngestion.ingestAllDatasets();
    expect(firstImport.totalFiles).toBe(9);

    // Confirm historical matrix + Rajya Sabha datasets processed cleanly
    const postMatricReport = firstImport.reports.find((r) => r.fileName === 'Post_Matric_Scholarship.csv');
    const vidyasiriReport = firstImport.reports.find((r) => r.fileName === 'Vidyasiri.csv');
    const rs265Report = firstImport.reports.find((r) => r.fileName === 'RS_Session_265_AU_769_C.csv');
    const rs267PragatiReport = firstImport.reports.find((r) => r.fileName === 'RS_Session_267_AU_3577_A_to_D.csv');
    const totalScholReport = firstImport.reports.find((r) => r.fileName === 'Total_Scholarships_0.csv');
    const dupTotalScholReport = firstImport.reports.find((r) => r.fileName === 'Total_Scholarships_0 (1).csv');

    expect(postMatricReport?.detectedSchemaType).toBe('district_year_matrix_stats');
    expect(postMatricReport?.historicalStatRows).toBeGreaterThanOrEqual(200);
    expect(vidyasiriReport?.detectedSchemaType).toBe('district_year_matrix_stats');
    expect(rs265Report?.historicalStatRows).toBe(5);
    expect(rs267PragatiReport?.historicalStatRows).toBe(3);

    // One of Total_Scholarships_0 / (1) imports, the identical duplicate gets duplicate_skipped!
    const pairReports = [totalScholReport, dupTotalScholReport].filter(Boolean);
    expect(pairReports).toHaveLength(2);
    expect(pairReports.some((r) => r?.status === 'duplicate_skipped')).toBe(true);
    expect(pairReports.some((r) => r?.historicalStatRows && r.historicalStatRows > 0)).toBe(true);

    // Re-running importAllLocalDatasets must skip every already-imported hash cleanly (0 new inserts)
    const replayImport = await suite.databaseIngestion.ingestAllDatasets();
    expect(replayImport.reports.every((r) => r.status === 'duplicate_skipped')).toBe(true);

    // Non-scholarship AGMARKNET commodity CSV must be cleanly rejected
    const importer = new CsvDatasetImporter(db);
    const commodityCsv = 'State,District,Market,Commodity,Variety,Grade,Arrival_Date,Min_x0020_Price,Max_x0020_Price,Modal_x0020_Price\nOdisha,Mayurbhanja,Baripada,Bitter gourd,Local,FAQ,04/12/2026,4000,6000,4400\n';
    const commodityRes = await importer.importCsvContent('market_prices.csv', commodityCsv);
    expect(commodityRes.status).toBe('rejected_non_scholarship');

    // Catalog CSV with missing fields is NOT discarded — preserved as awaiting_verification / information_incomplete
    const partialCatalogCsv =
      'scheme_name,ministry,official_url,benefit_amount,income_limit,deadline,academic_year\n' +
      'State Innovation Fellowship Partial Draft,Department of Higher Education,https://scholarships.gov.in,Rs 18000 per year,350000,,2025-26\n';
    const partialRes = await importer.importCsvContent('partial_catalog.csv', partialCatalogCsv);
    expect(partialRes.status).toBe('partial_incomplete');
    expect(partialRes.insertedRows).toBe(1);
    expect(partialRes.incompleteRows).toBe(1);
  });

  it('executes all 10 agents: discovery, extraction, verification, duplicate detection, deterministic eligibility + match cache, deadline expiry & notifications, recommendations, and quality audit', async () => {
    const scholarships = await suite.scholarshipDiscovery.search({ verifiedOnly: true });
    expect(scholarships.length).toBeGreaterThanOrEqual(15);

    const welfareSchemes = await suite.schemeDiscovery.discoverWelfareAndFellowships('IN-KA');
    expect(welfareSchemes.some((s) => s.title.includes('Vidyasiri'))).toBe(true);

    const extracted = suite.dataExtraction.normalizeRawRecord({
      scheme_name: 'Test Merit Support',
      official_url: 'https://scholarships.gov.in',
    });
    expect(extracted.missingMandatoryFields).toContain('closing_deadline');
    expect(extracted.completenessScore).toBeLessThan(100);

    // Verify metadata completeness & domain check
    const firstId = scholarships[0]!.id;
    const metaAudit = await suite.sourceVerification.auditOpportunityMetadata(firstId);
    expect(metaAudit.allowedDomainValid).toBe(true);

    // Duplicate detection returns array without crashing
    const dups = await suite.duplicateDetection.findDuplicates();
    expect(Array.isArray(dups)).toBe(true);

    // Eligibility matching + user_opportunity_matches cache persistence
    const subjectId = '33333333-3333-4000-8000-333333333333';
    const matches = await suite.eligibilityRules.evaluateForProfile(
      {
        gender: 'female',
        educationLevel: 'undergraduate',
        courseType: 'engineering',
        regionCode: 'IN-TN',
        annualHouseholdIncomeInr: 250000,
        academicScorePercent: 85,
      },
      ['identity_proof', 'income_certificate', 'academic_transcript'],
      subjectId,
    );
    expect(matches.some((m) => m.eligibilityStatus === 'eligible' || m.eligibilityStatus === 'possibly_eligible')).toBe(true);

    const cachedRes = await db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM user_opportunity_matches WHERE sync_subject_id = $1`,
      [subjectId],
    );
    expect(Number(cachedRes.rows[0]?.cnt ?? 0)).toBeGreaterThan(5);

    // Recommendation ranking returns prioritized matches
    const topRecs = await suite.recommendation.recommendTop(
      { gender: 'female', annualHouseholdIncomeInr: 200000, socialCategory: 'sc', regionCode: 'IN-KA' },
      ['identity_proof'],
      5,
    );
    expect(topRecs.length).toBeGreaterThan(0);

    // Deadline monitoring & expired deadline sweep
    const pastDeadlineOppId = firstId;
    await db.query(
      `UPDATE deadlines SET deadline_at = NOW() - INTERVAL '2 days', is_rolling = FALSE WHERE opportunity_id = $1`,
      [pastDeadlineOppId],
    );
    const sweepRes = await suite.runFullMaintenanceSweep({ performNetworkHeadCheck: false });
    expect(sweepRes.deadlineMonitoring.expiredTransitioned).toBeGreaterThanOrEqual(1);
    expect(sweepRes.dataQuality.auditedOpportunities).toBeGreaterThan(0);

    // Verify expired record status updated in DB
    const expRow = await db.query<{ verification_status: string; application_status: string }>(
      `SELECT verification_status, application_status FROM opportunities WHERE id = $1`,
      [pastDeadlineOppId],
    );
    expect(expRow.rows[0]?.verification_status).toBe('expired');
    expect(expRow.rows[0]?.application_status).toBe('expired');
  });

  it('serves /api/v1/intelligence/overview publicly and protects admin CSV/agent endpoints with RBAC', async () => {
    const publicOv = await app.inject({ method: 'GET', url: '/api/v1/intelligence/overview' });
    expect(publicOv.statusCode).toBe(200);
    const ovBody = publicOv.json() as {
      totals: { totalOpportunities: number; historicalCsvRows: number; officialSourcesCount: number };
      datasetImports: Array<{ fileName: string }>;
    };
    expect(ovBody.totals.totalOpportunities).toBeGreaterThanOrEqual(20);
    expect(ovBody.totals.historicalCsvRows).toBeGreaterThan(0);
    expect(ovBody.totals.officialSourcesCount).toBeGreaterThanOrEqual(15);

    const unauthAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/data-intelligence/run-agents',
      payload: {},
    });
    expect(unauthAdmin.statusCode).toBe(401);

    const authAdmin = await app.inject({
      method: 'POST',
      url: '/api/v1/admin/data-intelligence/run-agents',
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      payload: { performNetworkHeadCheck: false },
    });
    expect(authAdmin.statusCode).toBe(200);
  });
});
