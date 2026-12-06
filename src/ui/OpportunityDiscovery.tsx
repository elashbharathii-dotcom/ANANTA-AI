import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  CalendarClock,
  ExternalLink,
  Info,
  Mic,
  MicOff,
  Search,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AnantaCoreOrchestrator } from '../agents/anantaCore';
import type {
  DeadlineFilter,
  DiscoverySortBy,
  DiscoveryTabFilter,
  EligibilityFilter,
} from '../agents/discoveryAgent';
import type {
  AttributeValue,
  DocumentIndexRecord,
  LocaleCode,
  Opportunity,
  OpportunityCategory,
  ProfileAttribute,
} from '../domain/schemas';
import { isSafeHttpUrl, type OpportunityAssessment } from '../engine/continuity';
import type { ProfileMap } from '../engine/eligibility';
import { rankRecommendedScholarships } from '../engine/recommendation';
import {
  DISCOVERY_CATEGORIES,
  pickLocalized,
  t,
} from '../i18n/translations';
import { CategoryIllustration } from './CategoryVisuals';
import {
  AiAgentExperienceSection,
  ApplicationPrepJourneySection,
  DiscoverHeroAndStatsSection,
  ExperiencesAndFiveStepPlannerBand,
  FinalCtaSection,
  PersonalizedRecommendationsSection,
  StudentFaqSection,
  VerificationTransparencySection,
} from './DiscoverEditorialSections';
import { IndiaOpportunityExplorer } from './IndiaOpportunityExplorer';
import {
  isSpeechSynthesisSupported,
  isVoiceSearchSupported,
  speakText,
  startVoiceSearch,
  stopSpeaking,
} from './VoiceAndSpeech';
import { Button } from './primitives/Button';
import { OfficialOrganizationVisual } from './primitives/OfficialOrganizationVisual';
import { StatusBadge } from './primitives/StatusBadge';

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  scholarship: 'Merit & means tuition awards',
  government_scheme: 'Central & State welfare benefits',
  private_scholarship: 'Verified foundation grants',
  job: 'Public & verified career openings',
  internship: 'Industry & research placements',
  skill_development: 'NSDC & technical skilling',
  business_grant: 'MSME & capital subsidies',
  entrepreneurship: 'Seed & incubator support',
  agricultural_scheme: 'Irrigation, crop & farmer aid',
  financial_assistance: 'Monthly stipends & pensions',
  training_programme: 'Certified training cohorts',
  other_verified: 'Additional verified notices',
};

interface OpportunityDiscoveryProps {
  assessments: OpportunityAssessment[];
  locale: LocaleCode;
  presentationMode: 'simple' | 'detailed';
  savedIds: Set<string>;
  recentIds: string[];
  profileMap?: ProfileMap;
  documents?: DocumentIndexRecord[];
  sourceCount?: number;
  backendStatus?: 'checking' | 'connected' | 'unavailable';
  onRetryBackend?: () => void;
  onToggleSave: (opportunityId: string) => Promise<void>;
  onOpenDetail: (opportunityId: string) => void;
  onStartTracking: (opportunityId: string) => Promise<void>;
  onOpenGuidance: (assessment: OpportunityAssessment) => void;
  onSaveAttribute?: (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => Promise<void>;
  onOpenChat?: (initialPrompt?: string) => void;
  onPrepareApplication?: (opportunity: Opportunity) => void;
  onNavigateVault?: () => void;
  onOpenIntelligence?: () => void;
  initialQuery?: string;
}

const discoveryOrchestrator = new AnantaCoreOrchestrator();

export function OpportunityDiscovery({
  assessments,
  locale,
  presentationMode,
  savedIds,
  recentIds,
  profileMap = {},
  documents = [],
  sourceCount = 9,
  backendStatus = 'checking',
  onRetryBackend,
  onToggleSave,
  onOpenDetail,
  onStartTracking,
  onOpenGuidance,
  onSaveAttribute,
  onOpenChat,
  onPrepareApplication,
  onNavigateVault,
  onOpenIntelligence,
  initialQuery,
}: OpportunityDiscoveryProps) {
  const dict = t(locale);
  const [query, setQuery] = useState(initialQuery ?? '');

  useEffect(() => {
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
    }
  }, [initialQuery]);
  const [category, setCategory] = useState<OpportunityCategory | 'all'>('all');
  const [locationFilter, setLocationFilter] = useState('all');
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>('all');
  const [eligibilityFilter, setEligibilityFilter] =
    useState<EligibilityFilter>('all');
  const [sectorFilter, setSectorFilter] = useState<'all' | 'government' | 'private' | 'nonprofit'>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | 'female' | 'male' | 'other'>('all');
  const [educationLevelFilter, setEducationLevelFilter] = useState('all');
  const [courseTypeFilter, setCourseTypeFilter] = useState('all');
  const [socialCategoryFilter, setSocialCategoryFilter] = useState('all');
  const [academicYearFilter, setAcademicYearFilter] = useState('all');
  const [subCategoryFilter, setSubCategoryFilter] = useState('all');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [maxIncomeFilter, setMaxIncomeFilter] = useState('');
  const [minAwardFilter, setMinAwardFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('all');
  const [sortBy, setSortBy] = useState<DiscoverySortBy>('relevance');
  const [page, setPage] = useState(1);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [viewTab, setViewTab] = useState<DiscoveryTabFilter>('all');
  const [roleOnly, setRoleOnly] = useState(false);
  const [filtered, setFiltered] = useState<OpportunityAssessment[]>(assessments);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const stopVoiceRef = useRef<(() => void) | null>(null);
  const voiceSupported = useMemo(() => isVoiceSearchSupported(), []);
  const ttsSupported = useMemo(() => isSpeechSynthesisSupported(), []);
  const hasRealCatalog = assessments.some((a) => !a.opportunity.isSampleFixture);
  const liveAssessments = useMemo(
    () =>
      hasRealCatalog
        ? assessments.filter((a) => !a.opportunity.isSampleFixture)
        : assessments,
    [assessments, hasRealCatalog],
  );
  const hasSampleFixtures = liveAssessments.some((a) => a.opportunity.isSampleFixture);

  const uniqueProviders = useMemo(() => {
    const set = new Set<string>();
    for (const a of liveAssessments) {
      if (a.opportunity.provider) set.add(a.opportunity.provider);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [liveAssessments]);

  const ITEMS_PER_PAGE = 12;

  const personalizedRecommendations = useMemo(
    () =>
      rankRecommendedScholarships({
        assessments: liveAssessments,
        profileMap,
        savedIds,
      }),
    [liveAssessments, profileMap, savedIds],
  );

  const scrollToElement = (id: string) => {
    const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    let active = true;
    const parsedMaxIncome = maxIncomeFilter.trim() ? Number(maxIncomeFilter) : null;
    const parsedMinAward = minAwardFilter.trim() ? Number(minAwardFilter) : null;
    void discoveryOrchestrator
      .discoverOpportunities(
        {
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
          sectorFilter,
          genderFilter,
          socialCategoryFilter,
          courseTypeFilter,
          educationLevelFilter,
          academicYearFilter,
          subCategoryFilter,
          verifiedOnly,
          maxFamilyIncomeInr: Number.isFinite(parsedMaxIncome) ? parsedMaxIncome : null,
          minAwardAmountInr: Number.isFinite(parsedMinAward) ? parsedMinAward : null,
          providerFilter,
          sortBy,
        },
        locale,
        presentationMode,
      )
      .then((res) => {
        if (active && res.ok && res.data) {
          setPage(1);
          if (viewTab === 'recommended') {
            const ranked = rankRecommendedScholarships({
              assessments: res.data.items,
              profileMap,
              savedIds,
            });
            setFiltered(
              ranked.map((r) => ({
                ...r.assessment,
                matchReasons: r.fitReasons,
              })),
            );
          } else {
            setFiltered(res.data.items);
          }
        }
      });
    return () => {
      active = false;
    };
  }, [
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
    sectorFilter,
    genderFilter,
    educationLevelFilter,
    courseTypeFilter,
    socialCategoryFilter,
    academicYearFilter,
    subCategoryFilter,
    verifiedOnly,
    maxIncomeFilter,
    minAwardFilter,
    providerFilter,
    sortBy,
    profileMap,
    locale,
    presentationMode,
  ]);

  useEffect(() => {
    return () => {
      stopVoiceRef.current?.();
      stopSpeaking();
    };
  }, []);

  const handleVoiceToggle = () => {
    setVoiceError(null);
    if (listening) {
      stopVoiceRef.current?.();
      setListening(false);
      return;
    }
    setListening(true);
    stopVoiceRef.current = startVoiceSearch(
      locale,
      (transcript) => setQuery(transcript),
      () => setListening(false),
      (msg) => setVoiceError(msg),
    );
  };

  const handleListenCard = (item: OpportunityAssessment) => {
    if (speakingId === item.opportunity.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    const title = pickLocalized(
      item.opportunity.simpleTitle,
      item.opportunity.title,
      locale,
    );
    const summary = pickLocalized(
      item.opportunity.simpleSummary,
      item.opportunity.summary,
      locale,
    );
    const who = pickLocalized(
      item.opportunity.whoCanApply,
      item.opportunity.targetRoles.join(', '),
      locale,
    );
    const ok = speakText(`${title}. ${summary}. ${who}. ${item.recommendedNextAction}`, locale);
    if (ok) setSpeakingId(item.opportunity.id);
  };

  const statusTextFor = (label: OpportunityAssessment['statusLabel']): string => {
    switch (label) {
      case 'Open for applications':
        return dict.openForApplications;
      case 'Closing soon':
        return dict.closingSoon;
      case 'Closed':
        return dict.closed;
      case 'Not yet verified':
        return dict.notYetVerified;
      default:
        return dict.moreInfoNeeded;
    }
  };

  return (
    <div className="space-y-10">
      <DiscoverHeroAndStatsSection
        verifiedCount={liveAssessments.length}
        sourceCount={sourceCount}
        categoriesCount={DISCOVERY_CATEGORIES.length}
        hasRealCatalog={hasRealCatalog}
        featuredOpportunity={
          personalizedRecommendations[0]?.assessment.opportunity ??
          liveAssessments[0]?.opportunity ??
          null
        }
        onPrimaryCta={() => scrollToElement('ai-opportunity-planner')}
        onSecondaryCta={() => onOpenChat?.()}
        onOpenFeatured={(id) => onOpenDetail(id)}
      />

      {backendStatus === 'unavailable' && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-4 text-sm text-[var(--color-danger-fg)]"
        >
          <div className="flex items-start gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Backend Opportunity Service Unavailable
              </p>
              <p className="mt-0.5 text-xs">
                Live verified opportunities could not be fetched from the server. Local cached/demonstration items remain explicitly marked and are never presented as verified live opportunities. Your local encrypted Vault remains fully operational.
              </p>
            </div>
          </div>
          {onRetryBackend && (
            <Button size="sm" variant="secondary" onClick={onRetryBackend}>
              Retry Connection
            </Button>
          )}
        </div>
      )}

      {hasSampleFixtures && (
        <div
          role="note"
          className="flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4 text-sm text-[var(--color-fg)]"
        >
          <Info
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-primary)]"
            aria-hidden="true"
          />
          <div>
            <p className="font-medium">
              Illustrative Seed Catalog ({dict.sampleFixtureLabel})
            </p>
            <p className="mt-0.5 text-xs text-[var(--color-fg-muted)]">
              Opportunities marked <strong>{dict.sampleFixtureLabel}</strong> are
              demonstration fixtures—never official live listings. Always verify
              live benefits and deadlines on the linked official portal.
            </p>
          </div>
        </div>
      )}

      {/* Search + Voice Bar */}
      <section
        id="discovery-results-region"
        aria-label="Search and view filters"
        className="glass-panel space-y-4 rounded-[var(--radius-md)] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1">
            <label
              htmlFor="discovery-search-input"
              className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
            >
              Search in plain language
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-fg-muted)]"
                aria-hidden="true"
              />
              <input
                id="discovery-search-input"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={dict.searchPlaceholder}
                className="min-h-[44px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] py-2 pl-9 pr-3 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
              />
            </div>
          </div>

          {voiceSupported && (
            <Button
              variant={listening ? 'danger' : 'secondary'}
              onClick={handleVoiceToggle}
              aria-pressed={listening}
            >
              {listening ? (
                <MicOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4" aria-hidden="true" />
              )}
              {listening ? dict.listeningNow : dict.voiceSearch}
            </Button>
          )}
        </div>

        {voiceError && (
          <p role="alert" className="text-xs text-[var(--color-danger-fg)]">
            {voiceError}
          </p>
        )}

        {/* Quick View Tabs */}
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Discovery view">
          {(
            [
              { id: 'all', label: dict.allTab, count: liveAssessments.length },
              {
                id: 'recommended',
                label: dict.recommendedTab,
                count: liveAssessments.filter(
                  (a) => a.roleMatched && a.eligibility.status !== 'not_eligible',
                ).length,
              },
              { id: 'saved', label: dict.savedTab, count: savedIds.size },
              { id: 'recent', label: dict.recentTab, count: recentIds.length },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={viewTab === tab.id}
              onClick={() => setViewTab(tab.id)}
              className={`min-h-[44px] sm:min-h-[36px] inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                viewTab === tab.id
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                  : 'border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-fg)] hover:border-[var(--color-border-strong)]'
              }`}
            >
              <span>{tab.label}</span>
              <span className="tabular-nums opacity-80">({tab.count})</span>
            </button>
          ))}
        </div>

        {/* Multi-facet Filters */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label
              htmlFor="filter-location"
              className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]"
            >
              Location
            </label>
            <select
              id="filter-location"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-fg)]"
            >
              <option value="all">All locations</option>
              <option value="IN">India (All States &amp; UTs)</option>
              <option value="IN-TN">Tamil Nadu (IN-TN)</option>
              <option value="IN-KA">Karnataka (IN-KA)</option>
              <option value="IN-KL">Kerala (IN-KL)</option>
              <option value="IN-AP">Andhra Pradesh (IN-AP)</option>
              <option value="IN-TG">Telangana (IN-TG)</option>
              <option value="IN-MH">Maharashtra (IN-MH)</option>
              <option value="IN-GJ">Gujarat (IN-GJ)</option>
              <option value="IN-RJ">Rajasthan (IN-RJ)</option>
              <option value="IN-UP">Uttar Pradesh (IN-UP)</option>
              <option value="IN-BR">Bihar (IN-BR)</option>
              <option value="IN-WB">West Bengal (IN-WB)</option>
              <option value="IN-OR">Odisha (IN-OR)</option>
              <option value="IN-MP">Madhya Pradesh (IN-MP)</option>
              <option value="IN-DL">Delhi NCT (IN-DL)</option>
              <option value="IN-HR">Haryana (IN-HR)</option>
              <option value="IN-PB">Punjab (IN-PB)</option>
              <option value="IN-AS">Assam (IN-AS)</option>
              <option value="IN-JH">Jharkhand (IN-JH)</option>
              <option value="IN-CG">Chhattisgarh (IN-CG)</option>
              <option value="IN-HP">Himachal Pradesh (IN-HP)</option>
              <option value="IN-UK">Uttarakhand (IN-UK)</option>
              <option value="IN-GA">Goa (IN-GA)</option>
              <option value="IN-JK">Jammu &amp; Kashmir (IN-JK)</option>
              <option value="IN-AR">Arunachal Pradesh (IN-AR)</option>
              <option value="IN-MN">Manipur (IN-MN)</option>
              <option value="IN-ML">Meghalaya (IN-ML)</option>
              <option value="IN-MZ">Mizoram (IN-MZ)</option>
              <option value="IN-NL">Nagaland (IN-NL)</option>
              <option value="IN-SK">Sikkim (IN-SK)</option>
              <option value="IN-TR">Tripura (IN-TR)</option>
              <option value="IN-PY">Puducherry (IN-PY)</option>
              <option value="IN-LA">Ladakh (IN-LA)</option>
              <option value="IN-LD">Lakshadweep (IN-LD)</option>
              <option value="IN-DN">Dadra &amp; Nagar Haveli / Daman &amp; Diu (IN-DN)</option>
              <option value="GLOBAL">Multi-Region / Overseas</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-deadline"
              className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]"
            >
              Deadline
            </label>
            <select
              id="filter-deadline"
              value={deadlineFilter}
              onChange={(e) => setDeadlineFilter(e.target.value as DeadlineFilter)}
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-fg)]"
            >
              <option value="all">Any deadline</option>
              <option value="open">Open for applications</option>
              <option value="upcoming">Upcoming cycle</option>
              <option value="closing_soon">Closing soon (≤ 14 days)</option>
              <option value="rolling">Rolling / Cycle Unconfirmed</option>
              <option value="closed">Closed</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="filter-eligibility"
              className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]"
            >
              Eligibility match
            </label>
            <select
              id="filter-eligibility"
              value={eligibilityFilter}
              onChange={(e) =>
                setEligibilityFilter(e.target.value as EligibilityFilter)
              }
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-fg)]"
            >
              <option value="all">All statuses</option>
              <option value="eligible">Eligible</option>
              <option value="possibly_eligible">Possibly eligible</option>
              <option value="more_info_required">More information required</option>
              <option value="not_eligible">Not eligible</option>
            </select>
          </div>

          <div className="flex items-end gap-2">
            <label className="flex min-h-[44px] sm:min-h-[38px] flex-1 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-1.5 text-sm text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={roleOnly}
                onChange={(e) => setRoleOnly(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              My roles only
            </label>
            <label className="flex min-h-[44px] sm:min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={verifiedOnly}
                onChange={(e) => setVerifiedOnly(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              Verified only
            </label>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowAdvancedFilters((v) => !v)}
            >
              {showAdvancedFilters ? 'Hide Filters' : 'More Filters'}
            </Button>
          </div>
        </div>

        {showAdvancedFilters && (
          <div className="grid gap-3 border-t border-[var(--color-border)] pt-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="filter-sector" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Sector
              </label>
              <select
                id="filter-sector"
                value={sectorFilter}
                onChange={(e) =>
                  setSectorFilter(e.target.value as 'all' | 'government' | 'private' | 'nonprofit')
                }
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Sectors</option>
                <option value="government">Government (Central / State)</option>
                <option value="private">Private / Foundation</option>
                <option value="nonprofit">Nonprofit</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-edu-level" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Education Level
              </label>
              <select
                id="filter-edu-level"
                value={educationLevelFilter}
                onChange={(e) => setEducationLevelFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Levels</option>
                <option value="high_school">High School</option>
                <option value="diploma">Diploma</option>
                <option value="undergraduate">Undergraduate</option>
                <option value="postgraduate">Postgraduate</option>
                <option value="doctoral">PhD / Doctoral</option>
                <option value="vocational">Vocational / ITI</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-course-type" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Course / Stream
              </label>
              <select
                id="filter-course-type"
                value={courseTypeFilter}
                onChange={(e) => setCourseTypeFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Streams</option>
                <option value="engineering">Engineering / B.Tech</option>
                <option value="technical_degree">Technical Degree</option>
                <option value="diploma">Diploma</option>
                <option value="undergraduate">General UG</option>
                <option value="medical">Medical</option>
                <option value="arts_science">Arts &amp; Science</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-gender" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Gender Eligibility
              </label>
              <select
                id="filter-gender"
                value={genderFilter}
                onChange={(e) => setGenderFilter(e.target.value as 'all' | 'female' | 'male' | 'other')}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Genders</option>
                <option value="female">Female / Girl Students</option>
                <option value="male">Male</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-social-cat" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Community / Category
              </label>
              <select
                id="filter-social-cat"
                value={socialCategoryFilter}
                onChange={(e) => setSocialCategoryFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Categories</option>
                <option value="general">General</option>
                <option value="obc">OBC</option>
                <option value="sc">SC</option>
                <option value="st">ST</option>
                <option value="ews">EWS</option>
                <option value="minority">Minority</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-max-income" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Your Family Income (₹/yr)
              </label>
              <input
                id="filter-max-income"
                type="number"
                min={0}
                value={maxIncomeFilter}
                onChange={(e) => setMaxIncomeFilter(e.target.value)}
                placeholder="e.g. 400000"
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              />
            </div>

            <div>
              <label htmlFor="filter-min-award" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Min Award Amount (₹)
              </label>
              <input
                id="filter-min-award"
                type="number"
                min={0}
                value={minAwardFilter}
                onChange={(e) => setMinAwardFilter(e.target.value)}
                placeholder="e.g. 25000"
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              />
            </div>

            <div>
              <label htmlFor="filter-academic-year" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Academic Year
              </label>
              <select
                id="filter-academic-year"
                value={academicYearFilter}
                onChange={(e) => setAcademicYearFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Academic Years</option>
                <option value="2025-26">2025-26</option>
                <option value="2026-27">2026-27</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-sub-category" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Scholarship Specialization
              </label>
              <select
                id="filter-sub-category"
                value={subCategoryFilter}
                onChange={(e) => setSubCategoryFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Specializations</option>
                <option value="pre_matric">Pre-Matric / School</option>
                <option value="post_matric">Post-Matric</option>
                <option value="ug_merit">UG / PG Merit</option>
                <option value="engineering_diploma">Engineering &amp; Diploma</option>
                <option value="research_fellowship">Research Fellowships</option>
                <option value="minority">Minority Welfare</option>
                <option value="sc_st_obc_ews">SC / ST / OBC / EWS</option>
                <option value="disability">Disabilities (UDID / PwD)</option>
                <option value="girl_child">Girl-Child Education</option>
                <option value="state_welfare">State Welfare Schemes</option>
                <option value="private_foundation">Private Foundations</option>
                <option value="overseas">Overseas Study</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-provider" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Provider / Ministry / Trust
              </label>
              <select
                id="filter-provider"
                value={providerFilter}
                onChange={(e) => setProviderFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="all">All Providers ({uniqueProviders.length})</option>
                {uniqueProviders.map((prov) => (
                  <option key={prov} value={prov}>
                    {prov}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="filter-sort-by" className="mb-1 block text-xs font-medium text-[var(--color-fg-muted)]">
                Sort Results By
              </label>
              <select
                id="filter-sort-by"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as DiscoverySortBy)}
                className="min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="relevance">Relevance / Default</option>
                <option value="award_desc">Highest Award First</option>
                <option value="deadline_asc">Earliest Deadline First</option>
                <option value="verified_recent">Recently Verified</option>
                <option value="title_asc">Alphabetical (A–Z)</option>
              </select>
            </div>
          </div>
        )}
      </section>

      {/* Visual Category Cards */}
      <section aria-labelledby="categories-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2
            id="categories-heading"
            className="text-sm font-semibold uppercase tracking-wider text-[var(--color-fg-muted)]"
          >
            Browse by Opportunity Type
          </h2>
          {category !== 'all' && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCategory('all')}
            >
              Show all categories
            </Button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {DISCOVERY_CATEGORIES.map((cat) => {
            const selected = category === cat.id;
            const count = liveAssessments.filter((a) =>
              cat.aliases.includes(a.opportunity.category),
            ).length;
            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setCategory(selected ? 'all' : cat.id)}
                className={`flex min-h-[82px] cursor-pointer flex-col justify-between rounded-[var(--radius-md)] border p-3 text-left transition-colors ${
                  selected
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)] text-[var(--color-primary)]'
                    : 'glass-panel text-[var(--color-fg)] hover:border-[var(--color-border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <CategoryIllustration category={cat.id} />
                  <span className="tabular-nums text-xs text-[var(--color-fg-muted)]">
                    {count}
                  </span>
                </div>
                <div className="mt-2">
                  <span className="block text-xs font-semibold leading-snug">
                    {dict.categoryLabels[cat.id] ?? cat.id}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[var(--color-fg-muted)]">
                    {CATEGORY_DESCRIPTIONS[cat.id] ?? 'Verified category'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Portal & Scheme Quick Filter Pills */}
      <div className="flex flex-wrap items-center gap-2" aria-label="Portal and type quick filters">
        <span className="text-xs font-semibold text-[var(--color-fg-muted)]">Quick Filter:</span>
        {(
          [
            { label: 'Central Govt', action: () => { setSectorFilter('government'); setLocationFilter('IN'); setQuery(''); } },
            { label: 'State Govt', action: () => { setSectorFilter('government'); setLocationFilter('IN-TN'); setQuery(''); } },
            { label: 'AICTE', action: () => { setQuery('aicte'); setCategory('all'); } },
            { label: 'NSP', action: () => { setQuery('nsp'); setCategory('all'); } },
            { label: 'Private Scholarships', action: () => { setCategory('private_scholarship'); setQuery(''); } },
            { label: 'Internships', action: () => { setCategory('internship'); setQuery(''); } },
            { label: 'Jobs', action: () => { setCategory('job'); setQuery(''); } },
            { label: 'Skill Development', action: () => { setCategory('skill_development'); setQuery(''); } },
            { label: 'Financial Assistance', action: () => { setCategory('financial_assistance'); setQuery(''); } },
            {
              label: 'Clear',
              action: () => {
                setQuery('');
                setCategory('all');
                setSectorFilter('all');
                setLocationFilter('all');
                setAcademicYearFilter('all');
                setSubCategoryFilter('all');
                setProviderFilter('all');
                setSortBy('relevance');
                setDeadlineFilter('all');
                setEligibilityFilter('all');
                setMaxIncomeFilter('');
                setMinAwardFilter('');
                setVerifiedOnly(false);
              },
            },
          ] as const
        ).map((pill) => (
          <button
            key={pill.label}
            type="button"
            onClick={pill.action}
            className="glass-panel-subtle cursor-pointer rounded-full px-3 py-1 text-xs font-medium text-[var(--color-fg)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
          >
            {pill.label}
          </button>
        ))}
        {onOpenIntelligence && (
          <Button variant="secondary" size="sm" onClick={onOpenIntelligence} className="ml-auto rounded-full">
            Open Data Intelligence Centre
          </Button>
        )}
      </div>

      {/* Results List — Premium 3-Column Visual Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] p-8 text-center">
          <p className="text-sm font-medium text-[var(--color-fg)]">
            No opportunities match these filters yet.
          </p>
          <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
            Try clearing search text, switching back to All Opportunities, or
            changing your location filter.
          </p>
          <div className="mt-4 flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setQuery('');
                setCategory('all');
                setLocationFilter('all');
                setDeadlineFilter('all');
                setProviderFilter('all');
                setSortBy('relevance');
                setEligibilityFilter('all');
                setViewTab('all');
                setRoleOnly(false);
              }}
            >
              Reset All Filters
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-fg-muted)]">
            <span>
              Showing{' '}
              <strong className="text-[var(--color-fg)]">
                {(Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))) - 1) * ITEMS_PER_PAGE + 1}
              </strong>
              –
              <strong className="text-[var(--color-fg)]">
                {Math.min(
                  Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))) * ITEMS_PER_PAGE,
                  filtered.length,
                )}
              </strong>{' '}
              of <strong className="text-[var(--color-fg)]">{filtered.length}</strong> opportunities
            </span>
            <div className="flex items-center gap-2">
              <label htmlFor="quick-sort-select" className="text-xs font-medium text-[var(--color-fg-muted)]">
                Sort:
              </label>
              <select
                id="quick-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as DiscoverySortBy)}
                className="rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2 py-1 text-xs text-[var(--color-fg)]"
              >
                <option value="relevance">Relevance</option>
                <option value="award_desc">Highest Award</option>
                <option value="deadline_asc">Earliest Deadline</option>
                <option value="verified_recent">Recently Verified</option>
                <option value="title_asc">Title (A–Z)</option>
              </select>
            </div>
          </div>
          <div
            data-testid="discovery-cards-grid"
            className="grid gap-5 md:grid-cols-2 lg:grid-cols-3"
          >
            {filtered
              .slice(
                (Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))) - 1) * ITEMS_PER_PAGE,
                Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))) * ITEMS_PER_PAGE,
              )
              .map((item) => {
            const { opportunity, eligibility, daysUntilDeadline } = item;
            const isSaved = savedIds.has(opportunity.id);
            const displayTitle =
              presentationMode === 'simple'
                ? pickLocalized(
                    opportunity.simpleTitle,
                    opportunity.title,
                    locale,
                  )
                : opportunity.title;
            const displaySummary =
              presentationMode === 'simple'
                ? pickLocalized(
                    opportunity.simpleSummary,
                    opportunity.summary,
                    locale,
                  )
                : opportunity.summary;
            const safeApplyUrl = isSafeHttpUrl(
              opportunity.applicationUrl ?? opportunity.sourceUrl,
            )
              ? (opportunity.applicationUrl ?? opportunity.sourceUrl)
              : null;

            return (
              <article
                key={opportunity.id}
                className="glass-strip group flex flex-col overflow-hidden rounded-2xl transition-shadow hover:shadow-[var(--shadow-drawer)]"
              >
                {/* Official Organization Crest / Verified Scheme Visual + Verification & Bookmark Controls */}
                <div className="relative overflow-hidden border-b border-[var(--color-border)] bg-[var(--color-surface-subtle)]">
                  <OfficialOrganizationVisual opportunity={opportunity} heightClass="h-44" />

                  <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge
                        tone={
                          opportunity.verificationStatus === 'officially_verified'
                            ? 'success'
                            : opportunity.verificationStatus === 'awaiting_verification'
                              ? 'warning'
                              : opportunity.verificationStatus === 'expired'
                                ? 'danger'
                                : 'neutral'
                        }
                      >
                        {opportunity.verificationStatus === 'officially_verified'
                          ? dict.officiallyVerifiedLabel
                          : opportunity.verificationStatus === 'awaiting_verification'
                            ? 'Verification pending'
                            : opportunity.verificationStatus === 'expired'
                              ? 'Expired Cycle'
                              : dict.sampleFixtureLabel}
                      </StatusBadge>
                      {opportunity.dataFreshnessStatus && (
                        <StatusBadge
                          tone={
                            opportunity.dataFreshnessStatus === 'live'
                              ? 'success'
                              : opportunity.dataFreshnessStatus === 'cached'
                                ? 'accent'
                                : opportunity.dataFreshnessStatus === 'expired'
                                  ? 'danger'
                                  : 'warning'
                          }
                        >
                          {opportunity.dataFreshnessStatus === 'live'
                            ? 'Live Check'
                            : opportunity.dataFreshnessStatus === 'cached'
                              ? 'Cached Catalog'
                              : opportunity.dataFreshnessStatus === 'expired'
                                ? 'Expired'
                                : 'Unverified'}
                        </StatusBadge>
                      )}
                    </div>

                    <button
                      type="button"
                      aria-pressed={isSaved}
                      aria-label={isSaved ? dict.savedOpportunity : dict.saveOpportunity}
                      onClick={() => void onToggleSave(opportunity.id)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-[var(--color-border)] bg-white/95 text-[#0F172A] shadow-sm transition-colors hover:bg-white"
                    >
                      {isSaved ? (
                        <BookmarkCheck className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                      ) : (
                        <Bookmark className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Card Body on Crisp White Surface */}
                <div className="flex flex-1 flex-col justify-between bg-white p-4">
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2 border-b border-[var(--color-border)] pb-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-semibold text-[#1D4ED8]">
                          {opportunity.provider}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-xs font-bold text-[#0F766E]">
                          {opportunity.benefitAmountText ?? opportunity.benefitSummary}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full border border-[var(--color-border)] bg-[#FAFBFD] px-2.5 py-0.5 text-[10px] font-semibold text-[#334155]">
                        {opportunity.geographicScope?.label ?? opportunity.regionCode}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge tone="accent">
                        {dict.categoryLabels[opportunity.category] ??
                          opportunity.category.replace(/_/g, ' ')}
                      </StatusBadge>
                      <StatusBadge
                        tone={
                          item.statusLabel === 'Closing soon'
                            ? 'warning'
                            : item.statusLabel === 'Closed'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {statusTextFor(item.statusLabel)}
                      </StatusBadge>
                      <StatusBadge
                        tone={
                          eligibility.decision === 'ELIGIBLE'
                            ? 'success'
                            : eligibility.decision === 'NOT_ELIGIBLE'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {eligibility.decision === 'ELIGIBLE'
                          ? `Eligible (${eligibility.metCount}/${eligibility.totalCount})`
                          : eligibility.decision === 'NOT_ELIGIBLE'
                            ? 'Not eligible'
                            : eligibility.decision === 'POTENTIALLY_ELIGIBLE'
                              ? 'Possibly eligible'
                              : `More information required (${eligibility.missingFields.length})`}
                      </StatusBadge>
                    </div>

                    <h3 className="line-clamp-2 text-base font-bold leading-snug text-[var(--color-fg)]">
                      {displayTitle}
                    </h3>

                    <p className="line-clamp-2 text-xs leading-relaxed text-[var(--color-fg-muted)]">
                      {displaySummary}
                    </p>

                    <p className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--color-fg)]">
                      {eligibility.decision === 'ELIGIBLE'
                        ? `AI Match: All ${eligibility.totalCount} criteria satisfied.`
                        : eligibility.decision === 'NOT_ELIGIBLE'
                          ? `Reason: ${eligibility.criteria.filter((c) => c.outcome === 'unmet' && c.isHardRequirement).map((c) => c.label).join('; ') || 'Hard criterion not met.'}`
                          : eligibility.decision === 'POTENTIALLY_ELIGIBLE'
                            ? `Possible match: Verify ${eligibility.criteria.filter((c) => c.outcome !== 'met').map((c) => c.label).join(', ')}.`
                            : `More info needed: ${eligibility.missingFields.join(', ')}.`}
                    </p>

                    <p className="tabular-nums flex items-center gap-1.5 text-[11px] text-[var(--color-fg-muted)]">
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {opportunity.deadlineAt
                        ? `Deadline: ${new Date(opportunity.deadlineAt).toLocaleDateString()} (${
                            daysUntilDeadline !== null && daysUntilDeadline >= 0
                              ? `${daysUntilDeadline}d left`
                              : 'Closed'
                          })${opportunity.renewalDeadlineAt ? ` • Renewal: ${new Date(opportunity.renewalDeadlineAt).toLocaleDateString()}` : ''}`
                        : opportunity.opensAt && opportunity.opensAt > Date.now()
                          ? `Opens: ${new Date(opportunity.opensAt).toLocaleDateString()} (Upcoming)`
                          : 'Rolling / Annual Portal Cycle'}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--color-fg-muted)]">
                      <span>
                        AY {opportunity.academicYear ?? '2025-26'} •{' '}
                        {opportunity.lastVerifiedAt
                          ? `Verified ${new Date(opportunity.lastVerifiedAt).toLocaleDateString()}`
                          : 'Pending review'}
                        {opportunity.deadlineSource ? ` • Source: ${opportunity.deadlineSource}` : ''}
                      </span>
                      {isSafeHttpUrl(opportunity.sourceUrl) && (
                        <a
                          href={opportunity.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-[var(--color-primary)] hover:underline"
                        >
                          Official Source
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Card Footer CTAs */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-3">
                    <Button
                      variant="primary"
                      size="sm"
                      className="flex-1 rounded-xl"
                      onClick={() => onOpenDetail(opportunity.id)}
                    >
                      View Full Details
                    </Button>
                    {!item.lifecycle && eligibility.status !== 'not_eligible' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void onStartTracking(opportunity.id)}
                        className="rounded-xl"
                      >
                        Track
                      </Button>
                    )}
                    {safeApplyUrl && (
                      <a
                        href={safeApplyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        Apply Now
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                    {ttsSupported && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={speakingId === opportunity.id ? dict.stopListening : dict.listenAloud}
                        onClick={() => handleListenCard(item)}
                      >
                        {speakingId === opportunity.id ? (
                          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          </div>
          {filtered.length > ITEMS_PER_PAGE && (
            <nav
              aria-label="Opportunity catalog pagination"
              className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)]/80 px-4 py-3 text-xs"
            >
              <span className="text-[var(--color-fg-muted)]">
                Page{' '}
                <strong className="text-[var(--color-fg)]">
                  {Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE)))}
                </strong>{' '}
                of{' '}
                <strong className="text-[var(--color-fg)]">
                  {Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))}
                </strong>
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))) <= 1}
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                    scrollToElement('discovery-results-region');
                  }}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={
                    Math.min(page, Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))) >=
                    Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE))
                  }
                  onClick={() => {
                    const maxP = Math.max(1, Math.ceil(filtered.length / ITEMS_PER_PAGE));
                    setPage((p) => Math.min(maxP, p + 1));
                    scrollToElement('discovery-results-region');
                  }}
                >
                  Next
                </Button>
              </div>
            </nav>
          )}
        </>
      )}

      <ExperiencesAndFiveStepPlannerBand
        profileMap={profileMap}
        documents={documents}
        onExploreCategory={(cat) => {
          setCategory(cat);
          scrollToElement('discovery-results-region');
        }}
        onSaveAttribute={onSaveAttribute}
        onApplyPlannerFilters={(f) => {
          if (f.educationLevel) setEducationLevelFilter(f.educationLevel);
          if (f.courseType) setCourseTypeFilter(f.courseType);
          if (f.regionCode) setLocationFilter(f.regionCode);
          if (f.maxIncomeInr) setMaxIncomeFilter(f.maxIncomeInr);
          setViewTab('recommended');
          setShowAdvancedFilters(true);
          scrollToElement('discovery-results-region');
        }}
        onAskAiAnything={(prompt) => onOpenChat?.(prompt)}
        onNavigateVault={onNavigateVault}
      />

      <AiAgentExperienceSection
        onTriggerPrompt={(prompt) => onOpenChat?.(prompt)}
      />

      <PersonalizedRecommendationsSection
        recommendations={personalizedRecommendations}
        onOpenDetail={onOpenDetail}
        onPrepareApplication={onPrepareApplication}
      />

      <ApplicationPrepJourneySection
        onPrepareApplication={() => {
          const target =
            personalizedRecommendations[0]?.assessment ?? liveAssessments[0];
          if (!target) return;
          if (onPrepareApplication) {
            onPrepareApplication(target.opportunity);
          } else {
            onOpenGuidance(target);
          }
        }}
      />

      <VerificationTransparencySection />

      <IndiaOpportunityExplorer
        assessments={liveAssessments}
        selectedRegion={locationFilter}
        onSelectRegion={(regionCode) => {
          setLocationFilter(regionCode);
          scrollToElement('discovery-results-region');
        }}
        onOpenDetail={onOpenDetail}
      />

      <StudentFaqSection />

      <FinalCtaSection
        onStartDiscovering={() => scrollToElement('ai-opportunity-planner')}
        onTalkToAssistant={() => onOpenChat?.()}
      />
    </div>
  );
}
