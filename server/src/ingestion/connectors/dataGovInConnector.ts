import * as cheerio from 'cheerio';
import { request } from 'undici';
import {
  CanonicalCategorySchema,
  type DraftOpportunityInput,
  DraftOpportunityInputSchema,
} from '../../domain/contracts.js';
import { assertDnsResolvesPublic, assertSafeAllowlistedHttpsUrl } from '../../security/ssrfGuard.js';
import { consumeSourceRateToken } from '../complianceGate.js';
import { cleanUntrustedText } from '../sanitizer.js';

export type DataGovErrorCode =
  | 'MISSING_CREDENTIALS'
  | 'TIMEOUT'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_RESOURCE_ID'
  | 'RATE_LIMITED'
  | 'API_DOWNTIME'
  | 'INVALID_JSON'
  | 'NETWORK_ERROR';

export class DataGovApiError extends Error {
  constructor(
    public readonly code: DataGovErrorCode,
    public readonly httpStatus: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'DataGovApiError';
  }
}

export interface DataGovFieldDescriptor {
  id: string;
  name: string;
  type?: string;
}

export interface DataGovDatasetDescriptor {
  resourceId: string;
  title: string;
  classification: 'historical_education_statistics' | 'opportunity_catalog';
  officialDatasetUrl: string;
  originalSourceUrl: string;
  originalSourceReference: string;
  answeredOn: string;
  publishedOn: string;
}

export const KNOWN_DATA_GOV_DATASETS: Record<string, DataGovDatasetDescriptor> = {
  'a689cec4-0da9-4af1-bf3d-928837bdf640': {
    resourceId: 'a689cec4-0da9-4af1-bf3d-928837bdf640',
    title:
      'Year-wise Number of Beneficiaries and Amount Released in Respect of the AICTE Pragati Scholarship Scheme (Degree) for Girl Students from 2021-22 to 2023-24',
    classification: 'historical_education_statistics',
    officialDatasetUrl:
      'https://www.data.gov.in/resource/year-wise-number-beneficiaries-and-amount-released-respect-aicte-pragati-scholarship',
    originalSourceUrl: 'https://sansad.in/rs/questions/questions-and-answers',
    originalSourceReference: 'Rajya Sabha Session 267, Unstarred Question No. 3577',
    answeredOn: '2025-04-02',
    publishedOn: '2025-07-17',
  },
};

export interface DataGovInFetchOptions {
  apiKey: string;
  resourceId: string;
  format?: 'json' | 'csv' | 'xml';
  offset?: number;
  limit?: number;
  allowedDomains?: readonly string[];
  rateLimitRpm?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
}

export interface RawDataGovFetchResult {
  httpStatus: number;
  format: 'json' | 'csv' | 'xml';
  title: string | null;
  publisher: string | null;
  publicationDate: string | null;
  fields: DataGovFieldDescriptor[];
  totalRecords: number | null;
  records: Record<string, unknown>[];
}

export function sanitizeApiErrorText(raw: string, secretKey?: string): string {
  let out = raw.replace(/api-key=[^&\s]+/gi, 'api-key=[REDACTED]');
  if (secretKey && secretKey.trim().length >= 4) {
    out = out.split(secretKey.trim()).join('[REDACTED]');
  }
  return out.slice(0, 300);
}

function parseCsvRecords(csvText: string): Record<string, unknown>[] {
  const lines = csvText.trim().split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitCsvLine(lines[0]!);
  return lines.slice(1).map((line) => {
    const vals = splitCsvLine(line);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, i) => {
      obj[h] = vals[i] ?? '';
    });
    return obj;
  });
}

function parseXmlRecords(xmlText: string): Record<string, unknown>[] {
  const $ = cheerio.load(xmlText, { xmlMode: true });
  const records: Record<string, unknown>[] = [];
  $('records > item, item, row').each((_, el) => {
    const obj: Record<string, unknown> = {};
    $(el)
      .children()
      .each((__, child) => {
        const tag = (child as { tagName?: string }).tagName;
        if (tag) obj[tag] = $(child).text().trim();
      });
    if (Object.keys(obj).length > 0) records.push(obj);
  });
  return records;
}

function isRetryableError(err: unknown): boolean {
  if (!(err instanceof DataGovApiError)) return false;
  // Never retry invalid credentials (401/403/400), invalid resource ID (404), or invalid JSON
  return err.code === 'TIMEOUT' || err.code === 'API_DOWNTIME' || err.code === 'RATE_LIMITED';
}

export async function fetchDataGovInResource(
  opts: DataGovInFetchOptions,
): Promise<RawDataGovFetchResult> {
  if (!opts.apiKey.trim()) {
    throw new DataGovApiError(
      'MISSING_CREDENTIALS',
      null,
      'DATA_GOV_IN_API_KEY is not configured in server/.env or server environment.',
    );
  }
  if (!/^[a-f0-9-]{8,64}$/i.test(opts.resourceId.trim())) {
    throw new DataGovApiError(
      'INVALID_RESOURCE_ID',
      null,
      `Invalid data.gov.in resource ID format: "${opts.resourceId}"`,
    );
  }

  const format = opts.format ?? 'json';
  const endpoint = new URL(
    `https://api.data.gov.in/resource/${encodeURIComponent(opts.resourceId.trim())}`,
  );
  endpoint.searchParams.set('api-key', opts.apiKey.trim());
  endpoint.searchParams.set('format', format);
  endpoint.searchParams.set('offset', String(opts.offset ?? 0));
  endpoint.searchParams.set('limit', String(Math.min(Math.max(opts.limit ?? 10, 1), 100)));

  const allowed = opts.allowedDomains ?? ['data.gov.in', 'api.data.gov.in'];
  const validatedUrl = assertSafeAllowlistedHttpsUrl(endpoint.toString(), allowed);
  await assertDnsResolvesPublic(validatedUrl.hostname);

  const maxRetries = opts.maxRetries ?? 2;
  const baseBackoffMs = opts.baseBackoffMs ?? 250;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (!consumeSourceRateToken('data_gov_in', opts.rateLimitRpm ?? 30)) {
      throw new DataGovApiError(
        'RATE_LIMITED',
        429,
        'Local rate limit exceeded for source data_gov_in.',
      );
    }

    try {
      let res: Awaited<ReturnType<typeof request>>;
      try {
        res = await request(validatedUrl.toString(), {
          method: 'GET',
          headersTimeout: 8000,
          bodyTimeout: 10000,
        });
      } catch (err) {
        const rawMsg = sanitizeApiErrorText(
          err instanceof Error ? err.message : 'Network error connecting to data.gov.in',
          opts.apiKey,
        );
        const isTimeout = /timeout|abort|ETIMEDOUT/i.test(rawMsg);
        throw new DataGovApiError(
          isTimeout ? 'TIMEOUT' : 'API_DOWNTIME',
          null,
          `data.gov.in connection error: ${rawMsg}`,
        );
      }

      if (res.statusCode === 401 || res.statusCode === 403) {
        await res.body.dump();
        throw new DataGovApiError(
          'INVALID_CREDENTIALS',
          res.statusCode,
          `data.gov.in rejected API key with HTTP ${res.statusCode}.`,
        );
      }
      if (res.statusCode === 404) {
        await res.body.dump();
        throw new DataGovApiError(
          'INVALID_RESOURCE_ID',
          404,
          `data.gov.in resource "${opts.resourceId}" not found (HTTP 404).`,
        );
      }
      if (res.statusCode === 429) {
        await res.body.dump();
        throw new DataGovApiError(
          'RATE_LIMITED',
          429,
          'data.gov.in rate limit exceeded (HTTP 429).',
        );
      }
      if (res.statusCode >= 500) {
        await res.body.dump();
        throw new DataGovApiError(
          'API_DOWNTIME',
          res.statusCode,
          `data.gov.in service unavailable (HTTP ${res.statusCode}).`,
        );
      }
      if (res.statusCode >= 300 && res.statusCode < 400) {
        await res.body.dump();
        throw new DataGovApiError(
          'API_DOWNTIME',
          res.statusCode,
          `Blocked unexpected HTTP ${res.statusCode} redirect from data.gov.in.`,
        );
      }

      const rawText = await res.body.text();

      if (format === 'csv') {
        const csvRecords = parseCsvRecords(rawText);
        return {
          httpStatus: res.statusCode,
          format,
          title: null,
          publisher: null,
          publicationDate: null,
          fields: [],
          totalRecords: csvRecords.length,
          records: csvRecords,
        };
      }

      if (format === 'xml') {
        const xmlRecords = parseXmlRecords(rawText);
        return {
          httpStatus: res.statusCode,
          format,
          title: null,
          publisher: null,
          publicationDate: null,
          fields: [],
          totalRecords: xmlRecords.length,
          records: xmlRecords,
        };
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        throw new DataGovApiError(
          'INVALID_JSON',
          res.statusCode,
          'data.gov.in returned invalid JSON payload.',
        );
      }

      if (res.statusCode === 400 || typeof payload.error === 'string' || payload.status === 'error') {
        const errText = sanitizeApiErrorText(
          String(payload.error ?? payload.message ?? `HTTP ${res.statusCode}`),
          opts.apiKey,
        );
        const code: DataGovErrorCode = /key|auth|credential/i.test(errText)
          ? 'INVALID_CREDENTIALS'
          : /resource|not found|index/i.test(errText)
            ? 'INVALID_RESOURCE_ID'
            : 'API_DOWNTIME';
        throw new DataGovApiError(code, res.statusCode, `data.gov.in error: ${errText}`);
      }

      const fields: DataGovFieldDescriptor[] = Array.isArray(payload.field)
        ? payload.field
            .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
            .map((f) => ({
              id: String(f.id ?? ''),
              name: String(f.name ?? f.id ?? ''),
              type: f.type ? String(f.type) : undefined,
            }))
            .filter((f) => f.id.length > 0)
        : [];

      const records = Array.isArray(payload.records)
        ? (payload.records.filter((r) => r && typeof r === 'object') as Record<string, unknown>[])
        : [];

      const rawTotal = payload.total_records ?? payload.total;
      const totalParsed =
        rawTotal !== undefined && rawTotal !== null && !Number.isNaN(Number(rawTotal))
          ? Number(rawTotal)
          : null;

      const orgList = Array.isArray(payload.org) ? payload.org.map(String) : [];

      return {
        httpStatus: res.statusCode,
        format,
        title: payload.title ? cleanUntrustedText(String(payload.title), 350) : null,
        publisher: orgList.length
          ? cleanUntrustedText(orgList.join(', '), 200)
          : payload.source
            ? cleanUntrustedText(String(payload.source), 200)
            : null,
        publicationDate: payload.created_date
          ? cleanUntrustedText(String(payload.created_date), 60)
          : payload.updated_date
            ? cleanUntrustedText(String(payload.updated_date), 60)
            : null,
        fields,
        totalRecords: totalParsed,
        records,
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableError(err)) {
        const delay = baseBackoffMs * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new DataGovApiError('API_DOWNTIME', null, 'Unknown data.gov.in request error');
}

export function mapDataGovRecordToDraft(
  resourceId: string,
  raw: Record<string, unknown>,
  fetchedAtMs: number = Date.now(),
): { ok: true; draft: DraftOpportunityInput } | { ok: false; error: string } {
  const title = cleanUntrustedText(
    String(raw.scheme_name ?? raw.title ?? raw.scholarship_name ?? ''),
    300,
  );
  const provider = cleanUntrustedText(
    String(raw.ministry ?? raw.department ?? raw.provider ?? raw.nodal_agency ?? ''),
    200,
  );
  const canonicalUrl = cleanUntrustedText(
    String(raw.official_url ?? raw.source_url ?? raw.portal_url ?? ''),
    500,
  );

  if (!title || !provider || !canonicalUrl) {
    return {
      ok: false,
      error: 'Missing mandatory OGD record field (title/scheme_name, provider/ministry, or official_url).',
    };
  }

  const rawCategory = String(raw.category ?? 'government_scheme').toLowerCase().trim();
  const parsedCategory = CanonicalCategorySchema.safeParse(
    rawCategory === 'training_program' ? 'training_programme' : rawCategory,
  );
  const category = parsedCategory.success ? parsedCategory.data : 'government_scheme';
  const regionCode = cleanUntrustedText(String(raw.region_code ?? raw.state_code ?? 'IN'), 32) || 'IN';

  const summary = cleanUntrustedText(
    String(raw.summary ?? raw.description ?? raw.scheme_objective ?? ''),
    3500,
  );
  const benefitSummary = cleanUntrustedText(
    String(raw.benefit_summary ?? raw.benefits ?? 'Official scheme benefits per government circular.'),
    800,
  );
  const whoApplies = cleanUntrustedText(
    String(raw.who_can_apply ?? raw.eligibility_summary ?? 'Refer to official eligibility rules.'),
    500,
  );

  const externalKey = cleanUntrustedText(
    String(raw.record_id ?? raw.id ?? `${resourceId}_${title.toLowerCase().slice(0, 60)}`),
    180,
  );

  const parsed = DraftOpportunityInputSchema.safeParse({
    externalSourceKey: externalKey,
    sourceId: 'data_gov_in',
    title,
    provider,
    sector: 'government',
    category,
    regionCode,
    geographicScopeType: regionCode === 'IN' ? 'national' : 'state',
    geographicScope: {
      countryCode: 'IN',
      stateCode: regionCode.includes('-') ? regionCode : null,
      district: null,
      label: regionCode === 'IN' ? 'All India' : regionCode,
    },
    targetRoles: Array.isArray(raw.target_roles)
      ? raw.target_roles.map(String)
      : ['citizen'],
    eligibleGroups: Array.isArray(raw.eligible_groups)
      ? raw.eligible_groups.map(String)
      : [],
    whoCanApply: { en: whoApplies },
    summary: summary.length >= 10 ? summary : `${title} published via data.gov.in (${provider}).`,
    benefitSummary,
    benefitAmountText: raw.benefit_amount ? cleanUntrustedText(String(raw.benefit_amount), 100) : null,
    canonicalSourceUrl: canonicalUrl,
    applicationUrl: canonicalUrl,
    integrationMode: 'guided_portal',
    steps: [],
    simpleSteps: [],
    commonQuestions: [],
    eligibilityRule: {
      type: 'rule',
      id: 'r_region_open',
      field: 'regionCode',
      operator: 'exists',
      label: 'Residency / region verified',
      isHardRequirement: false,
    },
    ruleSourceCitation: canonicalUrl,
    requiredDocuments: [],
    cycleLabel: cleanUntrustedText(String(raw.cycle_label ?? 'Official Dataset Entry'), 80),
    deadlineAtIso: typeof raw.deadline_at === 'string' ? raw.deadline_at : null,
    isRolling: raw.deadline_at ? false : true,
    sourceNoticeUrl: canonicalUrl,
    provenance: {
      connectorId: `data_gov_in:${resourceId}`,
      sourceType: 'central_govt',
      sourceRecordId: externalKey,
      fetchedAt: fetchedAtMs,
      verifiedBy: 'automated_schema_check',
      termsRespected: true,
    },
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    };
  }
  return { ok: true, draft: parsed.data };
}

export interface PragatiStatMappedRecord {
  financialYear: string;
  degreeBeneficiaries: number;
  degreeAmountCrore: number;
  diplomaBeneficiaries: number;
  diplomaAmountCrore: number;
  rawRecord: Record<string, unknown>;
}

const PRAGATI_EXPECTED_REFERENCE: Record<
  string,
  {
    degreeBeneficiaries: number;
    degreeAmountCrore: number;
    diplomaBeneficiaries: number;
    diplomaAmountCrore: number;
  }
> = {
  '2021-22': {
    degreeBeneficiaries: 9371,
    degreeAmountCrore: 43.32,
    diplomaBeneficiaries: 7444,
    diplomaAmountCrore: 34.93,
  },
  '2022-23': {
    degreeBeneficiaries: 12164,
    degreeAmountCrore: 58.5,
    diplomaBeneficiaries: 11174,
    diplomaAmountCrore: 55.87,
  },
  '2023-24': {
    degreeBeneficiaries: 13457,
    degreeAmountCrore: 67.28,
    diplomaBeneficiaries: 11775,
    diplomaAmountCrore: 58.87,
  },
};

function findFieldValueByKeywords(
  record: Record<string, unknown>,
  fields: readonly DataGovFieldDescriptor[],
  matcher: (normalizedNameOrKey: string) => boolean,
): unknown {
  for (const f of fields) {
    const label = `${f.id} ${f.name}`.toLowerCase();
    if (matcher(label) && record[f.id] !== undefined) {
      return record[f.id];
    }
  }
  for (const [k, v] of Object.entries(record)) {
    if (matcher(k.toLowerCase())) {
      return v;
    }
  }
  return undefined;
}

function parseNonNegativeInt(raw: unknown, fieldName: string): number {
  const num = Number(String(raw ?? '').replace(/,/g, '').trim());
  if (!Number.isInteger(num) || num < 0) {
    throw new Error(`Invalid integer for ${fieldName}: "${String(raw)}"`);
  }
  return num;
}

function parseNonNegativeDecimal(raw: unknown, fieldName: string): number {
  const num = Number(String(raw ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Invalid numeric value for ${fieldName}: "${String(raw)}"`);
  }
  return Number(num.toFixed(2));
}

export function mapDataGovRecordToPragatiStat(
  record: Record<string, unknown>,
  fields: readonly DataGovFieldDescriptor[] = [],
): { ok: true; mapped: PragatiStatMappedRecord } | { ok: false; error: string } {
  const rawFy = findFieldValueByKeywords(
    record,
    fields,
    (k) => k.includes('financial') || k.includes('year'),
  );
  const fy = cleanUntrustedText(String(rawFy ?? ''), 20);
  if (!/^\d{4}-\d{2}$/.test(fy)) {
    return { ok: false, error: `Invalid or missing Financial Year: "${fy}"` };
  }

  try {
    // Support exact live field IDs (`aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries`) + descriptors
    const rawDegBen =
      record.aicte_pragati_scholarship_scheme__degree____no__of_beneficiaries ??
      findFieldValueByKeywords(
        record,
        fields,
        (k) => k.includes('degree') && (k.includes('beneficiar') || k.includes('no_of')),
      );
    const rawDegAmt =
      record.aicte_pragati_scholarship_scheme__degree____amount_released__in_crores_ ??
      findFieldValueByKeywords(
        record,
        fields,
        (k) => k.includes('degree') && (k.includes('amount') || k.includes('crore')),
      );
    const rawDipBen =
      record.aicte_pragati_scholarship_scheme__diploma____no__of_beneficiaries ??
      findFieldValueByKeywords(
        record,
        fields,
        (k) => k.includes('diploma') && (k.includes('beneficiar') || k.includes('no_of')),
      );
    const rawDipAmt =
      record.aicte_pragati_scholarship_scheme__diploma____amount_released__in_crores_ ??
      findFieldValueByKeywords(
        record,
        fields,
        (k) => k.includes('diploma') && (k.includes('amount') || k.includes('crore')),
      );

    return {
      ok: true,
      mapped: {
        financialYear: fy,
        degreeBeneficiaries: parseNonNegativeInt(rawDegBen, 'degreeBeneficiaries'),
        degreeAmountCrore: parseNonNegativeDecimal(rawDegAmt, 'degreeAmountCrore'),
        diplomaBeneficiaries: parseNonNegativeInt(rawDipBen, 'diplomaBeneficiaries'),
        diplomaAmountCrore: parseNonNegativeDecimal(rawDipAmt, 'diplomaAmountCrore'),
        rawRecord: record,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Pragati stat validation failed',
    };
  }
}

export interface PragatiReferenceCheckResult {
  allMatched: boolean;
  checkedYears: string[];
  discrepancies: string[];
}

export function verifyAgainstPragatiReference(
  rows: readonly PragatiStatMappedRecord[],
): PragatiReferenceCheckResult {
  const discrepancies: string[] = [];
  const byYear = new Map(rows.map((r) => [r.financialYear, r]));
  const checkedYears: string[] = [];

  for (const [year, expected] of Object.entries(PRAGATI_EXPECTED_REFERENCE)) {
    const actual = byYear.get(year);
    if (!actual) {
      discrepancies.push(`Missing reference year ${year} in API response.`);
      continue;
    }
    checkedYears.push(year);
    if (actual.degreeBeneficiaries !== expected.degreeBeneficiaries) {
      discrepancies.push(
        `${year} degree beneficiaries: expected ${expected.degreeBeneficiaries}, got ${actual.degreeBeneficiaries}`,
      );
    }
    if (Math.abs(actual.degreeAmountCrore - expected.degreeAmountCrore) > 0.009) {
      discrepancies.push(
        `${year} degree amount crore: expected ${expected.degreeAmountCrore}, got ${actual.degreeAmountCrore}`,
      );
    }
    if (actual.diplomaBeneficiaries !== expected.diplomaBeneficiaries) {
      discrepancies.push(
        `${year} diploma beneficiaries: expected ${expected.diplomaBeneficiaries}, got ${actual.diplomaBeneficiaries}`,
      );
    }
    if (Math.abs(actual.diplomaAmountCrore - expected.diplomaAmountCrore) > 0.009) {
      discrepancies.push(
        `${year} diploma amount crore: expected ${expected.diplomaAmountCrore}, got ${actual.diplomaAmountCrore}`,
      );
    }
  }

  return {
    allMatched: discrepancies.length === 0,
    checkedYears,
    discrepancies,
  };
}
