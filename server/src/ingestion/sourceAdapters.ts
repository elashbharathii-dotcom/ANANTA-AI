import crypto from 'node:crypto';
import type { SqlDatabase } from '../db/database.js';
import type { OpportunitySource } from '../domain/contracts.js';
import { assertSafeAllowlistedHttpsUrl } from '../security/ssrfGuard.js';
import { consumeSourceRateToken } from './complianceGate.js';

export type RecordCategoryClass =
  | 'verified_live_opportunity'
  | 'historical_education_statistics'
  | 'pending_verification'
  | 'sample_fixture';

export interface SourceAdapterCheckResult {
  adapterId: string;
  sourceId: string;
  domain: string;
  officialUrl: string;
  recordClassification: RecordCategoryClass;
  accessible: boolean;
  httpStatus: number | null;
  requiresVerification: boolean;
  reason: string;
  checkedAt: string;
  snapshotHash: string | null;
  durationMs: number;
  retryCount: number;
  rateLimited: boolean;
  responseSnippet?: string | null;
}

export interface OfficialSourceAdapter {
  readonly adapterId: string;
  readonly sourceId: string;
  readonly domain: string;
  readonly defaultClassification: RecordCategoryClass;
  inspectAndCheck(options?: {
    performNetworkCheck?: boolean;
    timeoutMs?: number;
    rateLimitRpm?: number;
    maxRetries?: number;
  }): Promise<SourceAdapterCheckResult>;
  normalizeSourcePayload(raw: Record<string, unknown>): {
    externalKey: string;
    title: string;
    provider: string;
    officialUrl: string;
    classification: RecordCategoryClass;
    requiresHumanVerification: boolean;
    missingFields: string[];
  };
}

function makePortalAdapter(config: {
  adapterId: string;
  sourceId: string;
  domain: string;
  defaultClassification: RecordCategoryClass;
  allowedDomains: string[];
  officialUrl: string;
  organisationName: string;
}): OfficialSourceAdapter {
  return {
    adapterId: config.adapterId,
    sourceId: config.sourceId,
    domain: config.domain,
    defaultClassification: config.defaultClassification,

    async inspectAndCheck(options) {
      const startedAt = Date.now();
      const checkedAt = new Date(startedAt).toISOString();
      assertSafeAllowlistedHttpsUrl(config.officialUrl, config.allowedDomains);

      if (!consumeSourceRateToken(config.sourceId, options?.rateLimitRpm ?? 20)) {
        return {
          adapterId: config.adapterId,
          sourceId: config.sourceId,
          domain: config.domain,
          officialUrl: config.officialUrl,
          recordClassification: 'pending_verification',
          accessible: false,
          httpStatus: 429,
          requiresVerification: true,
          reason: `Per-source rate budget exceeded for "${config.sourceId}"; deferred to respect portal limits.`,
          checkedAt,
          snapshotHash: null,
          durationMs: Math.max(1, Date.now() - startedAt),
          retryCount: 0,
          rateLimited: true,
          responseSnippet: null,
        };
      }

      if (!options?.performNetworkCheck) {
        const snapshotHash = crypto
          .createHash('sha256')
          .update(`${config.adapterId}|${config.officialUrl}|policy`)
          .digest('hex')
          .slice(0, 24);
        return {
          adapterId: config.adapterId,
          sourceId: config.sourceId,
          domain: config.domain,
          officialUrl: config.officialUrl,
          recordClassification: 'pending_verification',
          accessible: false,
          httpStatus: null,
          requiresVerification: true,
          reason: `Adapter "${config.adapterId}" verified domain allowlist offline; live portal check not executed.`,
          checkedAt,
          snapshotHash,
          durationMs: Math.max(1, Date.now() - startedAt),
          retryCount: 0,
          rateLimited: false,
          responseSnippet: null,
        };
      }

      const maxRetries = Math.min(Math.max(options?.maxRetries ?? 1, 0), 2);
      const transientStatuses = new Set([429, 502, 503, 504]);
      let retryCount = 0;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 5000);
        try {
          const res = await fetch(config.officialUrl, {
            method: 'HEAD',
            redirect: 'manual',
            signal: controller.signal,
          });
          clearTimeout(timer);

          const isTransient = transientStatuses.has(res.status);
          if (isTransient && attempt < maxRetries) {
            retryCount += 1;
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
            continue;
          }

          const accessible = res.status >= 200 && res.status < 400;
          const rateLimited = res.status === 429;
          const snippetParts = [
            `HTTP ${res.status}`,
            res.headers.get('content-type') ? `type=${res.headers.get('content-type')}` : '',
            res.headers.get('server') ? `server=${res.headers.get('server')}` : '',
          ].filter(Boolean);
          const responseSnippet = snippetParts.join('; ').slice(0, 200) || null;
          const snapshotHash = crypto
            .createHash('sha256')
            .update(`${config.adapterId}|${res.status}|${res.headers.get('etag') ?? ''}`)
            .digest('hex')
            .slice(0, 24);

          return {
            adapterId: config.adapterId,
            sourceId: config.sourceId,
            domain: config.domain,
            officialUrl: config.officialUrl,
            recordClassification: accessible ? config.defaultClassification : 'pending_verification',
            accessible,
            httpStatus: res.status,
            requiresVerification: !accessible,
            reason: accessible
              ? `Official endpoint ${config.officialUrl} responded HTTP ${res.status}.`
              : `Endpoint returned HTTP ${res.status} — marked requiring verification without bypassing restrictions.`,
            checkedAt,
            snapshotHash,
            durationMs: Math.max(1, Date.now() - startedAt),
            retryCount,
            rateLimited,
            responseSnippet,
          };
        } catch (err) {
          clearTimeout(timer);
          if (attempt < maxRetries) {
            retryCount += 1;
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
            continue;
          }
          return {
            adapterId: config.adapterId,
            sourceId: config.sourceId,
            domain: config.domain,
            officialUrl: config.officialUrl,
            recordClassification: 'pending_verification',
            accessible: false,
            httpStatus: null,
            requiresVerification: true,
            reason: `Portal inaccessible (${err instanceof Error ? err.message : 'network error'}) — marked requiring verification.`,
            checkedAt,
            snapshotHash: null,
            durationMs: Math.max(1, Date.now() - startedAt),
            retryCount,
            rateLimited: false,
            responseSnippet: err instanceof Error ? err.message.slice(0, 200) : 'network_error',
          };
        }
      }

      return {
        adapterId: config.adapterId,
        sourceId: config.sourceId,
        domain: config.domain,
        officialUrl: config.officialUrl,
        recordClassification: 'pending_verification',
        accessible: false,
        httpStatus: null,
        requiresVerification: true,
        reason: 'Exceeded retry attempts without response.',
        checkedAt,
        snapshotHash: null,
        durationMs: Math.max(1, Date.now() - startedAt),
        retryCount,
        rateLimited: false,
        responseSnippet: null,
      };
    },

    normalizeSourcePayload(raw) {
      const title = String(raw.title ?? raw.scheme_name ?? '').trim();
      const provider = String(raw.provider ?? config.organisationName).trim();
      const rawUrl = String(raw.officialUrl ?? raw.sourceUrl ?? config.officialUrl).trim();
      const missingFields: string[] = [];
      if (!title) missingFields.push('title');
      if (!raw.deadlineAtIso && !raw.isRolling) missingFields.push('deadlineAt');
      if (!raw.benefitSummary) missingFields.push('benefitSummary');
      if (!raw.eligibilityRule) missingFields.push('eligibilityRule');

      let safeUrl = config.officialUrl;
      try {
        assertSafeAllowlistedHttpsUrl(rawUrl, config.allowedDomains);
        safeUrl = rawUrl;
      } catch {
        missingFields.push('allowlisted_https_url');
      }

      const extKey = `${config.sourceId}_${crypto.createHash('sha256').update(title || config.officialUrl).digest('hex').slice(0, 12)}`;
      return {
        externalKey: extKey,
        title: title || `Pending Scheme from ${config.domain}`,
        provider,
        officialUrl: safeUrl,
        classification:
          config.defaultClassification === 'historical_education_statistics'
            ? 'historical_education_statistics'
            : 'pending_verification',
        requiresHumanVerification: true,
        missingFields,
      };
    },
  };
}

export interface PortalIntegrationCapability {
  sourceId: string;
  portalName: string;
  officialUrl: string;
  authorizedApiAvailable: boolean;
  integrationMode: 'guided_portal' | 'official_api' | 'authorised_portal';
  requiresHumanAuthOrOtp: boolean;
  loginMethods: string[];
  honestDisclosure: string;
}

export const OFFICIAL_PORTAL_CAPABILITIES: readonly PortalIntegrationCapability[] = [
  {
    sourceId: 'nsp_india',
    portalName: 'National Scholarship Portal (NSP)',
    officialUrl: 'https://scholarships.gov.in',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['NSP OTR ID', 'Aadhaar FaceAuth / eKYC', 'APAAR ID'],
    honestDisclosure:
      'Public third-party submission API is not offered by NSP. ANANTA AI checks eligibility, organizes documents, and guides step-by-step submission; students log in and submit directly on scholarships.gov.in.',
  },
  {
    sourceId: 'tn_edistrict',
    portalName: 'Tamil Nadu e-District & SSP / UMIS Portals',
    officialUrl: 'https://edistrict.tn.gov.in',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['TN e-Sevai / e-District Citizen Login', 'UMIS Student ID', 'SSP Institutional Login'],
    honestDisclosure:
      'No public third-party API exists for TN e-District or SSP submissions. Students submit personally via official Tamil Nadu portals after preparing certificates and bonafide details in ANANTA AI.',
  },
  {
    sourceId: 'tn_pudhumai_penn',
    portalName: 'Tamil Nadu Pudhumai Penn / Tamizh Pudhalvan / BC-MBC Portals',
    officialUrl: 'https://penkalvi.tn.gov.in',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['EMIS ID', 'UMIS College Portal', 'Aadhaar OTP'],
    honestDisclosure:
      'State direct benefit verification uses EMIS/UMIS & Aadhaar OTP inside official Tamil Nadu portals; ANANTA AI prepares checklists and tracks student-confirmed reference IDs.',
  },
  {
    sourceId: 'aicte_india',
    portalName: 'AICTE Schemes (Pragati, Saksham, Swanath via NSP)',
    officialUrl: 'https://www.aicte-india.org',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['AICTE Institution Verification', 'NSP OTR Login'],
    honestDisclosure:
      'AICTE applications are submitted on scholarships.gov.in and verified by the student’s AICTE-approved Institution Nodal Officer.',
  },
  {
    sourceId: 'ugc_aicte_institutional',
    portalName: 'University Grants Commission (UGC) Scholarship & Fellowship Portals',
    officialUrl: 'https://www.ugc.gov.in',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['NSP OTR / UGC Fellowship Portal', 'HEI Institute Verification'],
    honestDisclosure:
      'UGC schemes require direct applicant portal submission and Higher Education Institution (HEI) verification; ANANTA AI assists preparation only.',
  },
  {
    sourceId: 'education_gov_in',
    portalName: 'Ministry of Education (MoE Central Sector & NMMS Portals)',
    officialUrl: 'https://www.education.gov.in',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['NSP OTR', 'State SCERT Exam Roll Verification'],
    honestDisclosure:
      'Ministry of Education scholarships run through NSP and State SCERT offices with direct student + school verification.',
  },
] as const;

export function getPortalIntegrationCapability(
  sourceId?: string | null,
  officialUrl?: string | null,
): PortalIntegrationCapability {
  const matched = OFFICIAL_PORTAL_CAPABILITIES.find(
    (c) =>
      (sourceId && c.sourceId === sourceId) ||
      (officialUrl && officialUrl.includes(new URL(c.officialUrl).hostname.replace(/^www\./, ''))),
  );
  if (matched) return matched;
  return {
    sourceId: sourceId || 'official_portal',
    portalName: 'Official Scholarship Portal',
    officialUrl: officialUrl || 'https://scholarships.gov.in',
    authorizedApiAvailable: false,
    integrationMode: 'guided_portal',
    requiresHumanAuthOrOtp: true,
    loginMethods: ['Applicant Portal Login / OTP / Institution Verification'],
    honestDisclosure:
      'No authorized public submission API is connected for this provider. ANANTA AI prepares eligibility checks, document checklists, and answers; final submission happens directly on the official portal.',
  };
}

export class OfficialSourceAdapterRegistry {
  private readonly adapters: Map<string, OfficialSourceAdapter> = new Map();

  constructor(private readonly db: SqlDatabase) {
    this.registerDefaults();
  }

  private registerDefaults(): void {
    const specs = [
      {
        adapterId: 'NspSourceAdapter',
        sourceId: 'nsp_india',
        domain: 'scholarships.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['scholarships.gov.in'],
        officialUrl: 'https://scholarships.gov.in',
        organisationName: 'National Scholarship Portal (MeitY / NIC)',
      },
      {
        adapterId: 'AicteSourceAdapter',
        sourceId: 'aicte_india',
        domain: 'aicte-india.org',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.aicte-india.org', 'scholarships.gov.in'],
        officialUrl: 'https://www.aicte-india.org',
        organisationName: 'All India Council for Technical Education (AICTE)',
      },
      {
        adapterId: 'UgcSourceAdapter',
        sourceId: 'ugc_aicte_institutional',
        domain: 'ugc.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.ugc.gov.in', 'www.aicte-india.org', 'scholarships.gov.in'],
        officialUrl: 'https://www.ugc.gov.in',
        organisationName: 'University Grants Commission (UGC)',
      },
      {
        adapterId: 'MySchemeSourceAdapter',
        sourceId: 'myscheme_gov_in',
        domain: 'myscheme.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.myscheme.gov.in', 'myscheme.gov.in', 'apisetu.gov.in'],
        officialUrl: 'https://www.myscheme.gov.in',
        organisationName: 'myScheme — Digital India Corporation (MeitY)',
      },
      {
        adapterId: 'EducationMinistryAdapter',
        sourceId: 'education_gov_in',
        domain: 'education.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.education.gov.in', 'education.gov.in', 'scholarships.gov.in'],
        officialUrl: 'https://www.education.gov.in',
        organisationName: 'Ministry of Education (Govt of India)',
      },
      {
        adapterId: 'MsjeSourceAdapter',
        sourceId: 'msje_india',
        domain: 'socialjustice.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['socialjustice.gov.in', 'scholarships.gov.in', 'nosmsje.gov.in'],
        officialUrl: 'https://socialjustice.gov.in',
        organisationName: 'Ministry of Social Justice and Empowerment',
      },
      {
        adapterId: 'TribalAffairsAdapter',
        sourceId: 'tribal_affairs_india',
        domain: 'tribal.nic.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['tribal.nic.in', 'scholarships.gov.in'],
        officialUrl: 'https://tribal.nic.in',
        organisationName: 'Ministry of Tribal Affairs',
      },
      {
        adapterId: 'MinorityAffairsAdapter',
        sourceId: 'minority_affairs_india',
        domain: 'minorityaffairs.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.minorityaffairs.gov.in', 'scholarships.gov.in'],
        officialUrl: 'https://www.minorityaffairs.gov.in',
        organisationName: 'Ministry of Minority Affairs',
      },
      {
        adapterId: 'StatePortalAdapter',
        sourceId: 'karnataka_ssp',
        domain: 'ssp.postmatric.karnataka.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['ssp.postmatric.karnataka.gov.in', 'bcwd.karnataka.gov.in', 'karnataka.gov.in'],
        officialUrl: 'https://ssp.postmatric.karnataka.gov.in',
        organisationName: 'State Scholarship Portals (KA / TN / MH)',
      },
      {
        adapterId: 'UniversityPortalAdapter',
        sourceId: 'university_scholarship_pages',
        domain: 'ugc.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.ugc.gov.in', 'scholarships.gov.in', 'du.ac.in', 'annauniv.edu', 'iitm.ac.in'],
        officialUrl: 'https://www.ugc.gov.in',
        organisationName: 'Official Central & State University Scholarship Pages',
      },
      {
        adapterId: 'DataGovInStatsAdapter',
        sourceId: 'data_gov_in',
        domain: 'data.gov.in',
        defaultClassification: 'historical_education_statistics' as const,
        allowedDomains: ['data.gov.in', 'api.data.gov.in'],
        officialUrl: 'https://data.gov.in',
        organisationName: 'Open Government Data (OGD) Platform India — NIC',
      },
      {
        adapterId: 'CsirHrdgAdapter',
        sourceId: 'csir_hrdg',
        domain: 'csirhrdg.res.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['csirhrdg.res.in', 'csirnet.nta.ac.in', 'csir.res.in'],
        officialUrl: 'https://csirhrdg.res.in',
        organisationName: 'CSIR Human Resource Development Group (HRDG)',
      },
      {
        adapterId: 'DbtIndiaAdapter',
        sourceId: 'dbt_india',
        domain: 'dbtindia.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['dbtindia.gov.in', 'dbtjrf.gov.in', 'rcb.res.in', 'scholarships.gov.in'],
        officialUrl: 'https://dbtindia.gov.in',
        organisationName: 'Department of Biotechnology (DBT)',
      },
      {
        adapterId: 'PmrfIndiaAdapter',
        sourceId: 'pmrf_india',
        domain: 'pmrf.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.pmrf.in', 'pmrf.in', 'education.gov.in'],
        officialUrl: 'https://www.pmrf.in',
        organisationName: 'Prime Minister Research Fellows (PMRF) National Coordination',
      },
      {
        adapterId: 'UpScholarshipAdapter',
        sourceId: 'up_scholarship',
        domain: 'scholarship.up.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['scholarship.up.gov.in', 'up.gov.in'],
        officialUrl: 'https://scholarship.up.gov.in',
        organisationName: 'Uttar Pradesh Scholarship & Fee Reimbursement Portal',
      },
      {
        adapterId: 'BiharPmsAdapter',
        sourceId: 'bihar_pms',
        domain: 'pmsonline.bih.nic.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['pmsonline.bih.nic.in', 'medhasoft.bih.nic.in', 'state.bihar.gov.in'],
        officialUrl: 'https://pmsonline.bih.nic.in',
        organisationName: 'Bihar Post Matric & Mukhyamantri Kanya Utthan Portal',
      },
      {
        adapterId: 'WbSvmcmAdapter',
        sourceId: 'wb_oasis_svmcm',
        domain: 'svmcm.wbhed.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['svmcm.wbhed.gov.in', 'oasis.gov.in', 'wbmdfcscholarship.in'],
        officialUrl: 'https://svmcm.wbhed.gov.in',
        organisationName: 'West Bengal Swami Vivekananda & Oasis Portals',
      },
      {
        adapterId: 'TataTrustsFoundationAdapter',
        sourceId: 'tata_trusts',
        domain: 'tatatrusts.org',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.tatatrusts.org', 'tatatrusts.org', 'jntataendowment.org'],
        officialUrl: 'https://www.tatatrusts.org',
        organisationName: 'Tata Trusts & JN Tata Endowment',
      },
      {
        adapterId: 'MahaDbtAdapter',
        sourceId: 'mahadbt_maharashtra',
        domain: 'mahadbt.maharashtra.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['mahadbt.maharashtra.gov.in', 'sarthi-maharashtragov.in', 'mahajyoti.org.in', 'barti.in', 'trti.maharashtra.gov.in'],
        officialUrl: 'https://mahadbt.maharashtra.gov.in',
        organisationName: 'Maharashtra MahaDBT Portal',
      },
      {
        adapterId: 'TnPudhumaiAdapter',
        sourceId: 'tn_pudhumai_penn',
        domain: 'penkalvi.tn.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['penkalvi.tn.gov.in', 'www.tn.gov.in', 'ssp.tn.gov.in', 'adw.tn.gov.in', 'bcmbcmw.tn.gov.in'],
        officialUrl: 'https://www.tn.gov.in',
        organisationName: 'Tamil Nadu Scholarship Portals',
      },
      {
        adapterId: 'TnEdistrictSourceAdapter',
        sourceId: 'tn_edistrict',
        domain: 'edistrict.tn.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['edistrict.tn.gov.in', 'ssp.tn.gov.in', 'umis.tn.gov.in', 'www.tn.gov.in', 'bcmbcmw.tn.gov.in'],
        officialUrl: 'https://edistrict.tn.gov.in',
        organisationName: 'Tamil Nadu e-District & State Scholarship Portal',
      },
      {
        adapterId: 'OdishaStateAdapter',
        sourceId: 'odisha_state_portal',
        domain: 'scholarship.odisha.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['scholarship.odisha.gov.in', 'odisha.gov.in'],
        officialUrl: 'https://scholarship.odisha.gov.in',
        organisationName: 'Odisha State Scholarship Portal',
      },
      {
        adapterId: 'KeralaEGrantzAdapter',
        sourceId: 'kerala_egrantz',
        domain: 'egrantz.kerala.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['egrantz.kerala.gov.in', 'dcescholarship.kerala.gov.in', 'kerala.gov.in'],
        officialUrl: 'https://egrantz.kerala.gov.in',
        organisationName: 'Kerala e-Grantz & DCE Portals',
      },
      {
        adapterId: 'GujaratMysyAdapter',
        sourceId: 'digital_gujarat',
        domain: 'digitalgujarat.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['www.digitalgujarat.gov.in', 'mysy.guj.nic.in', 'scholarships.gujarat.gov.in'],
        officialUrl: 'https://www.digitalgujarat.gov.in',
        organisationName: 'Digital Gujarat & MYSY Portals',
      },
      {
        adapterId: 'DstInspireAdapter',
        sourceId: 'dst_inspire',
        domain: 'online-inspire.gov.in',
        defaultClassification: 'verified_live_opportunity' as const,
        allowedDomains: ['online-inspire.gov.in', 'dst.gov.in'],
        officialUrl: 'https://online-inspire.gov.in',
        organisationName: 'DST INSPIRE Portal',
      },
    ];

    for (const s of specs) {
      this.adapters.set(s.sourceId, makePortalAdapter(s));
    }
  }

  listAdapters(): OfficialSourceAdapter[] {
    return Array.from(this.adapters.values());
  }

  getAdapterForSource(source: Pick<OpportunitySource, 'sourceId' | 'organisationName' | 'officialUrl' | 'allowedDomains' | 'sourceCategory'>): OfficialSourceAdapter {
    const existing = this.adapters.get(source.sourceId);
    if (existing) return existing;
    return makePortalAdapter({
      adapterId: `DynamicAdapter_${source.sourceId}`,
      sourceId: source.sourceId,
      domain: new URL(source.officialUrl).hostname,
      defaultClassification:
        source.sourceCategory === 'open_government_data'
          ? 'historical_education_statistics'
          : 'verified_live_opportunity',
      allowedDomains: source.allowedDomains.length ? source.allowedDomains : [new URL(source.officialUrl).hostname],
      officialUrl: source.officialUrl,
      organisationName: source.organisationName,
    });
  }

  async logAdapterSyncCheck(res: SourceAdapterCheckResult): Promise<void> {
    await this.db.query(
      `INSERT INTO source_snapshots (source_id, snapshot_hash, http_status, accessible, detected_changes, error_message)
       VALUES ($1, $2, $3, $4, '[]'::jsonb, $5)`,
      [res.sourceId, res.snapshotHash, res.httpStatus, res.accessible, res.reason],
    );
  }

  async runSyncWithAudit(
    source: OpportunitySource,
    options?: { performNetworkCheck?: boolean; timeoutMs?: number; maxRetries?: number },
  ): Promise<SourceAdapterCheckResult> {
    const adapter = this.getAdapterForSource(source);
    const result = await adapter.inspectAndCheck({
      performNetworkCheck: options?.performNetworkCheck,
      timeoutMs: options?.timeoutMs,
      rateLimitRpm: source.rateLimitRpm,
      maxRetries: options?.maxRetries,
    });

    await this.logAdapterSyncCheck(result);

    const syncStatus = result.rateLimited
      ? 'skipped_compliance_gate'
      : result.accessible
        ? 'succeeded'
        : options?.performNetworkCheck
          ? 'failed'
          : 'partial_quarantined';

    await this.db.query(
      `INSERT INTO source_sync_logs (
         source_id, finished_at, sync_status, records_fetched, records_inserted, records_updated, records_quarantined,
         http_status, error_summary, duration_ms, retry_count, rate_limited, response_snippet
       ) VALUES ($1, NOW(), $2, $3, 0, 0, 0, $4, $5, $6, $7, $8, $9)`,
      [
        source.sourceId,
        syncStatus,
        result.accessible ? 1 : 0,
        result.httpStatus,
        result.accessible ? null : result.reason,
        result.durationMs,
        result.retryCount,
        result.rateLimited,
        result.responseSnippet ?? null,
      ],
    );

    if (options?.performNetworkCheck) {
      if (result.accessible) {
        await this.db.query(
          `UPDATE opportunity_sources
           SET last_successful_sync = NOW(),
               consecutive_failures = 0,
               last_error_details = NULL,
               last_snapshot_hash = COALESCE($2, last_snapshot_hash),
               updated_at = NOW()
           WHERE source_id = $1`,
          [source.sourceId, result.snapshotHash],
        );
      } else {
        await this.db.query(
          `UPDATE opportunity_sources
           SET consecutive_failures = consecutive_failures + 1,
               last_error_details = $2,
               next_retry_at = NOW() + INTERVAL '6 hours',
               updated_at = NOW()
           WHERE source_id = $1`,
          [source.sourceId, result.reason],
        );
      }
    }

    return result;
  }

  /**
   * Checks API Setu / myScheme live endpoint readiness without fabricating results when credentials are unset.
   */
  checkMySchemeApiStatus(env: { API_SETU_CLIENT_ID?: string; API_SETU_API_KEY?: string }): {
    configured: boolean;
    endpoint: string;
    reason: string | null;
  } {
    const hasClient = Boolean(env.API_SETU_CLIENT_ID?.trim());
    const hasKey = Boolean(env.API_SETU_API_KEY?.trim());
    if (!hasClient || !hasKey) {
      return {
        configured: false,
        endpoint: 'https://apisetu.gov.in/certificate/v3/myscheme',
        reason: 'API_SETU_CLIENT_ID / API_SETU_API_KEY not configured in server/.env; using verified curated rules.',
      };
    }
    return {
      configured: true,
      endpoint: 'https://apisetu.gov.in/certificate/v3/myscheme',
      reason: null,
    };
  }

  /**
   * Executes bounded-concurrency connector checks across all registered official sources while
   * honoring exponential retry backoff (`next_retry_at`) and never auto-promoting unverified schemes.
   */
  async syncAllOfficialSources(
    sources: OpportunitySource[],
    options?: {
      performNetworkCheck?: boolean;
      respectBackoff?: boolean;
      timeoutMs?: number;
      maxConcurrency?: number;
    },
  ): Promise<{
    checkedAt: string;
    totalSources: number;
    executedCount: number;
    skippedBackoffCount: number;
    accessibleCount: number;
    rateLimitedCount: number;
    results: SourceAdapterCheckResult[];
  }> {
    const checkedAt = new Date().toISOString();
    const nowMs = Date.now();
    const maxConcurrency = Math.min(Math.max(options?.maxConcurrency ?? 4, 1), 8);

    const eligible: OpportunitySource[] = [];
    let skippedBackoffCount = 0;

    for (const src of sources) {
      const nextRetry = (src as OpportunitySource & { nextRetryAt?: string | null }).nextRetryAt;
      if (options?.respectBackoff && nextRetry && new Date(nextRetry).getTime() > nowMs) {
        skippedBackoffCount += 1;
        continue;
      }
      eligible.push(src);
    }

    const results: SourceAdapterCheckResult[] = [];
    for (let i = 0; i < eligible.length; i += maxConcurrency) {
      const batch = eligible.slice(i, i + maxConcurrency);
      const settled = await Promise.all(
        batch.map((src) =>
          this.runSyncWithAudit(src, {
            performNetworkCheck: options?.performNetworkCheck,
            timeoutMs: options?.timeoutMs ?? 4500,
          }),
        ),
      );
      results.push(...settled);
    }

    return {
      checkedAt,
      totalSources: sources.length,
      executedCount: results.length,
      skippedBackoffCount,
      accessibleCount: results.filter((r) => r.accessible).length,
      rateLimitedCount: results.filter((r) => r.rateLimited).length,
      results,
    };
  }
}
