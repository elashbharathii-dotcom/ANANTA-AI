import type { OpportunityCategory } from '../domain/schemas';
import type { OpportunityAssessment } from '../engine/continuity';
import { DISCOVERY_CATEGORIES } from '../i18n/translations';
import type { AgentRequest, AgentResponse } from './contracts';

export type DeadlineFilter =
  | 'all'
  | 'open'
  | 'upcoming'
  | 'closing_soon'
  | 'rolling'
  | 'closed';
export type DiscoverySortBy =
  | 'relevance'
  | 'award_desc'
  | 'deadline_asc'
  | 'verified_recent'
  | 'title_asc';
export type EligibilityFilter =
  | 'all'
  | 'eligible'
  | 'possibly_eligible'
  | 'more_info_required'
  | 'more_info'
  | 'not_eligible';
export type DiscoveryTabFilter = 'all' | 'recommended' | 'saved' | 'recent';

export interface DiscoveryQueryInput {
  assessments: OpportunityAssessment[];
  query: string;
  category: OpportunityCategory | 'all';
  locationFilter: string; // 'all' | 'IN' | 'IN-TN' | 'GLOBAL'
  deadlineFilter: DeadlineFilter;
  eligibilityFilter: EligibilityFilter;
  viewTab: DiscoveryTabFilter;
  savedIds: Set<string>;
  recentIds: string[];
  roleOnly: boolean;
  sectorFilter?: 'all' | 'government' | 'private' | 'nonprofit';
  genderFilter?: 'all' | 'female' | 'male' | 'other';
  socialCategoryFilter?: string;
  courseTypeFilter?: string;
  educationLevelFilter?: string;
  academicYearFilter?: string;
  subCategoryFilter?: string;
  verifiedOnly?: boolean;
  maxFamilyIncomeInr?: number | null;
  minAwardAmountInr?: number | null;
  providerFilter?: string;
  sortBy?: DiscoverySortBy;
}

export interface DiscoveryResult {
  items: OpportunityAssessment[];
  totalAvailable: number;
  interpretedKeywords: string[];
}

const NL_SYNONYMS: Record<string, string[]> = {
  college: ['scholarship', 'undergraduate', 'postgraduate', 'tuition'],
  school: ['scholarship', 'high school', 'education'],
  farm: ['farmer', 'agricultural', 'irrigation', 'land', 'crop'],
  farmer: ['agricultural', 'irrigation', 'land'],
  business: ['msme', 'entrepreneur', 'grant', 'enterprise'],
  startup: ['entrepreneur', 'grant', 'msme'],
  elder: ['senior', 'pension', '60'],
  old: ['senior', 'pension', '60'],
  disability: ['assistive', 'udid', 'disability'],
  job: ['apprenticeship', 'skills', 'reskilling', 'career'],
  training: ['skill', 'apprenticeship', 'certification', 'training'],
  tamil: ['in-tn', 'tamil nadu', 'in'],
};

function matchesCategory(
  oppCategory: OpportunityCategory,
  selected: OpportunityCategory | 'all',
): boolean {
  if (selected === 'all') return true;
  const group = DISCOVERY_CATEGORIES.find((c) => c.id === selected);
  if (group) {
    return group.aliases.includes(oppCategory);
  }
  return oppCategory === selected;
}

export async function runOpportunityDiscoveryAgent(
  req: AgentRequest<DiscoveryQueryInput>,
): Promise<AgentResponse<DiscoveryResult>> {
  const start = performance.now();
  const {
    assessments,
    query,
    category,
    locationFilter,
    deadlineFilter,
    eligibilityFilter,
    viewTab,
    savedIds,
    recentIds,
    roleOnly,
    sectorFilter = 'all',
    genderFilter = 'all',
    socialCategoryFilter = 'all',
    courseTypeFilter = 'all',
    educationLevelFilter = 'all',
    academicYearFilter = 'all',
    subCategoryFilter = 'all',
    verifiedOnly = false,
    maxFamilyIncomeInr = null,
    minAwardAmountInr = null,
    providerFilter = 'all',
    sortBy = 'relevance',
  } = req.payload;

  const rawTokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const expandedTokens = new Set<string>(rawTokens);
  for (const tok of rawTokens) {
    const syns = NL_SYNONYMS[tok];
    if (syns) {
      for (const s of syns) expandedTokens.add(s);
    }
  }

  const hasRealCatalog = assessments.some((a) => !a.opportunity.isSampleFixture);

  let items = assessments.filter((a) => {
    const opp = a.opportunity;

    if (hasRealCatalog && opp.isSampleFixture) return false;
    if (viewTab === 'saved' && !savedIds.has(opp.id)) return false;
    if (viewTab === 'recent' && !recentIds.includes(opp.id)) return false;
    if (viewTab === 'recommended' && (!a.roleMatched || a.eligibility.status === 'not_eligible')) {
      return false;
    }
    if (roleOnly && !a.roleMatched) return false;
    if (!matchesCategory(opp.category, category)) return false;
    if (sectorFilter !== 'all' && opp.sector !== sectorFilter) return false;
    if (
      genderFilter !== 'all' &&
      opp.allowedGenders &&
      opp.allowedGenders.length > 0 &&
      !opp.allowedGenders.includes(genderFilter)
    ) {
      return false;
    }
    if (
      socialCategoryFilter !== 'all' &&
      opp.allowedCategories &&
      opp.allowedCategories.length > 0 &&
      !opp.allowedCategories.includes(socialCategoryFilter.toLowerCase())
    ) {
      return false;
    }
    if (
      courseTypeFilter !== 'all' &&
      opp.courseTypes &&
      opp.courseTypes.length > 0 &&
      !opp.courseTypes.includes(courseTypeFilter.toLowerCase())
    ) {
      return false;
    }
    if (verifiedOnly && opp.verificationStatus !== 'officially_verified') {
      return false;
    }
    if (
      academicYearFilter !== 'all' &&
      (opp.academicYear ?? '2025-26') !== academicYearFilter
    ) {
      return false;
    }
    if (
      subCategoryFilter !== 'all' &&
      opp.scholarshipSubCategory !== subCategoryFilter
    ) {
      return false;
    }
    if (
      educationLevelFilter !== 'all' &&
      opp.educationLevels &&
      opp.educationLevels.length > 0 &&
      !opp.educationLevels.includes(educationLevelFilter.toLowerCase())
    ) {
      return false;
    }
    if (
      maxFamilyIncomeInr !== null &&
      opp.maxFamilyIncomeInr != null &&
      maxFamilyIncomeInr > opp.maxFamilyIncomeInr
    ) {
      return false;
    }
    if (
      minAwardAmountInr !== null &&
      (opp.awardAmountMaxInr ?? opp.awardAmountMinInr ?? 0) < minAwardAmountInr
    ) {
      return false;
    }

    if (providerFilter && providerFilter !== 'all') {
      const needle = providerFilter.trim().toLowerCase();
      if (!opp.provider.toLowerCase().includes(needle)) {
        return false;
      }
    }

    if (locationFilter !== 'all') {
      const isSameRegion =
        opp.regionCode === locationFilter ||
        ((opp.regionCode === 'IN-TG' || opp.regionCode === 'IN-TS') &&
          (locationFilter === 'IN-TG' || locationFilter === 'IN-TS'));
      if (locationFilter === 'IN') {
        if (opp.regionCode !== 'IN' && !opp.regionCode.startsWith('IN-') && opp.regionCode !== 'GLOBAL') {
          return false;
        }
      } else if (!isSameRegion && opp.regionCode !== 'IN' && opp.regionCode !== 'GLOBAL') {
        return false;
      }
    }

    const nowMs = Date.now();
    if (deadlineFilter === 'open') {
      if (a.daysUntilDeadline !== null && a.daysUntilDeadline < 0) return false;
      if (opp.opensAt != null && opp.opensAt > nowMs) return false;
    } else if (deadlineFilter === 'upcoming') {
      if (opp.opensAt == null || opp.opensAt <= nowMs) return false;
    } else if (deadlineFilter === 'closing_soon') {
      if (a.daysUntilDeadline === null || a.daysUntilDeadline < 0 || a.daysUntilDeadline > 14) {
        return false;
      }
    } else if (deadlineFilter === 'rolling') {
      if (opp.deadlineAt !== null) return false;
    } else if (deadlineFilter === 'closed') {
      if (a.daysUntilDeadline === null || a.daysUntilDeadline >= 0) return false;
    }

    if (eligibilityFilter === 'eligible' && a.eligibility.decision !== 'ELIGIBLE') {
      return false;
    }
    if (
      eligibilityFilter === 'possibly_eligible' &&
      a.eligibility.decision !== 'POTENTIALLY_ELIGIBLE'
    ) {
      return false;
    }
    if (
      eligibilityFilter === 'more_info_required' &&
      a.eligibility.decision !== 'INSUFFICIENT_INFORMATION'
    ) {
      return false;
    }
    if (eligibilityFilter === 'more_info' && a.eligibility.status !== 'possibly_eligible') {
      return false;
    }
    if (eligibilityFilter === 'not_eligible' && a.eligibility.status !== 'not_eligible') {
      return false;
    }

    if (rawTokens.length > 0) {
      const haystack = [
        opp.title,
        opp.simpleTitle?.en ?? '',
        opp.simpleTitle?.ta ?? '',
        opp.summary,
        opp.simpleSummary?.en ?? '',
        opp.simpleSummary?.ta ?? '',
        opp.provider,
        opp.category,
        opp.regionCode,
        opp.geographicScope?.label ?? '',
        ...opp.targetRoles,
        ...(opp.eligibleGroups ?? []),
      ]
        .join(' ')
        .toLowerCase();

      const matchedAny = Array.from(expandedTokens).some((t) =>
        haystack.includes(t),
      );
      if (!matchedAny) return false;
    }

    return true;
  });

  if (viewTab === 'recent') {
    const orderMap = new Map(recentIds.map((id, idx) => [id, idx]));
    items = [...items].sort(
      (a, b) =>
        (orderMap.get(a.opportunity.id) ?? 999) -
        (orderMap.get(b.opportunity.id) ?? 999),
    );
  } else if (sortBy === 'award_desc') {
    items = [...items].sort(
      (a, b) =>
        (b.opportunity.awardAmountMaxInr ?? b.opportunity.awardAmountMinInr ?? 0) -
        (a.opportunity.awardAmountMaxInr ?? a.opportunity.awardAmountMinInr ?? 0),
    );
  } else if (sortBy === 'deadline_asc') {
    items = [...items].sort((a, b) => {
      const da = a.daysUntilDeadline ?? Number.POSITIVE_INFINITY;
      const db = b.daysUntilDeadline ?? Number.POSITIVE_INFINITY;
      if (da !== db) return da - db;
      return a.opportunity.title.localeCompare(b.opportunity.title);
    });
  } else if (sortBy === 'verified_recent') {
    items = [...items].sort((a, b) => {
      const av = a.opportunity.verificationStatus === 'officially_verified' ? 1 : 0;
      const bv = b.opportunity.verificationStatus === 'officially_verified' ? 1 : 0;
      if (bv !== av) return bv - av;
      const ta = a.opportunity.lastVerifiedAt ?? a.opportunity.publishedAt ?? 0;
      const tb = b.opportunity.lastVerifiedAt ?? b.opportunity.publishedAt ?? 0;
      return tb - ta;
    });
  } else if (sortBy === 'title_asc') {
    items = [...items].sort((a, b) =>
      a.opportunity.title.localeCompare(b.opportunity.title),
    );
  }

  return {
    traceId: req.traceId,
    agent: 'opportunity_discovery',
    ok: true,
    executionMode: 'deterministic_local',
    durationMs: Math.round(performance.now() - start),
    data: {
      items,
      totalAvailable: assessments.length,
      interpretedKeywords: Array.from(expandedTokens),
    },
  };
}
