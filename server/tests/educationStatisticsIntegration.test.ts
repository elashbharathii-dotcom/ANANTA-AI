import dns from 'node:dns/promises';
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import {
  DataGovApiError,
  fetchDataGovInResource,
  mapDataGovRecordToPragatiStat,
  verifyAgainstPragatiReference,
} from '../src/ingestion/connectors/dataGovInConnector.js';
import { resetRateLimitBuckets } from '../src/ingestion/complianceGate.js';
import { IngestionPipeline } from '../src/ingestion/pipeline.js';
import { EducationStatisticsRepository } from '../src/repositories/educationStatisticsRepository.js';

const RESOURCE_ID = 'a689cec4-0da9-4af1-bf3d-928837bdf640';
const ADMIN_TOKEN = 'admin_token_min_32_characters_for_intel_tests';

describe('data.gov.in Reusable Connector, Historical Statistics DB & ANANTA CORE QA (Mocked Transport + Real PGlite)', () => {
  let db: SqlDatabase;
  const originalDispatcher = getGlobalDispatcher();

  beforeAll(async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '164.100.1.1', family: 4 }] as never);
    db = await createDatabase();
    await runMigrations(db);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    setGlobalDispatcher(originalDispatcher);
    await db.close();
  });

  it('loads DATA_GOV_IN_RESOURCE_IDS from server/.env cleanly', () => {
    const loaded = loadEnv();
    expect(loaded.DATA_GOV_IN_RESOURCE_IDS).toContain(RESOURCE_ID);
  });

  it('handles missing key, invalid key without retries, 404, 429, transient 503 retries, empty results, CSV/XML formats, and redacts secrets', async () => {
    resetRateLimitBuckets();
    await expect(
      fetchDataGovInResource({ apiKey: '', resourceId: RESOURCE_ID }),
    ).rejects.toMatchObject({ code: 'MISSING_CREDENTIALS' });

    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
    const pool = mockAgent.get('https://api.data.gov.in');

    // Invalid key (HTTP 403) must fail immediately without retry or secret leakage
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
      .reply(403, { error: 'Forbidden' });
    await expect(
      fetchDataGovInResource({
        apiKey: 'SECRET_TEST_KEY_999',
        resourceId: RESOURCE_ID,
        maxRetries: 2,
        baseBackoffMs: 1,
      }),
    ).rejects.toThrow(/HTTP 403/);

    try {
      pool
        .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
        .reply(400, { error: 'Invalid api-key=SECRET_TEST_KEY_999' });
      await fetchDataGovInResource({
        apiKey: 'SECRET_TEST_KEY_999',
        resourceId: RESOURCE_ID,
        maxRetries: 0,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(DataGovApiError);
      expect((err as Error).message).not.toContain('SECRET_TEST_KEY_999');
    }

    // Invalid resource ID (404)
    pool
      .intercept({ path: /\/resource\/bad00000-0000-0000-0000-000000000000.*/ })
      .reply(404, { error: 'Resource not found' });
    await expect(
      fetchDataGovInResource({
        apiKey: 'SECRET_TEST_KEY_999',
        resourceId: 'bad00000-0000-0000-0000-000000000000',
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_RESOURCE_ID', httpStatus: 404 });

    // Rate limiting (429)
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
      .reply(429, { error: 'Too Many Requests' });
    await expect(
      fetchDataGovInResource({
        apiKey: 'SECRET_TEST_KEY_999',
        resourceId: RESOURCE_ID,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED', httpStatus: 429 });

    // Transient 503 recovers automatically via exponential backoff retry
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
      .reply(503, 'Temporary outage');
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
      .reply(200, { records: [], total: 0 });
    const recoveredEmpty = await fetchDataGovInResource({
      apiKey: 'SECRET_TEST_KEY_999',
      resourceId: RESOURCE_ID,
      maxRetries: 1,
      baseBackoffMs: 1,
    });
    expect(recoveredEmpty.httpStatus).toBe(200);
    expect(recoveredEmpty.records).toHaveLength(0);

    // Invalid JSON
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
      .reply(200, '<<<bad-json>>>', { headers: { 'content-type': 'application/json' } });
    await expect(
      fetchDataGovInResource({
        apiKey: 'SECRET_TEST_KEY_999',
        resourceId: RESOURCE_ID,
        maxRetries: 0,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_JSON' });

    // CSV & XML reusable format parsing
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*format=csv.*`) })
      .reply(
        200,
        'financial_year,degree_beneficiaries\n2023-24,13457\n',
        { headers: { 'content-type': 'text/csv' } },
      );
    const csvRes = await fetchDataGovInResource({
      apiKey: 'SECRET_TEST_KEY_999',
      resourceId: RESOURCE_ID,
      format: 'csv',
    });
    expect(csvRes.records).toEqual([{ financial_year: '2023-24', degree_beneficiaries: '13457' }]);

    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*format=xml.*`) })
      .reply(
        200,
        '<records><item><financial_year>2023-24</financial_year></item></records>',
        { headers: { 'content-type': 'application/xml' } },
      );
    const xmlRes = await fetchDataGovInResource({
      apiKey: 'SECRET_TEST_KEY_999',
      resourceId: RESOURCE_ID,
      format: 'xml',
    });
    expect(xmlRes.records).toEqual([{ financial_year: '2023-24' }]);
  });

  it('paginates, validates, inserts idempotently, tracks updates/history, preserves opportunities isolation, and powers ANANTA CORE QA + Admin RBAC', async () => {
    resetRateLimitBuckets();
    const mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    setGlobalDispatcher(mockAgent);
    const pool = mockAgent.get('https://api.data.gov.in');

    const fields = [
      { id: 'financial_year', name: 'Financial Year', type: 'keyword' },
      {
        id: 'aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries',
        name: 'AICTE Pragati Scholarship Scheme (Degree) - No. of Beneficiaries',
        type: 'double',
      },
      {
        id: 'aicte_pragati_scholarship_scheme__degree____amount_released__in_crores_',
        name: 'AICTE Pragati Scholarship Scheme (Degree) - Amount Released (In Crores)',
        type: 'double',
      },
      {
        id: 'aicte_pragati_scholarship_scheme__diploma____no__of_beneficiaries',
        name: 'AICTE Pragati Scholarship Scheme (Diploma) - No. of Beneficiaries',
        type: 'double',
      },
      {
        id: 'aicte_pragati_scholarship_scheme__diploma____amount_released__in_crores_',
        name: 'AICTE Pragati Scholarship Scheme (Diploma) - Amount Released (In Crores)',
        type: 'double',
      },
    ];

    const page1Records = [
      {
        financial_year: '2021-22',
        aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries: 9371,
        aicte_pragati_scholarship_scheme__degree____amount_released__in_crores_: 43.32,
        aicte_pragati_scholarship_scheme__diploma____no__of_beneficiaries: 7444,
        aicte_pragati_scholarship_scheme__diploma____amount_released__in_crores_: 34.93,
      },
      {
        financial_year: '2022-23',
        aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries: 12164,
        aicte_pragati_scholarship_scheme__degree____amount_released__in_crores_: 58.5,
        aicte_pragati_scholarship_scheme__diploma____no__of_beneficiaries: 11174,
        aicte_pragati_scholarship_scheme__diploma____amount_released__in_crores_: 55.87,
      },
    ];
    const page2Records = [
      {
        financial_year: '2023-24',
        aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries: 13457,
        aicte_pragati_scholarship_scheme__degree____amount_released__in_crores_: 67.28,
        aicte_pragati_scholarship_scheme__diploma____no__of_beneficiaries: 11775,
        aicte_pragati_scholarship_scheme__diploma____amount_released__in_crores_: 58.87,
      },
    ];

    // Paginated sync #1 (limit=2 -> offset 0 then offset 2)
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*offset=0.*limit=2.*`) })
      .reply(200, { title: 'AICTE Pragati Stats', org: ['Rajya Sabha'], total: 3, field: fields, records: page1Records });
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*offset=2.*limit=2.*`) })
      .reply(200, { title: 'AICTE Pragati Stats', org: ['Rajya Sabha'], total: 3, field: fields, records: page2Records });

    // Repeat sync #2 (deduplication test) + Admin Test Connection
    pool
      .intercept({ path: new RegExp(`/resource/${RESOURCE_ID}.*`) })
      .reply(200, { title: 'AICTE Pragati Stats', org: ['Rajya Sabha'], total: 3, field: fields, records: [...page1Records, ...page2Records] })
      .times(2);

    const pipeline = new IngestionPipeline(db);
    const statsRepo = new EducationStatisticsRepository(db);

    const firstSync = await pipeline.syncHistoricalEducationDataset({
      resourceId: RESOURCE_ID,
      apiKey: 'MOCK_KEY_1234',
      limit: 2,
    });
    expect(firstSync.connectionStatus).toBe('connected');
    expect(firstSync.totalRecordsRetrieved).toBe(3);
    expect(firstSync.recordsInserted).toBe(3);
    expect(firstSync.duplicateRecords).toBe(0);
    expect(firstSync.rejectedRecords).toBe(0);
    expect(firstSync.referenceVerification?.allMatched).toBe(true);

    // Strictly separate from active opportunities table
    const oppCount = await db.query<{ cnt: string | number }>('SELECT COUNT(*) AS cnt FROM opportunities');
    expect(Number(oppCount.rows[0]?.cnt ?? 0)).toBe(0);

    // Repeat sync does NOT insert duplicates
    const repeatSync = await pipeline.syncHistoricalEducationDataset({
      resourceId: RESOURCE_ID,
      apiKey: 'MOCK_KEY_1234',
      limit: 10,
    });
    expect(repeatSync.recordsInserted).toBe(0);
    expect(repeatSync.duplicateRecords).toBe(3);

    // Numeric & financial year validation rejections + discrepancy reporting
    expect(
      mapDataGovRecordToPragatiStat({ financial_year: '202X', degree_beneficiaries: 10 }).ok,
    ).toBe(false);
    expect(
      mapDataGovRecordToPragatiStat({
        financial_year: '2023-24',
        aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries: -1,
        aicte_pragati_scholarship_scheme__degree____amount_released__in_crores_: 1,
        aicte_pragati_scholarship_scheme__diploma____no__of_beneficiaries: 1,
        aicte_pragati_scholarship_scheme__diploma____amount_released__in_crores_: 1,
      }).ok,
    ).toBe(false);

    const discrepancyCheck = verifyAgainstPragatiReference([
      {
        financialYear: '2021-22',
        degreeBeneficiaries: 9999,
        degreeAmountCrore: 43.32,
        diplomaBeneficiaries: 7444,
        diplomaAmountCrore: 34.93,
        rawRecord: {},
      },
    ]);
    expect(discrepancyCheck.allMatched).toBe(false);
    expect(discrepancyCheck.discrepancies.some((d) => d.includes('9371'))).toBe(true);

    // Admin RBAC + History + ANANTA CORE Education Statistics Q&A
    const env = loadEnv({
      PORT: '8787',
      ADMIN_API_TOKEN: ADMIN_TOKEN,
      DATA_GOV_IN_API_KEY: 'MOCK_KEY_1234',
      DATA_GOV_IN_RESOURCE_IDS: RESOURCE_ID,
    });
    const app = await createServerApp({ db, env, logger: false });

    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/data-intelligence' })).statusCode).toBe(401);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/admin/data-intelligence/${RESOURCE_ID}`,
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().records).toHaveLength(3);
    expect(detailRes.json().history.length).toBeGreaterThanOrEqual(2);

    const qa2023 = await app.inject({
      method: 'POST',
      url: '/api/v1/intelligence/education-stats/query',
      payload: { question: 'How many students received AICTE Pragati scholarships in 2023-24?' },
    });
    expect(qa2023.statusCode).toBe(200);
    expect(qa2023.json().data.answer).toContain('13457');
    expect(qa2023.json().data.disclaimer).toContain('NOT an active scholarship');

    const qaTrend = await app.inject({
      method: 'POST',
      url: '/api/v1/intelligence/education-stats/query',
      payload: { question: 'How did degree and diploma beneficiaries change between 2021-22 and 2023-24?' },
    });
    expect(qaTrend.statusCode).toBe(200);
    expect(qaTrend.json().data.answer).toContain('9371');
    expect(qaTrend.json().data.answer).toContain('13457');

    // Database failure path handled safely
    await expect(
      statsRepo.upsertHistoricalStatsBatch([
        {
          sourceId: 'data_gov_in',
          resourceId: RESOURCE_ID,
          datasetTitle: 't',
          publisher: 'p',
          officialDatasetUrl: 'http://insecure.example.com', // violates ^https:// CHECK constraint
          originalSourceDoc: 'doc',
          financialYear: '2025-26',
          schemeName: 's',
          degreeBeneficiaries: 1,
          degreeAmountCrore: 1,
          diplomaBeneficiaries: 1,
          diplomaAmountCrore: 1,
          rawRecord: {},
        },
      ]),
    ).rejects.toThrow();

    await app.close();
  });
});
