import type { AiModelProvider, ParsedDiscoveryFilters } from '../core/aiProvider.js';
import type { SqlDatabase } from '../db/database.js';
import {
  type CanonicalCategory,
  type DiscoveryQueryRequest,
  type OpportunityDTO,
} from '../domain/contracts.js';
import { OpportunityRepository } from '../repositories/opportunityRepository.js';

export interface DiscoveredOpportunityMatch {
  opportunity: OpportunityDTO;
  matchScore: number;
  matchReasons: string[];
}

export interface DiscoveryAgentResult {
  appliedFilters: {
    keywords: string[];
    categories: string[];
    regionCode: string | null;
    deadlineFilter: string;
  };
  results: DiscoveredOpportunityMatch[];
  emptyStateGuidance?: {
    message: string;
    suggestedRelaxations: string[];
  };
}

const CATEGORY_SYNONYMS: Array<{ patterns: RegExp; category: CanonicalCategory }> = [
  { patterns: /\b(scholarship|tuition|merit|post-?matric|pre-?matric|fellowship|stipend)\b/i, category: 'scholarship' },
  { patterns: /\b(farm|farmer|agriculture|agricultural|crop|irrigation|kisan)\b/i, category: 'agricultural_scheme' },
  { patterns: /\b(skill|apprentice|vocational|reskill|upskill|iti|nsdc|certification)\b/i, category: 'skill_development' },
  { patterns: /\b(training|bootcamp|workshop|course)\b/i, category: 'training_programme' },
  { patterns: /\b(business|msme|enterprise|mudra|loan|vendor)\b/i, category: 'business_grant' },
  { patterns: /\b(startup|entrepreneur|founder|incubation)\b/i, category: 'entrepreneurship' },
  { patterns: /\b(intern|internship)\b/i, category: 'internship' },
  { patterns: /\b(job|employment|career|recruitment|vacancy)\b/i, category: 'job' },
  { patterns: /\b(pension|senior|elder|disability|udid|welfare|financial aid|assistance)\b/i, category: 'financial_assistance' },
  { patterns: /\b(scheme|yojana|govt|government)\b/i, category: 'government_scheme' },
];

const REGION_HINTS: Array<{ pattern: RegExp; regionCode: string }> = [
  { pattern: /\b(tamil\s*nadu|chennai|madurai|coimbatore|tnssp|pudhumai)\b/i, regionCode: 'IN-TN' },
  { pattern: /\b(assam|guwahati)\b/i, regionCode: 'IN-AS' },
  { pattern: /\b(arunachal)\b/i, regionCode: 'IN-AR' },
  { pattern: /\b(manipur|imphal)\b/i, regionCode: 'IN-MN' },
  { pattern: /\b(meghalaya|shillong)\b/i, regionCode: 'IN-ML' },
  { pattern: /\b(mizoram|aizawl)\b/i, regionCode: 'IN-MZ' },
  { pattern: /\b(nagaland|kohima)\b/i, regionCode: 'IN-NL' },
  { pattern: /\b(sikkim|gangtok)\b/i, regionCode: 'IN-SK' },
  { pattern: /\b(tripura|agartala)\b/i, regionCode: 'IN-TR' },
  { pattern: /\b(north\s*east|ner|ishan\s*uday)\b/i, regionCode: 'IN-AS' },
  { pattern: /\b(karnataka|bengaluru|bangalore)\b/i, regionCode: 'IN-KA' },
  { pattern: /\b(maharashtra|mumbai|pune)\b/i, regionCode: 'IN-MH' },
  { pattern: /\b(kerala|kochi|trivandrum)\b/i, regionCode: 'IN-KL' },
  { pattern: /\b(india|national|central|all india|nsp|aicte|ugc)\b/i, regionCode: 'IN' },
];

export function extractDeterministicFilters(query: string): ParsedDiscoveryFilters {
  const cleaned = query.trim();
  const categories = new Set<CanonicalCategory>();
  for (const entry of CATEGORY_SYNONYMS) {
    if (entry.patterns.test(cleaned)) {
      categories.add(entry.category);
    }
  }

  let regionCode: string | undefined;
  for (const hint of REGION_HINTS) {
    if (hint.pattern.test(cleaned)) {
      regionCode = hint.regionCode;
      break;
    }
  }

  let deadlineFilter: ParsedDiscoveryFilters['deadlineFilter'];
  if (/\b(closing soon|urgent|this week|due soon|expiring)\b/i.test(cleaned)) {
    deadlineFilter = 'closing_soon';
  } else if (/\b(rolling|anytime|year round|year-round)\b/i.test(cleaned)) {
    deadlineFilter = 'rolling';
  }

  const stopwords = new Set([
    'for', 'the', 'and', 'with', 'find', 'show', 'me', 'in', 'to', 'of', 'a', 'an', 'any', 'need', 'looking',
  ]);
  const keywords = cleaned
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !stopwords.has(tok))
    .slice(0, 10);

  return {
    keywords,
    categories: Array.from(categories),
    regionCode,
    deadlineFilter,
  };
}

export class OpportunityDiscoveryAgent {
  private readonly repo: OpportunityRepository;

  constructor(private readonly db: SqlDatabase) {
    this.repo = new OpportunityRepository(db);
  }

  async discover(
    req: DiscoveryQueryRequest,
    options: {
      aiProvider: AiModelProvider;
      allowAiProvider: boolean;
      timeoutMs: number;
    },
  ): Promise<{ result: DiscoveryAgentResult; aiInvoked: boolean; fallbackTriggered: boolean }> {
    const detFilters = extractDeterministicFilters(req.scrubbedQuery);
    let aiFilters: ParsedDiscoveryFilters | null = null;
    let aiInvoked = false;
    let fallbackTriggered = false;

    if (
      options.allowAiProvider &&
      req.aiConsentGranted &&
      options.aiProvider.providerId !== 'deterministic_only' &&
      req.scrubbedQuery.trim().length > 0
    ) {
      aiInvoked = true;
      try {
        aiFilters = await options.aiProvider.parseDiscoveryFilters({
          scrubbedQuery: req.scrubbedQuery,
          timeoutMs: options.timeoutMs,
        });
      } catch {
        fallbackTriggered = true;
      }
    }

    const explicitCategories = (req.categories ?? []).filter((c) => c !== ('all' as string));
    const inferredCategories = Array.from(
      new Set([...detFilters.categories, ...(aiFilters?.categories ?? [])]),
    );
    const effectiveCategories = explicitCategories.length > 0 ? explicitCategories : [];

    const effectiveRegion =
      req.regionCode && req.regionCode !== 'all'
        ? req.regionCode
        : aiFilters?.regionCode ?? detFilters.regionCode ?? null;

    const effectiveDeadline =
      req.deadlineFilter !== 'all'
        ? req.deadlineFilter
        : aiFilters?.deadlineFilter ?? detFilters.deadlineFilter ?? 'all';

    const mergedKeywords = Array.from(
      new Set([...detFilters.keywords, ...(aiFilters?.keywords ?? [])]),
    ).slice(0, 12);

    // Build grounded SQL query against v_verified_opportunities_public (sample_fixture does not exist here)
    const allowedStatuses = ['officially_verified'];
    if (!req.verifiedOnly && req.includePendingVerification) {
      allowedStatuses.push('awaiting_verification');
    }
    if (!req.verifiedOnly && req.includeExpired) {
      allowedStatuses.push('expired');
    }

    const params: unknown[] = [allowedStatuses];
    const whereParts: string[] = [`v.verification_status = ANY($1::text[])`];

    if (req.academicYear && req.academicYear !== 'all') {
      params.push(req.academicYear);
      whereParts.push(`v.academic_year = $${params.length}`);
    }

    if (req.scholarshipSubCategory && req.scholarshipSubCategory !== 'all') {
      params.push(req.scholarshipSubCategory);
      whereParts.push(`v.scholarship_sub_category = $${params.length}`);
    }

    if (effectiveCategories.length > 0) {
      params.push(effectiveCategories);
      whereParts.push(`v.category = ANY($${params.length}::text[])`);
    }

    if (effectiveRegion) {
      params.push(effectiveRegion);
      if (effectiveRegion === 'IN') {
        whereParts.push(`(v.region_code = $` + params.length + ` OR v.region_code LIKE 'IN-%' OR v.region_code = 'GLOBAL')`);
      } else {
        whereParts.push(
          `(v.region_code = $${params.length} OR v.region_code = 'IN' OR v.region_code = 'GLOBAL')`,
        );
      }
    }

    if (req.targetRoles && req.targetRoles.length > 0) {
      params.push(req.targetRoles);
      whereParts.push(`v.target_roles && $${params.length}::text[]`);
    }

    if (req.sector && req.sector !== 'all') {
      params.push(req.sector);
      whereParts.push(`v.sector = $${params.length}`);
    }

    if (req.gender && req.gender !== 'all') {
      params.push(req.gender);
      whereParts.push(
        `(cardinality(v.allowed_genders) = 0 OR $${params.length} = ANY(v.allowed_genders))`,
      );
    }

    if (req.socialCategory && req.socialCategory !== 'all') {
      params.push(req.socialCategory.toLowerCase());
      whereParts.push(
        `(cardinality(v.allowed_categories) = 0 OR $${params.length} = ANY(v.allowed_categories))`,
      );
    }

    if (req.courseType && req.courseType !== 'all') {
      params.push(req.courseType.toLowerCase());
      whereParts.push(
        `(cardinality(v.course_types) = 0 OR $${params.length} = ANY(v.course_types))`,
      );
    }

    if (req.educationLevel && req.educationLevel !== 'all') {
      params.push(req.educationLevel.toLowerCase());
      whereParts.push(
        `(cardinality(v.education_levels) = 0 OR $${params.length} = ANY(v.education_levels))`,
      );
    }

    if (req.maxFamilyIncomeInr !== undefined && req.maxFamilyIncomeInr !== null) {
      params.push(req.maxFamilyIncomeInr);
      whereParts.push(
        `(v.max_family_income_inr IS NULL OR v.max_family_income_inr >= $${params.length})`,
      );
    }

    if (req.minAwardAmountInr !== undefined && req.minAwardAmountInr !== null) {
      params.push(req.minAwardAmountInr);
      whereParts.push(
        `(COALESCE(v.award_amount_max_inr, v.award_amount_min_inr, 0) >= $${params.length})`,
      );
    }

    if (effectiveDeadline === 'open') {
      whereParts.push(`(v.deadline_at IS NULL OR v.deadline_at >= NOW())`);
    } else if (effectiveDeadline === 'closing_soon') {
      whereParts.push(
        `(v.deadline_at IS NOT NULL AND v.deadline_at >= NOW() AND v.deadline_at <= NOW() + INTERVAL '14 days')`,
      );
    } else if (effectiveDeadline === 'rolling') {
      whereParts.push(`(v.is_rolling = TRUE OR v.deadline_at IS NULL)`);
    } else if (effectiveDeadline === 'closed') {
      whereParts.push(`(v.deadline_at IS NOT NULL AND v.deadline_at < NOW())`);
    }

    let textRankExpr = '0.0';
    if (effectiveRegion && effectiveRegion !== 'IN') {
      params.push(effectiveRegion);
      textRankExpr = `(CASE WHEN v.region_code = $${params.length} THEN 0.75 ELSE 0.0 END)`;
    }
    if (inferredCategories.length > 0 && effectiveCategories.length === 0) {
      params.push(inferredCategories);
      textRankExpr = `(${textRankExpr} + CASE WHEN v.category = ANY($${params.length}::text[]) THEN 1.25 ELSE 0.0 END)`;
    }
    if (mergedKeywords.length > 0) {
      const joinedQuery = mergedKeywords.join(' ');
      params.push(joinedQuery);
      const qIdx = params.length;
      const likePatterns = mergedKeywords.map((k) => `%${k}%`);
      params.push(likePatterns);
      const likeIdx = params.length;

      whereParts.push(`(
        v.search_tsv @@ websearch_to_tsquery('english', $${qIdx})
        OR word_similarity($${qIdx}, v.title) > 0.25
        OR lower(v.title || ' ' || v.provider || ' ' || v.summary) LIKE ANY($${likeIdx}::text[])
      )`);

      textRankExpr = `(${textRankExpr} +
        ts_rank(v.search_tsv, websearch_to_tsquery('english', $${qIdx})) * 2.0
        + word_similarity($${qIdx}, v.title)
      )`;
    }

    params.push(req.limit);
    const limitIdx = params.length;

    const sql = `
      SELECT v.id,
             ${textRankExpr} AS relevance_score
      FROM v_verified_opportunities_public v
      WHERE ${whereParts.join(' AND ')}
      ORDER BY
        (v.verification_status = 'officially_verified') DESC,
        relevance_score DESC,
        v.deadline_at ASC NULLS LAST,
        v.title ASC
      LIMIT $${limitIdx}
    `;

    const matchedRows = await this.db.query<{ id: string; relevance_score: number }>(sql, params);
    const hydrated = await this.repo.hydrateOpportunityRows(matchedRows.rows.map((r) => r.id));
    const scoreById = new Map(matchedRows.rows.map((r) => [r.id, Number(r.relevance_score ?? 0)]));

    const results: DiscoveredOpportunityMatch[] = hydrated.map((opp) => {
      const reasons: string[] = [];
      if (opp.verificationStatus === 'officially_verified') {
        reasons.push(`Officially verified via ${opp.provider}`);
      } else if (opp.verificationStatus === 'awaiting_verification') {
        reasons.push('Awaiting final human verification check');
      } else if (opp.verificationStatus === 'expired') {
        reasons.push('Deadline has passed (archived cycle)');
      }

      if (effectiveCategories.includes(opp.category as CanonicalCategory)) {
        reasons.push(`Matches category "${opp.category.replace(/_/g, ' ')}"`);
      }
      if (effectiveRegion && (opp.regionCode === effectiveRegion || opp.regionCode === 'IN')) {
        reasons.push(`Available in ${opp.geographicScope?.label ?? opp.regionCode}`);
      }
      if (mergedKeywords.length > 0) {
        reasons.push(`Matched search terms in verified catalog metadata`);
      }

      return {
        opportunity: opp,
        matchScore: Number((scoreById.get(opp.id) ?? 0).toFixed(4)),
        matchReasons: reasons,
      };
    });

    const emptyStateGuidance =
      results.length === 0
        ? {
            message:
              'No verified or catalogued opportunities matched those criteria. ANANTA AI does not invent unverified opportunities.',
            suggestedRelaxations: [
              ...(effectiveRegion && effectiveRegion !== 'IN'
                ? [`Broaden region filter from ${effectiveRegion} to All India (IN)`]
                : []),
              ...(effectiveCategories.length > 0
                ? ['Clear category filter to search across all verified categories']
                : []),
              ...(effectiveDeadline !== 'all'
                ? ['Reset deadline filter to include rolling or upcoming cycles']
                : []),
              'Try shorter keywords (e.g., "scholarship", "farmer", "skill")',
            ],
          }
        : undefined;

    return {
      result: {
        appliedFilters: {
          keywords: mergedKeywords,
          categories: effectiveCategories.length > 0 ? effectiveCategories : inferredCategories,
          regionCode: effectiveRegion,
          deadlineFilter: effectiveDeadline,
        },
        results,
        emptyStateGuidance,
      },
      aiInvoked,
      fallbackTriggered,
    };
  }
}
