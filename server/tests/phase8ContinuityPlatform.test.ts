import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AutonomousScholarshipAgent, evaluateFourStateEligibility } from '../src/agents/autonomousScholarshipAgent.js';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { OfficialSourceAdapterRegistry } from '../src/ingestion/sourceAdapters.js';
import { seedHistoricalPragatiBaseline, seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

describe('ANANTA AI Continuity Platform — Phase 1-7 End-to-End Verification', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let agent: AutonomousScholarshipAgent;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    await seedHistoricalPragatiBaseline(db);
    const env = loadEnv({
      ADMIN_API_TOKEN: 'test_admin_continuity_token_16c',
      AUTH_SECRET: 'test_auth_continuity_secret_16c',
    });
    app = await createServerApp({ db, env, logger: false });
    agent = new AutonomousScholarshipAgent(db);
  });

  afterAll(async () => {
    await app.close();
    await db.close();
  });

  it('covers official data sources (NSP, AICTE, UGC, myScheme, education.gov.in, MSJE, Tribal, Minority, States, Universities) & offline adapter verification', async () => {
    const registry = new OfficialSourceAdapterRegistry(db);
    const adapters = registry.listAdapters();
    const domains = adapters.map((a) => a.domain);

    for (const requiredDomain of [
      'scholarships.gov.in',
      'aicte-india.org',
      'ugc.gov.in',
      'myscheme.gov.in',
      'education.gov.in',
      'socialjustice.gov.in',
      'tribal.nic.in',
      'minorityaffairs.gov.in',
      'data.gov.in',
    ]) {
      expect(domains).toContain(requiredDomain);
    }

    const offlineCheck = await adapters[0]!.inspectAndCheck({ performNetworkCheck: false });
    expect(offlineCheck.requiresVerification).toBe(true);
    expect(offlineCheck.recordClassification).toBe('pending_verification');

    const normalized = await agent.readAndNormalizeSource('education_gov_in', {
      title: 'PM-USP Special Scholarship Reference',
      officialUrl: 'https://www.education.gov.in',
    });
    expect(normalized.requiresHumanVerification).toBe(true);
    expect(normalized.missingFields).toContain('deadlineAt');
  });

  it('keeps the exact 2021-22 to 2023-24 AICTE Pragati historical records strictly separate from active scholarships', async () => {
    const histRes = await db.query<{
      financial_year: string;
      degree_beneficiaries: number;
      degree_amount_crore: string | number;
      diploma_beneficiaries: number;
      diploma_amount_crore: string | number;
    }>(
      `SELECT financial_year, degree_beneficiaries, degree_amount_crore,
              diploma_beneficiaries, diploma_amount_crore
       FROM historical_statistics
       ORDER BY financial_year ASC`,
    );

    expect(histRes.rows).toHaveLength(3);
    expect(histRes.rows[0]?.financial_year).toBe('2021-22');
    expect(histRes.rows[0]?.degree_beneficiaries).toBe(9371);
    expect(Number(histRes.rows[0]?.degree_amount_crore)).toBeCloseTo(43.32, 2);
    expect(histRes.rows[2]?.financial_year).toBe('2023-24');
    expect(histRes.rows[2]?.diploma_beneficiaries).toBe(11775);
    expect(Number(histRes.rows[2]?.diploma_amount_crore)).toBeCloseTo(58.87, 2);

    // Must not appear inside opportunities
    const badOppRes = await db.query<{ cnt: string | number }>(
      `SELECT COUNT(*) AS cnt FROM opportunities WHERE title LIKE '%Rajya Sabha Unstarred%'`,
    );
    expect(Number(badOppRes.rows[0]?.cnt ?? 0)).toBe(0);
  });

  it('never declares eligibility when essential information is missing and never makes sensitive attributes mandatory unnecessarily', async () => {
    const scholarships = await agent.discoverNewScholarships('', undefined);
    const csss = scholarships.find((s) => s.title.includes('Central Sector Scheme of Scholarship (CSSS)') || s.title.includes('CSSS'));
    expect(csss).toBeDefined();

    // Missing essential academicScorePercent -> cannot declare 'eligible'
    const partialRes = evaluateFourStateEligibility(
      csss!.eligibilityRule,
      { educationLevel: 'undergraduate', annualHouseholdIncomeInr: 200000 },
      csss!.regionCode,
    );
    expect(partialRes.status).toBe('more_information_required');
    expect(partialRes.missingFields).toContain('academicScorePercent');
    expect(partialRes.missingFields).not.toContain('gender');
    expect(partialRes.missingFields).not.toContain('socialCategory');
    expect(partialRes.missingFields).not.toContain('hasDisabilityCertificate');

    // Full non-sensitive profile for CSSS -> eligible without requiring gender/caste/disability
    const fullRes = evaluateFourStateEligibility(
      csss!.eligibilityRule,
      {
        educationLevel: 'undergraduate',
        annualHouseholdIncomeInr: 200000,
        academicScorePercent: 88,
        domicileState: 'IN-TN',
      },
      csss!.regionCode,
    );
    expect(fullRes.status).toBe('eligible');
  });

  it('executes all 10 autonomous capabilities with auditable agent_activities and enforces authorization before mutating checklists', async () => {
    const subjectId = '44444444-4444-4000-8000-444444444444';
    const portfolioRes = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/eligibility-portfolio',
      payload: {
        profile: {
          age: 19,
          gender: 'female',
          domicileState: 'IN-TN',
          annualHouseholdIncomeInr: 240000,
          educationLevel: 'undergraduate',
          courseType: 'medical',
          institutionName: 'Madras Medical College',
          academicScorePercent: 86,
          attendedGovtSchool: true,
        },
        availableDocTypes: ['identity_proof'],
        userAuthorized: true,
        syncSubjectId: subjectId,
      },
    });
    expect(portfolioRes.statusCode).toBe(200);
    const portfolio = portfolioRes.json() as {
      eligible: Array<{ opportunity: { id: string; title: string } }>;
      potentiallyEligible: Array<unknown>;
      ineligible: Array<unknown>;
      details: Array<{ officialApplicationUrl: string; requiredDocuments: unknown[] }>;
    };
    expect(portfolio.eligible.length).toBeGreaterThanOrEqual(2);
    expect(portfolio.eligible.some((m) => m.opportunity.title.includes('ICMR'))).toBe(true);
    expect(portfolio.details[0]?.officialApplicationUrl).toMatch(/^https:\/\//);

    const targetOppId = portfolio.eligible[0]!.opportunity.id;

    // Without explicit userAuthorized=true, persisting checklist must be blocked (403)
    const blockedChecklist = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/checklist',
      payload: {
        opportunityId: targetOppId,
        persist: true,
        userAuthorized: false,
        syncSubjectId: subjectId,
      },
    });
    expect(blockedChecklist.statusCode).toBe(403);

    // With explicit userAuthorized=true, checklist saves cleanly
    const savedChecklist = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/checklist',
      payload: {
        opportunityId: targetOppId,
        persist: true,
        userAuthorized: true,
        syncSubjectId: subjectId,
      },
    });
    expect(savedChecklist.statusCode).toBe(200);
    expect((savedChecklist.json() as { persisted: boolean }).persisted).toBe(true);

    // Additional capabilities: explainStudentMatch, identifyMissingDocuments, detectDuplicateScholarships, trackDeadlines, recommendNextAction
    const explained = await agent.explainStudentMatch(targetOppId, { educationLevel: 'undergraduate', courseType: 'medical' });
    expect(explained.reasons.length).toBeGreaterThan(0);

    const missingDocs = await agent.identifyMissingDocuments(targetOppId, ['identity_proof']);
    expect(Array.isArray(missingDocs.missingDocuments)).toBe(true);

    await agent.detectDuplicateScholarships();
    await agent.trackDeadlines(subjectId);
    const nextRec = await agent.recommendNextAction({ educationLevel: 'undergraduate', courseType: 'medical' }, ['identity_proof']);
    expect(nextRec.action.length).toBeGreaterThan(5);

    const activitiesRes = await app.inject({ method: 'GET', url: '/api/v1/agent/activities' });
    expect(activitiesRes.statusCode).toBe(200);
    const activities = (activitiesRes.json() as { activities: Array<{ capability: string; blockedByAuthGuard: boolean }> }).activities;
    expect(activities.some((a) => a.blockedByAuthGuard)).toBe(true);
    expect(activities.some((a) => a.capability === 'check_eligibility')).toBe(true);
    expect(activities.some((a) => a.capability === 'recommend_next_action')).toBe(true);
  });

  it('returns Phase 7 Data Quality Summary API metrics accurately without displaying samples as live data', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/data-quality/summary' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      totalScholarships: number;
      verifiedScholarships: number;
      activeScholarships: number;
      expiredScholarships: number;
      upcomingDeadlines: number;
      governmentSourcesCount: number;
      awaitingVerification: number;
      duplicateRecordsDetected: number;
      sampleFixturesDisplayedAsVerified: boolean;
    };
    expect(body.totalScholarships).toBeGreaterThanOrEqual(24);
    expect(body.verifiedScholarships).toBeGreaterThanOrEqual(24);
    expect(body.activeScholarships).toBeGreaterThanOrEqual(24);
    expect(body.governmentSourcesCount).toBeGreaterThanOrEqual(16);
    expect(body.sampleFixturesDisplayedAsVerified).toBe(false);
  });
});
