import { useState } from 'react';
import {
  ArrowRight,
  Award,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  GraduationCap,
  HelpCircle,
  Landmark,
  Layers,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  AttributeValue,
  DocumentIndexRecord,
  Opportunity,
  OpportunityCategory,
  ProfileAttribute,
} from '../domain/schemas';
import { PROFILE_ATTRIBUTE_CATALOG } from '../domain/seed';
import { isSafeHttpUrl } from '../engine/continuity';
import type { RecommendedScholarshipItem } from '../engine/recommendation';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

/* -------------------------------------------------------------------------- */
/* 2 & 3. Full-Bleed Hero + Floating Glass AI Card + Overlapping Stats Bar    */
/* -------------------------------------------------------------------------- */

export function DiscoverHeroAndStatsSection({
  verifiedCount,
  sourceCount,
  categoriesCount,
  hasRealCatalog,
  featuredOpportunity,
  onPrimaryCta,
  onSecondaryCta,
  onOpenFeatured,
}: {
  verifiedCount: number;
  sourceCount: number;
  categoriesCount: number;
  hasRealCatalog: boolean;
  featuredOpportunity?: Opportunity | null;
  onPrimaryCta: () => void;
  onSecondaryCta: () => void;
  onOpenFeatured?: (id: string) => void;
}) {
  return (
    <div className="space-y-0">
      <section
        aria-labelledby="discover-hero-heading"
        className="relative overflow-hidden rounded-[24px] border border-white/25 bg-[#081936] shadow-[var(--shadow-drawer)]"
      >
        {/* Full-bleed unwashed vibrant campus photography */}
        <img
          src="/images/hero-campus.jpg"
          alt="Indian college students studying and collaborating on a sunny campus"
          className="absolute inset-0 h-full w-full object-cover object-center"
        />
        {/* Restrained directional scrim ONLY under left hero copy so right campus photo stays vivid */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#06142E]/88 via-[#0A2045]/58 to-transparent"
        />

        <div className="relative z-10 grid items-center gap-8 px-6 py-10 sm:px-10 sm:py-14 lg:grid-cols-12 lg:px-12 lg:py-16">
          {/* Left Hero Story */}
          <div className="space-y-5 text-white lg:col-span-7">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/12 px-3.5 py-1 text-xs font-semibold text-white backdrop-blur-md">
                <Sparkles className="h-3.5 w-3.5 text-[#5EEAD4]" aria-hidden="true" />
                ANANTA AI — Opportunity Continuity Platform
              </span>
            </div>

            <h2
              id="discover-hero-heading"
              className="heading-balance text-3xl font-bold leading-tight tracking-tight text-white drop-shadow-xs sm:text-4xl lg:text-[2.75rem]"
            >
              Your Future. Your Opportunities. One Intelligent Platform.
            </h2>

            <p className="max-w-[54ch] text-sm leading-relaxed text-slate-100 sm:text-base">
              Discover verified Indian scholarships, government welfare schemes, internships, and educational financial aid matched accurately to your academic and household profile.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1 pb-2">
              <Button
                variant="primary"
                size="md"
                onClick={onPrimaryCta}
                className="rounded-full bg-[#2563EB] px-5 text-white shadow-md hover:bg-[#1D4ED8]"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                Discover My Opportunities
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
              <button
                type="button"
                onClick={onSecondaryCta}
                className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full border border-white/30 bg-white/12 px-5 py-2 text-sm font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
              >
                <Bot className="h-4 w-4 text-[#5EEAD4]" aria-hidden="true" />
                Meet Your AI Assistant
              </button>
            </div>
          </div>

          {/* Right Frosted Translucent Glass Spotlight Card */}
          <div className="lg:col-span-5 lg:justify-self-end lg:w-full lg:max-w-[360px]">
            <div className="hero-glass-dark rounded-2xl p-5 text-white">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#5EEAD4]/40 bg-[#0F766E]/45 px-2.5 py-0.5 text-[11px] font-semibold text-[#CCFBF1]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#5EEAD4]" aria-hidden="true" />
                  AI Intelligence Active
                </span>
                <span className="text-[11px] font-medium text-slate-200">
                  Zero-PII Vault
                </span>
              </div>

              {featuredOpportunity ? (
                <div className="mt-3 border-b border-white/15 pb-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#93C5FD]">
                    Verified Spotlight
                  </p>
                  <p className="mt-1 line-clamp-2 text-sm font-bold leading-snug text-white">
                    {featuredOpportunity.title}
                  </p>
                  <p className="mt-1 text-sm font-extrabold text-[#5EEAD4]">
                    {featuredOpportunity.benefitAmountText ?? featuredOpportunity.benefitSummary}
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-sm font-bold text-white">
                  Autonomous Scholarship Intelligence
                </p>
              )}

              <ul className="mt-3 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11px] text-slate-100">
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
                  AI matching
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
                  Verified portals
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
                  Eligibility rules
                </li>
                <li className="flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5EEAD4]" aria-hidden="true" />
                  Doc checklists
                </li>
              </ul>

              <button
                type="button"
                onClick={() =>
                  featuredOpportunity && onOpenFeatured
                    ? onOpenFeatured(featuredOpportunity.id)
                    : onPrimaryCta()
                }
                className="mt-4 w-full cursor-pointer rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-[#0F172A] shadow-sm transition-colors hover:bg-[#EFF6FF]"
              >
                {featuredOpportunity ? 'Inspect Verified Scheme' : 'Explore Now'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Floating Frosted Glass Horizontal Statistics Strip */}
      <section
        aria-label="Verified platform metrics"
        className="glass-strip relative z-20 mx-2 -mt-6 rounded-2xl px-4 py-4 sm:mx-6 sm:-mt-8 sm:px-8"
      >
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-primary-subtle)] text-[var(--color-primary)]">
              <Award className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="tabular-nums text-lg font-bold text-[var(--color-fg)]">
                {verifiedCount}
              </p>
              <p className="text-xs text-[var(--color-fg-muted)]">
                {hasRealCatalog ? 'Verified Opportunities' : 'Catalogued Opportunities'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
              <Landmark className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="tabular-nums text-lg font-bold text-[var(--color-fg)]">
                {sourceCount}
              </p>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Official Government Sources
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-primary-subtle)] text-[var(--color-primary)]">
              <GraduationCap className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="tabular-nums text-lg font-bold text-[var(--color-fg)]">
                {categoriesCount}
              </p>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Scholarship Categories
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-accent-subtle)] text-[var(--color-accent)]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold text-[var(--color-fg)]">
                Local-First Access
              </p>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Students Supported Free (No User Telemetry)
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5 & 7. Contrast Navy Experiences Band + Overlapping 5-Step Glass Planner    */
/* -------------------------------------------------------------------------- */

const EXPERIENCE_PILLARS: Array<{
  id: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  filterCategory: OpportunityCategory;
}> = [
  {
    id: 'exp-edu',
    title: 'Education & Scholarships',
    description: 'Find scholarships, fellowships and educational financial assistance.',
    image: '/images/exp-education.jpg',
    alt: 'Indian students studying in a sunlit modern university library',
    filterCategory: 'scholarship',
  },
  {
    id: 'exp-career',
    title: 'Career & Employment',
    description: 'Discover jobs, internships and apprenticeship programmes.',
    image: '/images/exp-career.svg',
    alt: 'Technology innovation and engineering career workspace',
    filterCategory: 'internship',
  },
  {
    id: 'exp-biz',
    title: 'Business & Entrepreneurship',
    description: 'Find startup support, government grants and business assistance.',
    image: '/images/exp-entrepreneurship.svg',
    alt: 'Startup entrepreneurship and MSME studio workspace',
    filterCategory: 'entrepreneurship',
  },
  {
    id: 'exp-agri',
    title: 'Agriculture & Welfare',
    description: 'Explore agricultural support and relevant government welfare schemes.',
    image: '/images/exp-agriculture.jpg',
    alt: 'Indian farmer inspecting crops with modern drip irrigation lines',
    filterCategory: 'agricultural_scheme',
  },
];

const PLANNER_STEP_LABELS = [
  'Personal Info',
  'Education',
  'Family Income',
  'Location & Category',
  'Documents',
] as const;

export function ExperiencesAndFiveStepPlannerBand({
  profileMap,
  documents,
  onExploreCategory,
  onSaveAttribute,
  onApplyPlannerFilters,
  onAskAiAnything,
  onNavigateVault,
}: {
  profileMap: Record<string, ProfileAttribute | undefined>;
  documents?: DocumentIndexRecord[];
  onExploreCategory: (cat: OpportunityCategory) => void;
  onSaveAttribute?: (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => Promise<void>;
  onApplyPlannerFilters: (filters: {
    educationLevel: string;
    courseType: string;
    regionCode: string;
    maxIncomeInr: string;
  }) => void;
  onAskAiAnything: (prefillPrompt: string) => void;
  onNavigateVault?: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [age, setAge] = useState(
    profileMap.age?.value !== undefined ? String(profileMap.age.value) : '',
  );
  const [gender, setGender] = useState(String(profileMap.gender?.value ?? ''));
  const [educationLevel, setEducationLevel] = useState(
    String(profileMap.educationLevel?.value ?? 'undergraduate'),
  );
  const [courseType, setCourseType] = useState(
    String(profileMap.courseType?.value ?? 'engineering'),
  );
  const [institution, setInstitution] = useState(
    String(profileMap.institutionName?.value ?? ''),
  );
  const [annualIncome, setAnnualIncome] = useState(
    profileMap.annualHouseholdIncomeInr?.value !== undefined
      ? String(profileMap.annualHouseholdIncomeInr.value)
      : '',
  );
  const [marks, setMarks] = useState(
    profileMap.academicScorePercent?.value !== undefined
      ? String(profileMap.academicScorePercent.value)
      : '',
  );
  const [regionCode, setRegionCode] = useState(
    String(profileMap.regionCode?.value ?? 'IN-TN'),
  );
  const [socialCategory, setSocialCategory] = useState(
    String(profileMap.socialCategory?.value ?? ''),
  );
  const [consentSave, setConsentSave] = useState(true);
  const [saving, setSaving] = useState(false);

  const availableDocTypes = new Set((documents ?? []).map((d) => d.docType));

  const persistIfConsented = async () => {
    if (!consentSave || !onSaveAttribute) return;
    const entries: Array<[string, AttributeValue]> = [
      ['educationLevel', educationLevel],
      ['courseType', courseType],
      ['regionCode', regionCode],
    ];
    if (annualIncome.trim() && Number.isFinite(Number(annualIncome))) {
      entries.push(['annualHouseholdIncomeInr', Number(annualIncome)]);
    }
    if (age.trim() && Number.isFinite(Number(age))) {
      entries.push(['age', Number(age)]);
    }
    if (marks.trim() && Number.isFinite(Number(marks))) {
      entries.push(['academicScorePercent', Number(marks)]);
    }
    if (institution.trim()) entries.push(['institutionName', institution.trim()]);
    if (gender) entries.push(['gender', gender]);
    if (socialCategory) entries.push(['socialCategory', socialCategory]);

    setSaving(true);
    try {
      for (const [key, val] of entries) {
        const spec = PROFILE_ATTRIBUTE_CATALOG.find((c) => c.key === key);
        await onSaveAttribute(
          key,
          spec?.label ?? key,
          val,
          spec?.category ?? 'education',
          spec?.sensitivity ?? 'public_predicate',
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleFindScholarships = async () => {
    await persistIfConsented();
    onApplyPlannerFilters({
      educationLevel,
      courseType,
      regionCode,
      maxIncomeInr: annualIncome,
    });
  };

  return (
    <div className="space-y-0">
      {/* Contrast Navy Experiences Band */}
      <section
        aria-labelledby="experiences-heading"
        className="showcase-navy-band rounded-[24px] px-5 pt-9 pb-20 sm:px-8 sm:pt-11 sm:pb-24"
      >
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#5EEAD4]">
            Exclusive Opportunity Tracks
          </p>
          <h2
            id="experiences-heading"
            className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-3xl"
          >
            Discover Pathways Built for Your Goals
          </h2>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {EXPERIENCE_PILLARS.map((card) => (
            <article
              key={card.id}
              className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-white/20 bg-white/10 p-3.5 text-white shadow-lg backdrop-blur-md transition-all hover:border-white/35 hover:bg-white/15"
            >
              <div>
                <div className="relative h-28 overflow-hidden rounded-xl border border-white/15">
                  <img
                    src={card.image}
                    alt={card.alt}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-white">
                  {card.title}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-200">
                  {card.description}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onExploreCategory(card.filterCategory)}
                className="mt-3 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[#5EEAD4] hover:text-white"
              >
                Explore
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* Overlapping Floating 5-Step Glassmorphism Planner */}
      <section
        id="ai-opportunity-planner"
        aria-labelledby="planner-heading"
        className="glass-strip relative z-20 mx-2 -mt-12 rounded-2xl p-5 sm:mx-6 sm:-mt-14 sm:p-7"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
              5-Step Intelligent Opportunity Planner
            </p>
            <h2
              id="planner-heading"
              className="mt-0.5 text-xl font-bold tracking-tight text-[var(--color-fg)] sm:text-2xl"
            >
              Let&apos;s Discover What You&apos;re Eligible For
            </h2>
          </div>
          <span className="tabular-nums rounded-full bg-[var(--color-primary-subtle)] px-3 py-1 text-xs font-semibold text-[var(--color-primary)]">
            Step {step} of 5
          </span>
        </div>

        {/* Visual 5-Step Progress Indicator */}
        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-5 gap-1.5" role="tablist" aria-label="Planner steps">
            {PLANNER_STEP_LABELS.map((label, idx) => {
              const sNum = (idx + 1) as 1 | 2 | 3 | 4 | 5;
              const isCurrent = step === sNum;
              const isDone = step > sNum;
              return (
                <button
                  key={label}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  onClick={() => setStep(sNum)}
                  className={`cursor-pointer rounded-xl border px-2 py-2 text-center text-[11px] font-medium transition-colors ${
                    isCurrent
                      ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                      : isDone
                        ? 'border-[var(--color-success-border)] bg-[var(--color-success-bg)] text-[var(--color-success-fg)]'
                        : 'border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-fg-muted)]'
                  }`}
                >
                  <span className="block font-bold">{sNum}</span>
                  <span className="hidden truncate sm:block">{label}</span>
                </button>
              );
            })}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-subtle)]">
            <div
              className="h-full bg-[var(--color-primary)] transition-[width] duration-200"
              style={{ width: `${(step / 5) * 100}%` }}
            />
          </div>
        </div>

        {/* Step Content */}
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {step === 1 && (
            <>
              <div>
                <label htmlFor="planner-age" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Your Age (Years)
                </label>
                <input
                  id="planner-age"
                  type="number"
                  min={10}
                  max={90}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="e.g. 19"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                />
              </div>
              <div>
                <label htmlFor="planner-gender" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Gender Eligibility
                </label>
                <select
                  id="planner-gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                >
                  <option value="">Prefer not to specify yet</option>
                  <option value="female">Female (Girl Student)</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="flex items-end">
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5 text-xs text-[var(--color-fg-muted)]">
                  Required only to match age limits &amp; women-focused scholarships (Pragati, Pudhumai Penn).
                </p>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <label htmlFor="planner-edu" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Education Level
                </label>
                <select
                  id="planner-edu"
                  value={educationLevel}
                  onChange={(e) => setEducationLevel(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                >
                  <option value="high_school">High School (Class 9–12)</option>
                  <option value="diploma">Technical Diploma</option>
                  <option value="undergraduate">Undergraduate Degree</option>
                  <option value="postgraduate">Postgraduate</option>
                  <option value="vocational">Vocational / ITI</option>
                </select>
              </div>
              <div>
                <label htmlFor="planner-course" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Current Course / Stream
                </label>
                <select
                  id="planner-course"
                  value={courseType}
                  onChange={(e) => setCourseType(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                >
                  <option value="engineering">Engineering / B.Tech</option>
                  <option value="technical_degree">Technical Degree</option>
                  <option value="diploma">Diploma</option>
                  <option value="undergraduate">Arts / Science / Commerce UG</option>
                  <option value="medical">Medical</option>
                  <option value="iti">ITI / Trade</option>
                </select>
              </div>
              <div>
                <label htmlFor="planner-inst" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Institution Name
                </label>
                <input
                  id="planner-inst"
                  type="text"
                  value={institution}
                  onChange={(e) => setInstitution(e.target.value)}
                  placeholder="e.g. Anna University, Chennai"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                />
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div>
                <label htmlFor="planner-income" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Annual Family Income (₹ INR)
                </label>
                <input
                  id="planner-income"
                  type="number"
                  min={0}
                  value={annualIncome}
                  onChange={(e) => setAnnualIncome(e.target.value)}
                  placeholder="e.g. 350000"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                />
              </div>
              <div>
                <label htmlFor="planner-marks" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Latest Academic Marks (%)
                </label>
                <input
                  id="planner-marks"
                  type="number"
                  min={0}
                  max={100}
                  value={marks}
                  onChange={(e) => setMarks(e.target.value)}
                  placeholder="e.g. 84"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                />
              </div>
              <div className="flex items-end">
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5 text-xs text-[var(--color-fg-muted)]">
                  Used locally to verify NSP (₹4.5L / ₹3.5L) &amp; AICTE (₹8L) income ceilings.
                </p>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <div>
                <label htmlFor="planner-state" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Domicile State
                </label>
                <select
                  id="planner-state"
                  value={regionCode}
                  onChange={(e) => setRegionCode(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                >
                  <option value="IN-TN">Tamil Nadu (IN-TN)</option>
                  <option value="IN">All India (Central Schemes)</option>
                  <option value="IN-AS">Assam / North East (IN-AS)</option>
                  <option value="IN-KA">Karnataka (IN-KA)</option>
                  <option value="IN-MH">Maharashtra (IN-MH)</option>
                  <option value="IN-KL">Kerala (IN-KL)</option>
                </select>
              </div>
              <div>
                <label htmlFor="planner-category" className="mb-1 block text-xs font-medium text-[var(--color-fg)]">
                  Beneficiary Category (Optional)
                </label>
                <select
                  id="planner-category"
                  value={socialCategory}
                  onChange={(e) => setSocialCategory(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)]"
                >
                  <option value="">Select category (optional)</option>
                  <option value="General">General</option>
                  <option value="OBC">OBC</option>
                  <option value="SC">SC</option>
                  <option value="ST">ST</option>
                  <option value="EWS">EWS</option>
                  <option value="Minority">Minority</option>
                </select>
              </div>
              <div className="flex items-end">
                <p className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2.5 text-xs text-[var(--color-fg-muted)]">
                  Unlocks Tamil Nadu Pudhumai Penn &amp; UGC North-Eastern Region schemes.
                </p>
              </div>
            </>
          )}

          {step === 5 && (
            <div className="sm:col-span-3 space-y-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[var(--color-fg)]">
                  Vault Document Readiness Snapshot ({availableDocTypes.size} doc type(s) stored locally)
                </p>
                {onNavigateVault && (
                  <Button size="sm" variant="secondary" onClick={onNavigateVault}>
                    Upload in Vault
                  </Button>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-4">
                {(
                  [
                    ['identity_proof', 'Aadhaar / OTR ID'],
                    ['income_certificate', 'Income Certificate'],
                    ['academic_transcript', 'Class 10/12 Marksheet'],
                    ['bank_passbook', 'Aadhaar Bank Passbook'],
                  ] as const
                ).map(([docKey, label]) => {
                  const has = availableDocTypes.has(docKey);
                  return (
                    <div
                      key={docKey}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-2 ${
                        has
                          ? 'border-[var(--color-success-border)] bg-[var(--color-success-bg)] text-[var(--color-success-fg)]'
                          : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-fg-muted)]'
                      }`}
                    >
                      <span>{label}</span>
                      <span className="font-semibold">{has ? 'Ready' : 'Missing'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--color-fg-muted)]">
            <input
              type="checkbox"
              checked={consentSave}
              onChange={(e) => setConsentSave(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-primary)]"
            />
            Consent to save profile attributes locally in my encrypted ANANTA Profile Vault
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {step > 1 && (
              <Button variant="ghost" size="sm" onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4 | 5) : 1))}>
                Previous
              </Button>
            )}
            {step < 5 && (
              <Button variant="secondary" size="sm" onClick={() => setStep((s) => (s < 5 ? ((s + 1) as 1 | 2 | 3 | 4 | 5) : 5))}>
                Next Step
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                onAskAiAnything(
                  `I am studying ${educationLevel} (${courseType}) in ${regionCode}${annualIncome ? ` with family income ₹${annualIncome}` : ''}${marks ? ` and ${marks}% marks` : ''} — which verified scholarships match me?`,
                )
              }
            >
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              Ask AI Anything
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              onClick={() => void handleFindScholarships()}
              className="rounded-full px-4"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Find My Scholarships
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 8. Prominent Glass AI Agent Experience                                      */
/* -------------------------------------------------------------------------- */

const AGENT_QUICK_ACTIONS: Array<{ label: string; prompt: string }> = [
  { label: 'Find scholarships for me', prompt: 'Find verified scholarships that match my student profile' },
  { label: 'Check my eligibility', prompt: 'Check my 4-state eligibility across all verified scholarships and explain why' },
  { label: 'Find government schemes', prompt: 'Show Central and State Government scholarships and welfare schemes' },
  { label: 'Find opportunities near me', prompt: 'Find scholarships available in my state domicile region' },
  { label: 'Help me prepare an application', prompt: 'Guide me step-by-step through NSP OTR / APAAR scholarship application preparation' },
  { label: 'Find missing documents', prompt: 'Which mandatory documents am I missing in my Vault for eligible scholarships?' },
  { label: 'Explain why I am not eligible', prompt: 'Explain which schemes I am not eligible for and exact criteria reasons' },
  { label: 'Track my saved opportunities', prompt: 'Summarize next steps to track application verification and receipts' },
];

export function AiAgentExperienceSection({
  onTriggerPrompt,
}: {
  onTriggerPrompt: (prompt: string) => void;
}) {
  const [customInput, setCustomInput] = useState('');

  return (
    <section
      aria-labelledby="ai-experience-heading"
      className="glass-strip rounded-2xl p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <StatusBadge tone="accent">ANANTA CORE Multi-Agent</StatusBadge>
          <h2
            id="ai-experience-heading"
            className="text-xl font-bold tracking-tight text-[var(--color-fg)] sm:text-2xl"
          >
            Your Personal Opportunity Intelligence Agent
          </h2>
          <p className="max-w-[66ch] text-sm text-[var(--color-fg-muted)]">
            Tell ANANTA AI what you want to achieve. Your AI agent will help discover opportunities, understand eligibility and prepare your next steps.
          </p>
        </div>
        <Button
          variant="primary"
          size="md"
          onClick={() => onTriggerPrompt('Find verified scholarships for me and guide my profile')}
          className="rounded-full"
        >
          <Bot className="h-4 w-4" aria-hidden="true" />
          Open Full AI Workspace
        </Button>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {AGENT_QUICK_ACTIONS.map((action) => (
          <button
            key={action.label}
            type="button"
            onClick={() => onTriggerPrompt(action.prompt)}
            className="glass-panel-subtle cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium text-[var(--color-fg)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
          >
            {action.label}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (customInput.trim()) onTriggerPrompt(customInput.trim());
        }}
        className="mt-4 flex flex-wrap gap-2"
      >
        <input
          type="text"
          value={customInput}
          onChange={(e) => setCustomInput(e.target.value)}
          placeholder="Ask e.g. 'B.Tech girl student in Tamil Nadu with 3.5L family income — what can I apply for?'"
          aria-label="Ask Your Personal Opportunity Intelligence Agent"
          className="min-h-[44px] min-w-52 flex-1 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3.5 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
        />
        <Button type="submit" variant="primary" size="md" disabled={!customInput.trim()} className="rounded-xl">
          Ask Agent
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </form>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 9. Personalized Recommendations ("Opportunities Selected for Your Future")   */
/* -------------------------------------------------------------------------- */

export function PersonalizedRecommendationsSection({
  recommendations,
  onOpenDetail,
  onPrepareApplication,
}: {
  recommendations: RecommendedScholarshipItem[];
  onOpenDetail: (id: string) => void;
  onPrepareApplication?: (opp: Opportunity) => void;
}) {
  if (recommendations.length === 0) return null;

  return (
    <section aria-labelledby="selected-future-heading" className="space-y-4">
      <div className="text-center sm:text-left">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
          Deterministic Personalized Ranking
        </p>
        <h2
          id="selected-future-heading"
          className="mt-1 text-2xl font-bold tracking-tight text-[var(--color-fg)]"
        >
          Opportunities Selected for Your Future
        </h2>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        {recommendations.slice(0, 3).map((rec) => {
          const { opportunity, eligibility } = rec.assessment;
          const metLabels = eligibility.criteria
            .filter((c) => c.outcome === 'met')
            .map((c) => c.label);
          const missingLabels = eligibility.missingFields;
          const requiredDocNames = opportunity.requiredDocuments.map((d) => d.label);

          return (
            <article
              key={opportunity.id}
              className="glass-strip flex flex-col justify-between rounded-2xl p-5"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge
                    tone={
                      rec.eligibilityClassification === 'Eligible'
                        ? 'success'
                        : 'warning'
                    }
                  >
                    {rec.eligibilityClassification}
                  </StatusBadge>
                  <StatusBadge tone="neutral">{opportunity.provider}</StatusBadge>
                </div>

                <h3 className="text-base font-bold text-[var(--color-fg)]">
                  {opportunity.title}
                </h3>

                <dl className="space-y-1.5 text-xs">
                  <div>
                    <dt className="font-semibold text-[var(--color-fg)]">Why it matches:</dt>
                    <dd className="text-[var(--color-fg-muted)]">{rec.fitReasons.join(' • ')}</dd>
                  </div>
                  {metLabels.length > 0 && (
                    <div>
                      <dt className="font-semibold text-[var(--color-success-fg)]">Satisfied criteria:</dt>
                      <dd className="text-[var(--color-fg-muted)]">{metLabels.join(', ')}</dd>
                    </div>
                  )}
                  {missingLabels.length > 0 && (
                    <div>
                      <dt className="font-semibold text-[var(--color-warning-fg)]">Missing details:</dt>
                      <dd className="text-[var(--color-fg-muted)]">{missingLabels.join(', ')}</dd>
                    </div>
                  )}
                  {requiredDocNames.length > 0 && (
                    <div>
                      <dt className="font-semibold text-[var(--color-fg)]">Documents needed:</dt>
                      <dd className="text-[var(--color-fg-muted)]">
                        {requiredDocNames.slice(0, 3).join(', ')}
                        {requiredDocNames.length > 3 ? ` (+${requiredDocNames.length - 3} more)` : ''}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
                <Button size="sm" variant="secondary" onClick={() => onOpenDetail(opportunity.id)}>
                  View Details
                </Button>
                {onPrepareApplication && (
                  <Button size="sm" variant="primary" onClick={() => onPrepareApplication(opportunity)}>
                    Prepare
                  </Button>
                )}
                {isSafeHttpUrl(opportunity.applicationUrl ?? opportunity.sourceUrl) && (
                  <a
                    href={opportunity.applicationUrl ?? opportunity.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[34px] items-center rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--color-primary)] hover:underline"
                  >
                    Apply Now
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 10. Application Preparation 6-Step Journey                                  */
/* -------------------------------------------------------------------------- */

const APPLICATION_JOURNEY_STEPS = [
  { step: '1', title: 'Select an opportunity', detail: 'Pick a verified Central, State, AICTE, UGC, or Private scholarship.' },
  { step: '2', title: 'Check eligibility', detail: 'Review transparent pass/fail & missing-detail reasoning.' },
  { step: '3', title: 'Understand required documents', detail: 'Inspect your OPFS Vault against mandatory certificates.' },
  { step: '4', title: 'Prepare application information', detail: 'Consent-gated profile autofill draft with zero secret capture.' },
  { step: '5', title: 'Visit official portal', detail: 'Open the authentic government portal (OTR / Aadhaar / APAAR) directly.' },
  { step: '6', title: 'Track application progress', detail: 'Record your Application ID and monitor nodal verification stages.' },
];

export function ApplicationPrepJourneySection({
  onPrepareApplication,
}: {
  onPrepareApplication: () => void;
}) {
  return (
    <section
      aria-labelledby="app-prep-heading"
      className="glass-strip rounded-2xl p-6 sm:p-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-accent)]">
            Guided Preparation Workflow
          </p>
          <h2 id="app-prep-heading" className="mt-1 text-xl font-bold text-[var(--color-fg)]">
            From Eligibility Check to Submitted Application
          </h2>
        </div>
        <Button variant="primary" size="md" onClick={onPrepareApplication} className="rounded-full">
          <Layers className="h-4 w-4" aria-hidden="true" />
          Prepare My Application
        </Button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {APPLICATION_JOURNEY_STEPS.map((item) => (
          <div
            key={item.step}
            className="glass-panel-subtle rounded-xl p-4 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--color-primary)] text-[11px] font-bold text-[var(--color-on-primary)]">
                {item.step}
              </span>
              <h3 className="font-semibold text-[var(--color-fg)]">{item.title}</h3>
            </div>
            <p className="mt-1.5 text-[var(--color-fg-muted)]">{item.detail}</p>
          </div>
        ))}
      </div>

      <p className="mt-3 text-[11px] text-[var(--color-fg-muted)]">
        Consent &amp; Integrity Guarantee: ANANTA AI prepares application drafts and readiness checks, and never submits third-party portal forms without authorized API integration and your explicit final confirmation.
      </p>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 11. Trust & How Verification Works (Zero Fake Testimonials)                 */
/* -------------------------------------------------------------------------- */

const TRUST_CARDS = [
  {
    title: 'How Eligibility Matching Works',
    detail: 'Evaluated deterministically rule-by-rule against age, marks, family income, state domicile, course stream, and beneficiary rules — never opaque guesswork.',
  },
  {
    title: 'How Official Source Verification Works',
    detail: 'Catalog entries undergo domain allowlisting and immutable verification audit logs linked to official government circulars and portal URLs.',
  },
  {
    title: 'How Document Preparation Works',
    detail: 'Files remain local in your browser OPFS Vault with optional AES-GCM-256 encryption. Mandatory certificates and expiry dates are flagged before you apply.',
  },
  {
    title: 'How Application Guidance Works',
    detail: 'Follows official NSP OTR / Aadhaar / APAAR steps and state guidelines without ever collecting OTPs, passwords, or PINs.',
  },
];

export function VerificationTransparencySection() {
  return (
    <section aria-labelledby="trust-architecture-heading" className="space-y-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
          Zero-Fabrication Architecture
        </p>
        <h2
          id="trust-architecture-heading"
          className="mt-1 text-2xl font-bold tracking-tight text-[var(--color-fg)]"
        >
          Built on Verifiable Rules &amp; Local Privacy
        </h2>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {TRUST_CARDS.map((card) => (
          <div key={card.title} className="glass-strip rounded-2xl p-5">
            <ShieldCheck className="h-5 w-5 text-[var(--color-accent)]" aria-hidden="true" />
            <h3 className="mt-2.5 text-sm font-bold text-[var(--color-fg)]">{card.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--color-fg-muted)]">
              {card.detail}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 13. Student FAQ Glass Accordion                                             */
/* -------------------------------------------------------------------------- */

const STUDENT_FAQS: Array<{ q: string; a: string }> = [
  {
    q: 'How does ANANTA AI find scholarships?',
    a: 'ANANTA AI searches curated official portals (National Scholarship Portal, AICTE, UGC, State Government portals, and verified Foundations) alongside connected data.gov.in statistical datasets without scraping restricted sites.',
  },
  {
    q: 'How does eligibility matching work?',
    a: 'Our deterministic Eligibility Intelligence Agent checks every scheme predicate rule-by-rule (age, education level, course, domicile state, income ceiling, gender, category, disability, and marks) and classifies each result as Eligible, Possibly eligible, More information required, or Not eligible with exact reasons.',
  },
  {
    q: 'Are the opportunities verified?',
    a: 'All catalogued backend scholarships carry explicit verification status and official portal links. Any offline fallback fixture is clearly labeled and hidden whenever live verified catalog records are active.',
  },
  {
    q: 'Can I apply through ANANTA AI?',
    a: 'ANANTA AI prepares structured draft fields, checks missing documents, and walks you through NSP OTR / state portal steps, then opens the official government application portal where you review and submit directly with your confirmation.',
  },
  {
    q: 'What documents do I need?',
    a: 'Each opportunity lists mandatory documents (such as Aadhaar/OTR ID, Income Certificate, Marksheets, Institute Bonafide, UDID Certificate, or Aadhaar-seeded Bank Passbook). Your Document Vault highlights missing or expiring items.',
  },
  {
    q: 'How can I track my application?',
    a: 'Open the Continuity Hub to track all 7 stages (Saved, Preparing, Ready to apply, Submitted, Under verification, Approved, Rejected) and record your official portal Application Receipt ID.',
  },
  {
    q: 'How do I update my student profile?',
    a: 'Update your details anytime in Roles & Profile, via the 5-Step Personalized Scholarship Planner, or inline through Guided Profile prompts in ANANTA AI Chat.',
  },
  {
    q: 'Is the platform free to use?',
    a: 'Yes. ANANTA AI runs with local-first Vault storage and provides free scholarship discovery, eligibility checks, document gap readiness, and official portal guidance.',
  },
];

export function StudentFaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section aria-labelledby="faq-heading" className="space-y-4">
      <div className="flex items-center gap-2">
        <HelpCircle className="h-5 w-5 text-[var(--color-primary)]" aria-hidden="true" />
        <h2 id="faq-heading" className="text-xl font-bold tracking-tight text-[var(--color-fg)]">
          Frequently Asked Questions &amp; Student Guidance
        </h2>
      </div>

      <div className="space-y-2.5">
        {STUDENT_FAQS.map((item, idx) => {
          const isOpen = openIndex === idx;
          return (
            <div key={item.q} className="glass-strip rounded-2xl">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenIndex(isOpen ? null : idx)}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-[var(--color-fg)]"
              >
                <span>{item.q}</span>
                {isOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-fg-muted)]" aria-hidden="true" />
                )}
              </button>
              {isOpen && (
                <div className="border-t border-[var(--color-border)] px-4 py-3 text-xs leading-relaxed text-[var(--color-fg-muted)] sm:text-sm">
                  {item.a}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 14. Full-Bleed Final Call To Action                                         */
/* -------------------------------------------------------------------------- */

export function FinalCtaSection({
  onStartDiscovering,
  onTalkToAssistant,
}: {
  onStartDiscovering: () => void;
  onTalkToAssistant: () => void;
}) {
  return (
    <section
      aria-labelledby="final-cta-heading"
      className="relative overflow-hidden rounded-[24px] border border-white/25 bg-[#081936] shadow-[var(--shadow-drawer)]"
    >
      <img
        src="/images/cta-future.svg"
        alt="Modern university avenue and future opportunity horizon"
        className="absolute inset-0 h-full w-full object-cover object-center"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#06142E]/90 via-[#0A2045]/70 to-transparent"
      />

      <div className="relative z-10 px-6 py-10 text-white sm:px-10 sm:py-12">
        <div className="max-w-2xl space-y-3">
          <span className="inline-flex rounded-full border border-white/25 bg-white/12 px-3 py-1 text-[11px] font-semibold text-[#5EEAD4] backdrop-blur-md">
            Ready When You Are
          </span>
          <h2 id="final-cta-heading" className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Your Next Opportunity Starts Here.
          </h2>
          <p className="max-w-[54ch] text-sm text-slate-100 sm:text-base">
            Let intelligent guidance help you discover verified scholarships and government benefits you deserve.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              variant="primary"
              size="md"
              onClick={onStartDiscovering}
              className="rounded-full bg-[#2563EB] px-5 text-white shadow-md hover:bg-[#1D4ED8]"
            >
              Start Discovering
            </Button>
            <button
              type="button"
              onClick={onTalkToAssistant}
              className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full border border-white/30 bg-white/12 px-5 py-2 text-sm font-medium text-white backdrop-blur-md transition-colors hover:bg-white/22"
            >
              <Bot className="h-4 w-4 text-[#5EEAD4]" aria-hidden="true" />
              Talk to AI Assistant
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
