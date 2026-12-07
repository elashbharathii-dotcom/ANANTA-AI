import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileCheck2,
  HeartHandshake,
  Info,
  ShieldCheck,
  Sparkles,
  Target,
  UserCheck,
} from 'lucide-react';
import {
  evaluateStudentEligibility,
  fetchEligibilityMatchHistory,
  fetchSavedEligibilityAssessments,
  fetchStudentOnboardingProfile,
  fetchStudentRecommendations,
  saveStudentOnboardingStep,
  type DocumentReadinessStatus,
  type EligibilityMatchHistoryDTO,
  type SavedEligibilityAssessmentDTO,
  type StudentRecommendationDTO,
} from '../agents/remoteCatalogClient';
import type {
  AttributeValue,
  AuthUser,
  ProfileAttribute,
} from '../domain/schemas';
import type { OpportunityAssessment } from '../engine/continuity';
import {
  buildOnboardingDraft,
  computeOnboardingCompletionPercent,
  COURSE_STREAM_OPTIONS,
  deriveAgeFromDob,
  DOCUMENT_READINESS_ITEMS,
  EDUCATION_LEVEL_OPTIONS,
  FAMILY_CIRCUMSTANCE_OPTIONS,
  INCOME_BRACKET_OPTIONS,
  INDIAN_STATE_OPTIONS,
  STUDENT_GOAL_OPTIONS,
  validateOnboardingStep,
  type OnboardingDraft,
} from '../engine/onboarding';
import { StatusBadge } from './primitives/StatusBadge';

interface StudentOnboardingWizardProps {
  syncSubjectId?: string;
  authToken?: string | null;
  currentUser?: AuthUser | null;
  attributes: ProfileAttribute[];
  assessments?: OpportunityAssessment[];
  onSaveAttribute: (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => Promise<void>;
  onOpenDetail?: (opportunityId: string) => void;
  onOnboardingCompleted?: (completionPercent: number) => void;
}

const STEP_META = [
  { id: 1, title: 'Basic Details', shortTitle: 'Basic', icon: UserCheck },
  { id: 2, title: 'Education', shortTitle: 'Education', icon: BookOpen },
  { id: 3, title: 'Family & Eligibility', shortTitle: 'Family', icon: HeartHandshake },
  { id: 4, title: 'Student Goals', shortTitle: 'Goals', icon: Target },
  { id: 5, title: 'Document Readiness', shortTitle: 'Documents', icon: FileCheck2 },
  { id: 6, title: 'Consent', shortTitle: 'Consent', icon: ShieldCheck },
] as const;

export function StudentOnboardingWizard({
  syncSubjectId,
  authToken,
  currentUser,
  attributes,
  assessments = [],
  onSaveAttribute,
  onOpenDetail,
  onOnboardingCompleted,
}: StudentOnboardingWizardProps) {
  const [step, setStep] = useState(1);
  const [onboardingCompleted, setOnboardingCompleted] = useState(false);
  const [editingWizard, setEditingWizard] = useState(true);
  const [draft, setDraft] = useState<OnboardingDraft>(() =>
    buildOnboardingDraft(null, attributes, currentUser?.email, currentUser?.displayName),
  );
  const [hydratedRemote, setHydratedRemote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [recommendations, setRecommendations] = useState<StudentRecommendationDTO[]>([]);
  const [loadingRecommendations, setLoadingRecommendations] = useState(false);
  const [savedAssessments, setSavedAssessments] = useState<SavedEligibilityAssessmentDTO[]>([]);
  const [assessmentCounts, setAssessmentCounts] = useState({
    eligible: 0,
    possibly_eligible: 0,
    more_information_required: 0,
    not_eligible: 0,
  });
  const [matchHistory, setMatchHistory] = useState<EligibilityMatchHistoryDTO[]>([]);
  const [reassessing, setReassessing] = useState(false);

  // Sync defaults from signed-in user or local attributes before/without clobbering remote hydration
  useEffect(() => {
    if (hydratedRemote) return;
    setDraft(
      buildOnboardingDraft(null, attributes, currentUser?.email, currentUser?.displayName),
    );
  }, [attributes, currentUser?.email, currentUser?.displayName, hydratedRemote]);

  useEffect(() => {
    if (!syncSubjectId) return;
    let active = true;
    void fetchStudentOnboardingProfile({ syncSubjectId, token: authToken })
      .then((remote) => {
        if (!active || !remote) return;
        setHydratedRemote(true);
        setDraft(
          buildOnboardingDraft(remote, attributes, currentUser?.email, currentUser?.displayName),
        );
        const resumedStep = Math.min(6, Math.max(1, remote.onboardingStep || 1));
        setStep(resumedStep);
        setOnboardingCompleted(Boolean(remote.onboardingCompleted));
        if (remote.onboardingCompleted) {
          setEditingWizard(false);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [syncSubjectId, authToken]);

  const loadRecommendations = async () => {
    if (!syncSubjectId) return;
    setLoadingRecommendations(true);
    try {
      const [res, savedRes, histRes] = await Promise.all([
        fetchStudentRecommendations({ syncSubjectId, token: authToken }),
        fetchSavedEligibilityAssessments({ syncSubjectId, token: authToken, limit: 18 }),
        fetchEligibilityMatchHistory({ syncSubjectId, token: authToken }),
      ]);
      if (savedRes.available) {
        setSavedAssessments(savedRes.items);
        setAssessmentCounts(savedRes.counts);
      }
      if (histRes.available) {
        setMatchHistory(histRes.history);
      }
      if (res.available && res.recommendations.length > 0) {
        setRecommendations(res.recommendations);
        return;
      }
      // Honest deterministic fallback using loaded local assessments when offline
      const localMatches: StudentRecommendationDTO[] = assessments
        .filter(
          (a) =>
            !a.opportunity.isSampleFixture &&
            (a.eligibility.status === 'eligible' || a.eligibility.status === 'possibly_eligible'),
        )
        .slice(0, 12)
        .map((a) => ({
          opportunityId: a.opportunity.id,
          title: a.opportunity.title,
          provider: a.opportunity.provider,
          category: a.opportunity.category,
          sector: a.opportunity.sector,
          benefitSummary: a.opportunity.benefitSummary,
          officialApplicationUrl: a.opportunity.applicationUrl ?? '',
          eligibilityStatus: a.eligibility.status,
          eligibilityLabel:
            a.eligibility.status === 'eligible' ? 'Eligible' : 'Possibly Eligible',
          eligibilityReasons: a.eligibility.criteria
            .filter((c) => c.outcome === 'met')
            .map((c) => c.label),
          missingProfileFields: a.eligibility.missingFields,
          missingDocumentTypes: a.documents.items
            .filter((d) => d.status !== 'valid')
            .map((d) => d.spec.docType),
          score: a.eligibility.status === 'eligible' ? 0.92 : 0.72,
        }));
      setRecommendations(localMatches);
    } finally {
      setLoadingRecommendations(false);
    }
  };

  const handleManualReassess = async () => {
    if (!syncSubjectId) return;
    setReassessing(true);
    try {
      const evalRes = await evaluateStudentEligibility({ syncSubjectId, token: authToken });
      if (evalRes.ok) {
        setStatusMessage(
          `Reassessed ${evalRes.assessedCount ?? 0} schemes (${evalRes.counts?.eligible ?? 0} Eligible, ${evalRes.counts?.possibly_eligible ?? 0} Potentially Eligible).`,
        );
      }
      await loadRecommendations();
    } finally {
      setReassessing(false);
    }
  };

  useEffect(() => {
    if (!onboardingCompleted && editingWizard) return;
    void loadRecommendations();
  }, [onboardingCompleted, editingWizard, syncSubjectId, authToken]);

  const effectiveAge = useMemo(
    () => draft.age ?? (draft.dateOfBirth ? deriveAgeFromDob(draft.dateOfBirth) : null),
    [draft.age, draft.dateOfBirth],
  );
  const isMinor = effectiveAge !== null && effectiveAge < 18;
  const completionPercent = useMemo(() => computeOnboardingCompletionPercent(draft), [draft]);

  const syncLocalAttributes = async (d: OnboardingDraft) => {
    if (d.fullName.trim()) {
      await onSaveAttribute('fullName', 'Full Name', d.fullName.trim(), 'demographics', 'pii_restricted');
    }
    if (d.dateOfBirth.trim()) {
      await onSaveAttribute('dateOfBirth', 'Date of Birth', d.dateOfBirth.trim(), 'demographics', 'pii_restricted');
    }
    const calcAge = d.age ?? deriveAgeFromDob(d.dateOfBirth);
    if (calcAge !== null) {
      await onSaveAttribute('age', 'Age', calcAge, 'demographics', 'public_predicate');
    }
    if (d.stateCode.trim()) {
      await onSaveAttribute('regionCode', 'Domicile State/Region', d.stateCode.trim(), 'demographics', 'public_predicate');
    }
    if (d.district.trim()) {
      await onSaveAttribute('district', 'District', d.district.trim(), 'demographics', 'public_predicate');
    }
    if (d.educationLevel.trim()) {
      await onSaveAttribute('educationLevel', 'Education Level', d.educationLevel.trim(), 'education', 'public_predicate');
    }
    if (d.courseType.trim()) {
      await onSaveAttribute('courseType', 'Course Stream', d.courseType.trim(), 'education', 'public_predicate');
    }
    if (d.courseName.trim()) {
      await onSaveAttribute('courseName', 'Course Name', d.courseName.trim(), 'education', 'public_predicate');
    }
    if (d.institutionName.trim()) {
      await onSaveAttribute('institutionName', 'Institution Name', d.institutionName.trim(), 'education', 'public_predicate');
    }
    if (d.academicScorePercent !== null) {
      await onSaveAttribute('academicScorePercent', 'Academic Score %', d.academicScorePercent, 'education', 'public_predicate');
    }
    if (d.gender.trim()) {
      await onSaveAttribute('gender', 'Gender', d.gender.trim(), 'demographics', 'public_predicate');
    }
    if (d.consentGranted && d.dataProcessingConsent) {
      if (d.annualHouseholdIncomeInr !== null) {
        await onSaveAttribute(
          'annualHouseholdIncomeInr',
          'Annual Household Income (INR)',
          d.annualHouseholdIncomeInr,
          'financial',
          'pii_restricted',
        );
      }
      if (d.familyIncomeRange.trim()) {
        await onSaveAttribute('familyIncomeRange', 'Family Income Bracket', d.familyIncomeRange.trim(), 'financial', 'pii_restricted');
      }
      if (d.socialCategory.trim()) {
        await onSaveAttribute('socialCategory', 'Social Category', d.socialCategory.trim(), 'demographics', 'pii_restricted');
      }
      if (d.disabilityStatus !== null) {
        await onSaveAttribute(
          'hasDisabilityCertificate',
          'Disability Certificate (40%+)',
          d.disabilityStatus,
          'accessibility',
          'pii_restricted',
        );
      }
    }
  };

  const persistStep = async (targetStep: number, markComplete: boolean) => {
    setValidationError(null);
    setStatusMessage(null);
    const errMsg = validateOnboardingStep(step, draft);
    if (errMsg) {
      setValidationError(errMsg);
      return;
    }

    setSaving(true);
    try {
      await syncLocalAttributes(draft);
      const calcAge = draft.age ?? deriveAgeFromDob(draft.dateOfBirth);
      const includeSensitive = Boolean(draft.consentGranted && draft.dataProcessingConsent);

      let localOnlyFallbackNotice: string | null = null;
      if (syncSubjectId) {
        const res = await saveStudentOnboardingStep({
          syncSubjectId,
          token: authToken,
          step: markComplete ? 6 : targetStep,
          markComplete,
          consentGranted: draft.consentGranted,
          dataProcessingConsent: draft.dataProcessingConsent,
          aiAssistanceConsent: draft.aiAssistanceConsent,
          documentProcessingConsent: draft.documentProcessingConsent,
          guardianConsentGranted: draft.guardianConsentGranted,
          guardianRelation: draft.guardianRelation || null,
          fullName: draft.fullName.trim() || null,
          email: draft.email.trim() || null,
          contactPhone: draft.contactPhone.trim() || null,
          preferredLanguage: draft.preferredLanguage,
          dateOfBirth: draft.dateOfBirth.trim() || null,
          age: calcAge,
          stateCode: draft.stateCode.trim() || null,
          domicileState: draft.stateCode.trim() || null,
          district: draft.district.trim() || null,
          educationLevel: draft.educationLevel.trim() || null,
          courseType: draft.courseType.trim() || null,
          courseName: draft.courseName.trim() || null,
          academicYear: draft.academicYear.trim() || null,
          boardOrUniversity: draft.boardOrUniversity.trim() || null,
          institutionName: draft.institutionName.trim() || null,
          academicScorePercent: draft.academicScorePercent,
          scholarshipInterests: draft.scholarshipInterests,
          documentReadiness: draft.documentReadiness,
          gender: draft.gender.trim() || null,
          annualHouseholdIncomeInr: includeSensitive ? draft.annualHouseholdIncomeInr : undefined,
          familyIncomeRange: includeSensitive ? draft.familyIncomeRange.trim() || null : undefined,
          familyCircumstances: includeSensitive ? draft.familyCircumstances : undefined,
          eligibilityCategories: includeSensitive ? draft.familyCircumstances : undefined,
          socialCategory: includeSensitive ? draft.socialCategory.trim() || null : undefined,
          disabilityStatus: includeSensitive ? draft.disabilityStatus : undefined,
          disabilityPercent: includeSensitive ? draft.disabilityPercent : undefined,
        });

        if (!res.ok) {
          if (res.requiresAuth && !authToken) {
            localOnlyFallbackNotice =
              'Saved locally in encrypted Vault. Sign in with your ANANTA AI / Google account to sync across devices.';
          } else {
            setValidationError(res.error ?? 'Could not save onboarding step.');
            return;
          }
        }
      }

      if (markComplete) {
        setOnboardingCompleted(true);
        setEditingWizard(false);
        setStatusMessage(
          localOnlyFallbackNotice ??
            'Student profile completed and saved! Personalized scholarship recommendations are ready below.',
        );
        onOnboardingCompleted?.(completionPercent);
        if (!localOnlyFallbackNotice) {
          await loadRecommendations();
        }
      } else {
        setStatusMessage(
          localOnlyFallbackNotice ??
            `Step ${step} saved cleanly. You can safely continue or resume anytime.`,
        );
        setStep(targetStep);
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleMultiItem = (
    list: string[],
    item: string,
    key: 'familyCircumstances' | 'scholarshipInterests',
  ) => {
    setDraft((prev) => ({
      ...prev,
      [key]: list.includes(item) ? list.filter((x) => x !== item) : [...list, item],
    }));
  };

  const stateDisplay =
    INDIAN_STATE_OPTIONS.find((s) => s.code === draft.stateCode)?.label ??
    (draft.stateCode || 'Not selected');

  return (
    <div className="space-y-5">
      {/* Header Progress Card (Matches White Glassmorphic Dashboard Aesthetic) */}
      <section
        aria-labelledby="onboarding-wizard-heading"
        className="glass-panel rounded-[22px] border border-white/85 bg-white/85 p-5 shadow-[0_14px_40px_rgba(20,56,128,0.08)] sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-[#1B64FF]">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                {onboardingCompleted ? 'Verified Student Profile' : '6-Step Guided Setup'}
              </span>
              {currentUser && (
                <StatusBadge tone="success">Signed in as {currentUser.displayName}</StatusBadge>
              )}
            </div>
            <h2
              id="onboarding-wizard-heading"
              className="mt-2 text-xl font-bold tracking-tight text-[#101D3A]"
            >
              {editingWizard
                ? 'Student Registration & Scholarship Onboarding'
                : 'Student Profile Dashboard'}
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#5C6E8E]">
              Every completed step is saved automatically. We ask only for information needed to verify real government and private scholarship eligibility — sensitive details always stay consent-gated.
            </p>
          </div>

          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-[#E6F9F2] px-3 py-1 text-xs font-bold text-[#047857]">
                Profile Complete {completionPercent}%
              </span>
              {onboardingCompleted && (
                <button
                  type="button"
                  onClick={() => setEditingWizard((prev) => !prev)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1455E8] shadow-xs transition hover:border-blue-300 hover:bg-blue-50/50"
                >
                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                  {editingWizard ? 'View Dashboard' : 'Edit Profile'}
                </button>
              )}
            </div>
            <div
              role="progressbar"
              aria-valuenow={completionPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Student onboarding completion percentage"
              className="h-2 w-48 overflow-hidden rounded-full bg-[#E1ECFC]"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#1B64FF] to-[#10B981] transition-all duration-300"
                style={{ width: `${Math.max(6, completionPercent)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Completed Student Profile Dashboard Summary */}
        {!editingWizard && onboardingCompleted ? (
          <div className="mt-6 space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-4 shadow-xs">
                <p className="text-[11px] font-bold tracking-wider text-slate-600 uppercase">
                  Basic &amp; Domicile
                </p>
                <p className="mt-1.5 text-base font-bold text-[#101D3A]">
                  {draft.fullName || 'Student Scholar'}
                </p>
                <p className="mt-1 text-xs text-[#5C6E8E]">
                  {draft.district ? `${draft.district}, ${stateDisplay}` : stateDisplay}
                </p>
                <p className="mt-1 text-xs text-[#5C6E8E]">
                  Age: {effectiveAge ?? '—'} • Language: {draft.preferredLanguage.toUpperCase()}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-4 shadow-xs">
                <p className="text-[11px] font-bold tracking-wider text-slate-600 uppercase">
                  Academic Track
                </p>
                <p className="mt-1.5 text-base font-bold text-[#101D3A]">
                  {EDUCATION_LEVEL_OPTIONS.find((e) => e.value === draft.educationLevel)?.label ??
                    (draft.educationLevel || 'Education track')}
                </p>
                <p className="mt-1 text-xs text-[#5C6E8E]">
                  {draft.courseName || draft.courseType || 'General'} {draft.academicYear ? `(${draft.academicYear})` : ''}
                </p>
                <p className="mt-1 text-xs text-[#5C6E8E]">
                  {draft.institutionName || 'Institution pending'}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/75 p-4 shadow-xs">
                <p className="text-[11px] font-bold tracking-wider text-slate-600 uppercase">
                  Eligibility &amp; Readiness
                </p>
                <p className="mt-1.5 text-base font-bold text-[#101D3A]">
                  {INCOME_BRACKET_OPTIONS.find((i) => i.value === draft.familyIncomeRange)?.label ??
                    'Income bracket not set'}
                </p>
                <p className="mt-1 text-xs text-[#5C6E8E]">
                  Goals: {draft.scholarshipInterests.length} selected • Ready Docs:{' '}
                  {Object.values(draft.documentReadiness).filter((v) => v === 'ready').length}/5
                </p>
                <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Consent Verified {isMinor ? '• Guardian Approved' : ''}
                </p>
              </div>
            </div>

            {statusMessage && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-2.5 text-xs font-medium text-emerald-800"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{statusMessage}</span>
              </div>
            )}

            {/* Personalized Recommendations Section */}
            <div className="rounded-2xl border border-blue-100 bg-gradient-to-br from-[#F4F8FF] to-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-bold text-[#101D3A]">
                    <Award className="h-5 w-5 text-[#1B64FF]" aria-hidden="true" />
                    Personalized Scholarship Recommendations
                  </h3>
                  <p className="mt-0.5 text-xs text-[#5C6E8E]">
                    Ranked directly from your saved domicile, education track, income bracket, goals, and document readiness.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadRecommendations()}
                  className="cursor-pointer rounded-xl border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#1B64FF] hover:bg-blue-50"
                >
                  {loadingRecommendations ? 'Refreshing…' : 'Refresh Matches'}
                </button>
              </div>

              {loadingRecommendations ? (
                <p className="mt-4 text-xs text-[#5C6E8E]">Evaluating verified schemes against your profile…</p>
              ) : recommendations.length === 0 ? (
                <p className="mt-4 text-xs text-[#5C6E8E]">
                  No immediate scheme matches found yet — try updating your goals or academic details via Edit Profile.
                </p>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  {recommendations.slice(0, 6).map((rec) => (
                    <div
                      key={rec.opportunityId}
                      className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-4 shadow-xs transition hover:border-blue-300"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              rec.eligibilityStatus === 'eligible'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-blue-50 text-[#1B64FF]'
                            }`}
                          >
                            {rec.eligibilityLabel}
                          </span>
                          <span className="text-[11px] font-medium text-slate-600 capitalize">
                            {rec.sector}
                          </span>
                        </div>
                        <h4 className="mt-2 text-sm font-bold text-[#101D3A]">{rec.title}</h4>
                        <p className="text-xs font-medium text-[#5C6E8E]">{rec.provider}</p>
                        <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">
                          {rec.benefitSummary}
                        </p>
                        {rec.whyQualifies && (
                          <p className="mt-1.5 text-[11px] font-medium text-[#101D3A]">
                            {rec.whyQualifies}
                          </p>
                        )}
                        {rec.eligibilityReasons.length > 0 && (
                          <p className="mt-1 text-[11px] text-emerald-700">
                            ✓ {rec.eligibilityReasons[0]}
                          </p>
                        )}
                        {rec.missingDocumentTypes.length > 0 && (
                          <p className="mt-1 text-[11px] text-amber-700">
                            Missing docs: {rec.missingDocumentTypes.slice(0, 2).join(', ')}
                          </p>
                        )}
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                        {onOpenDetail ? (
                          <button
                            type="button"
                            onClick={() => onOpenDetail(rec.opportunityId)}
                            className="inline-flex cursor-pointer items-center gap-1 text-xs font-bold text-[#1B64FF] hover:text-[#134BE3]"
                          >
                            View Eligibility &amp; Steps
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        ) : (
                          <span className="text-xs font-semibold text-[#1B64FF]">Verified Scheme</span>
                        )}
                        {rec.officialApplicationUrl && (
                          <a
                            href={rec.officialApplicationUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] font-medium text-slate-500 underline hover:text-[#1B64FF]"
                          >
                            Official Portal
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Stage 5 Saved Assessments & Match History */}
            {(savedAssessments.length > 0 || matchHistory.length > 0) && (
              <div className="rounded-2xl border border-slate-200/80 bg-white/85 p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#101D3A]">
                      Deterministic Eligibility Breakdown &amp; Match History
                    </h3>
                    <p className="mt-0.5 text-xs text-[#5C6E8E]">
                      Eligible: <strong>{assessmentCounts.eligible}</strong> • Potentially eligible:{' '}
                      <strong>{assessmentCounts.possibly_eligible}</strong> • Requires additional info:{' '}
                      <strong>{assessmentCounts.more_information_required}</strong> • Not eligible:{' '}
                      <strong>{assessmentCounts.not_eligible}</strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleManualReassess()}
                    disabled={reassessing}
                    className="cursor-pointer rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-[#1B64FF] hover:bg-blue-100 disabled:opacity-60"
                  >
                    {reassessing ? 'Reassessing…' : 'Reassess All Rules'}
                  </button>
                </div>

                {matchHistory.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-3">
                    <p className="text-[11px] font-bold tracking-wider text-slate-600 uppercase">
                      Recent Assessment Changes
                    </p>
                    {matchHistory.slice(0, 5).map((h) => (
                      <div
                        key={h.historyId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-[#101D3A]">{h.title}</span>
                        <span className="text-[#5C6E8E]">
                          {h.previousStatus ? `${h.previousStatus} → ` : ''}
                          <strong className="text-[#1B64FF]">{h.newStatus}</strong> ({h.triggerEvent})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          /* 6-Step Guided Onboarding Wizard */
          <div className="mt-5">
            <div
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
              role="tablist"
              aria-label="Student onboarding steps"
            >
              {STEP_META.map((item) => {
                const Icon = item.icon;
                const active = step === item.id;
                const done = item.id < step || onboardingCompleted;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setValidationError(null);
                      setStep(item.id);
                    }}
                    className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                      active
                        ? 'border-[#1B64FF] bg-gradient-to-r from-[#1B64FF] to-[#134BE3] text-white shadow-[0_8px_18px_rgba(27,100,255,0.22)]'
                        : done
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-50'
                          : 'border-slate-200 bg-white/80 text-slate-600 hover:border-blue-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {item.id}. {item.shortTitle}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 rounded-2xl border border-slate-200/80 bg-white/80 p-5 shadow-xs">
              {/* STEP 1 — BASIC DETAILS */}
              {step === 1 && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#101D3A]">
                        Step 1 — Basic Details
                      </h3>
                      <p className="text-xs text-[#5C6E8E]">
                        Why we need this: State residency and age verify eligibility for state-level portals (e.g., TN Pudhumai Penn, MahaDBT) and age limits.
                      </p>
                    </div>
                    <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1B64FF]">
                      20% Weight
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label htmlFor="onb-fullname" className="mb-1 block text-xs font-semibold text-slate-700">
                        Full Name *
                      </label>
                      <input
                        id="onb-fullname"
                        type="text"
                        value={draft.fullName}
                        onChange={(e) => setDraft((p) => ({ ...p, fullName: e.target.value }))}
                        placeholder="e.g. Priya Sharma"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-dob" className="mb-1 block text-xs font-semibold text-slate-700">
                        Date of Birth *
                      </label>
                      <input
                        id="onb-dob"
                        type="date"
                        value={draft.dateOfBirth}
                        onChange={(e) => {
                          const dob = e.target.value;
                          setDraft((p) => ({
                            ...p,
                            dateOfBirth: dob,
                            age: deriveAgeFromDob(dob) ?? p.age,
                          }));
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-state" className="mb-1 block text-xs font-semibold text-slate-700">
                        Domicile State / UT *
                      </label>
                      <select
                        id="onb-state"
                        value={draft.stateCode}
                        onChange={(e) => setDraft((p) => ({ ...p, stateCode: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      >
                        <option value="">Select State / UT</option>
                        {INDIAN_STATE_OPTIONS.map((st) => (
                          <option key={st.code} value={st.code}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onb-district" className="mb-1 block text-xs font-semibold text-slate-700">
                        District
                      </label>
                      <input
                        id="onb-district"
                        type="text"
                        value={draft.district}
                        onChange={(e) => setDraft((p) => ({ ...p, district: e.target.value }))}
                        placeholder="e.g. Chennai"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-lang" className="mb-1 block text-xs font-semibold text-slate-700">
                        Preferred Language
                      </label>
                      <select
                        id="onb-lang"
                        value={draft.preferredLanguage}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            preferredLanguage: e.target.value as 'en' | 'ta' | 'hi',
                          }))
                        }
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      >
                        <option value="en">English</option>
                        <option value="ta">Tamil (தமிழ்)</option>
                        <option value="hi">Hindi (हिन्दी)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onb-phone" className="mb-1 block text-xs font-semibold text-slate-700">
                        Contact Phone (Optional — deadline alerts only)
                      </label>
                      <input
                        id="onb-phone"
                        type="tel"
                        value={draft.contactPhone}
                        onChange={(e) => setDraft((p) => ({ ...p, contactPhone: e.target.value }))}
                        placeholder="Optional (+91 ...)"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 2 — EDUCATION */}
              {step === 2 && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#101D3A]">Step 2 — Education</h3>
                      <p className="text-xs text-[#5C6E8E]">
                        Why we need this: Most AICTE, UGC, and NSP schemes filter strictly by current study level, stream, institution recognition, and examination marks.
                      </p>
                    </div>
                    <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1B64FF]">
                      25% Weight
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label htmlFor="onb-edu-level" className="mb-1 block text-xs font-semibold text-slate-700">
                        Current Education Level *
                      </label>
                      <select
                        id="onb-edu-level"
                        value={draft.educationLevel}
                        onChange={(e) => setDraft((p) => ({ ...p, educationLevel: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      >
                        <option value="">Select study level</option>
                        {EDUCATION_LEVEL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onb-inst" className="mb-1 block text-xs font-semibold text-slate-700">
                        School, College or University Name *
                      </label>
                      <input
                        id="onb-inst"
                        type="text"
                        value={draft.institutionName}
                        onChange={(e) => setDraft((p) => ({ ...p, institutionName: e.target.value }))}
                        placeholder="e.g. Anna University / Govt Hr Sec School"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-stream" className="mb-1 block text-xs font-semibold text-slate-700">
                        Stream / Discipline
                      </label>
                      <select
                        id="onb-stream"
                        value={draft.courseType}
                        onChange={(e) => setDraft((p) => ({ ...p, courseType: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      >
                        <option value="">Select discipline</option>
                        {COURSE_STREAM_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onb-course-name" className="mb-1 block text-xs font-semibold text-slate-700">
                        Course / Degree Name
                      </label>
                      <input
                        id="onb-course-name"
                        type="text"
                        value={draft.courseName}
                        onChange={(e) => setDraft((p) => ({ ...p, courseName: e.target.value }))}
                        placeholder="e.g. B.Sc. Computer Science / B.E. CSE"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-acad-year" className="mb-1 block text-xs font-semibold text-slate-700">
                        Academic Year
                      </label>
                      <input
                        id="onb-acad-year"
                        type="text"
                        value={draft.academicYear}
                        onChange={(e) => setDraft((p) => ({ ...p, academicYear: e.target.value }))}
                        placeholder="e.g. 2nd Year / 2026-27"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-board" className="mb-1 block text-xs font-semibold text-slate-700">
                        Board or University
                      </label>
                      <input
                        id="onb-board"
                        type="text"
                        value={draft.boardOrUniversity}
                        onChange={(e) => setDraft((p) => ({ ...p, boardOrUniversity: e.target.value }))}
                        placeholder="e.g. CBSE / TN State Board / Anna University"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="onb-marks" className="mb-1 block text-xs font-semibold text-slate-700">
                        Previous Exam Percentage % (when required by merit schemes)
                      </label>
                      <input
                        id="onb-marks"
                        type="number"
                        min={0}
                        max={100}
                        step={0.1}
                        value={draft.academicScorePercent ?? ''}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            academicScorePercent:
                              e.target.value === '' ? null : Number(e.target.value),
                          }))
                        }
                        placeholder="e.g. 84.5 (leave blank if ungraded)"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 3 — FAMILY & FINANCIAL ELIGIBILITY */}
              {step === 3 && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#101D3A]">
                        Step 3 — Family &amp; Financial Eligibility
                      </h3>
                      <p className="text-xs text-[#5C6E8E]">
                        Why we need this: Central Sector, Post-Matric, and need-based scholarships enforce household income ceilings. Category and disability details are strictly optional and used only when relevant to specific statutory schemes.
                      </p>
                    </div>
                    <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1B64FF]">
                      20% Weight
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label htmlFor="onb-income" className="mb-1 block text-xs font-semibold text-slate-700">
                        Applicable Family Income Bracket *
                      </label>
                      <select
                        id="onb-income"
                        value={draft.familyIncomeRange}
                        onChange={(e) => {
                          const bracket = INCOME_BRACKET_OPTIONS.find((b) => b.value === e.target.value);
                          setDraft((p) => ({
                            ...p,
                            familyIncomeRange: e.target.value,
                            annualHouseholdIncomeInr: bracket ? bracket.approxInr : p.annualHouseholdIncomeInr,
                          }));
                        }}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      >
                        <option value="">Select annual family income</option>
                        {INCOME_BRACKET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="onb-category" className="mb-1 block text-xs font-semibold text-slate-700">
                        Category (Optional — only if needed for scheme eligibility)
                      </label>
                      <select
                        id="onb-category"
                        value={draft.socialCategory}
                        onChange={(e) => setDraft((p) => ({ ...p, socialCategory: e.target.value }))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1B64FF] focus:outline-none"
                      >
                        <option value="">Prefer not to disclose / General</option>
                        <option value="General">General / Open</option>
                        <option value="EWS">EWS (Economically Weaker Section)</option>
                        <option value="OBC">OBC / BC / MBC</option>
                        <option value="SC">SC</option>
                        <option value="ST">ST</option>
                        <option value="Minority">Minority Community</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <p className="mb-2 text-xs font-semibold text-slate-700">
                      Family Circumstances Relevant to Scheme Eligibility (Optional)
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {FAMILY_CIRCUMSTANCE_OPTIONS.map((item) => {
                        const active = draft.familyCircumstances.includes(item.id);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() =>
                              toggleMultiItem(draft.familyCircumstances, item.id, 'familyCircumstances')
                            }
                            className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                              active
                                ? 'border-[#1B64FF] bg-[#1B64FF] text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.disabilityStatus)}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            disabilityStatus: e.target.checked,
                            disabilityPercent: e.target.checked ? p.disabilityPercent ?? 40 : null,
                          }))
                        }
                        className="h-4 w-4 accent-[#1B64FF]"
                      />
                      Voluntarily disclose Divyangjan / Disability Status (Optional — only used to match Saksham &amp; PwD fellowships)
                    </label>
                    {draft.disabilityStatus && (
                      <div className="mt-2.5 max-w-xs">
                        <label htmlFor="onb-pwd-pct" className="mb-1 block text-[11px] font-medium text-slate-600">
                          Certified Disability Percentage (40%+ typically qualifies)
                        </label>
                        <input
                          id="onb-pwd-pct"
                          type="number"
                          min={0}
                          max={100}
                          value={draft.disabilityPercent ?? 40}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              disabilityPercent: e.target.value === '' ? null : Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                        />
                      </div>
                    )}
                  </div>

                  {/* Inline Consent Gate right in Step 3 so sensitive income/category data is never saved unconsented */}
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3.5 text-xs">
                    <label className="flex cursor-pointer items-start gap-2 font-semibold text-[#101D3A]">
                      <input
                        type="checkbox"
                        checked={draft.consentGranted && draft.dataProcessingConsent}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            consentGranted: e.target.checked,
                            dataProcessingConsent: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 accent-[#1B64FF]"
                      />
                      <span>
                        I explicitly consent to process and securely store my family income &amp; optional category/disability details for scholarship matching.
                      </span>
                    </label>
                    {isMinor && (
                      <label className="mt-2 flex cursor-pointer items-start gap-2 font-semibold text-amber-900">
                        <input
                          type="checkbox"
                          checked={draft.guardianConsentGranted}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              guardianConsentGranted: e.target.checked,
                              guardianRelation: e.target.checked ? p.guardianRelation || 'parent' : '',
                            }))
                          }
                          className="mt-0.5 h-4 w-4 accent-[#1B64FF]"
                        />
                        <span>
                          Under-18 Protection: Parent or legal guardian consent is verified to save family financial details.
                        </span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 4 — STUDENT GOALS */}
              {step === 4 && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#101D3A]">Step 4 — Student Goals</h3>
                      <p className="text-xs text-[#5C6E8E]">
                        Why we need this: Helps ANANTA AI prioritize fellowships, sector grants, internships, and startup schemes tailored to your career focus.
                      </p>
                    </div>
                    <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1B64FF]">
                      15% Weight
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    {STUDENT_GOAL_OPTIONS.map((goal) => {
                      const selected = draft.scholarshipInterests.includes(goal.id);
                      return (
                        <button
                          key={goal.id}
                          type="button"
                          onClick={() =>
                            toggleMultiItem(draft.scholarshipInterests, goal.id, 'scholarshipInterests')
                          }
                          className={`cursor-pointer rounded-2xl border p-3.5 text-left transition ${
                            selected
                              ? 'border-[#1B64FF] bg-blue-50/90 shadow-xs'
                              : 'border-slate-200 bg-white hover:border-blue-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#101D3A]">{goal.label}</span>
                            {selected && (
                              <Check className="h-4 w-4 text-[#1B64FF]" aria-hidden="true" />
                            )}
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-[#5C6E8E]">{goal.desc}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* STEP 5 — DOCUMENT READINESS */}
              {step === 5 && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#101D3A]">
                        Step 5 — Document Readiness
                      </h3>
                      <p className="text-xs text-[#5C6E8E]">
                        Why we need this: Lets us warn you early about missing paperwork before application deadlines close. We store only readiness status here — raw documents remain encrypted locally in your Device Vault.
                      </p>
                    </div>
                    <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1B64FF]">
                      10% Weight
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {DOCUMENT_READINESS_ITEMS.map((doc) => {
                      const status = draft.documentReadiness[doc.docType] ?? 'not_started';
                      return (
                        <div
                          key={doc.docType}
                          className="flex flex-col justify-between gap-2 rounded-2xl border border-slate-200/90 bg-white p-3.5 sm:flex-row sm:items-center"
                        >
                          <div className="max-w-lg">
                            <p className="text-xs font-bold text-[#101D3A]">{doc.label}</p>
                            <p className="mt-0.5 text-[11px] text-[#5C6E8E]">{doc.whyNeeded}</p>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                { val: 'ready', lbl: 'Ready' },
                                { val: 'in_progress', lbl: 'In Progress' },
                                { val: 'not_started', lbl: 'Not Started' },
                                { val: 'not_applicable', lbl: 'N/A' },
                              ] as Array<{ val: DocumentReadinessStatus; lbl: string }>
                            ).map((opt) => (
                              <button
                                key={opt.val}
                                type="button"
                                onClick={() =>
                                  setDraft((p) => ({
                                    ...p,
                                    documentReadiness: {
                                      ...p.documentReadiness,
                                      [doc.docType]: opt.val,
                                    },
                                  }))
                                }
                                className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                                  status === opt.val
                                    ? opt.val === 'ready'
                                      ? 'border-emerald-500 bg-emerald-600 text-white'
                                      : 'border-[#1B64FF] bg-[#1B64FF] text-white'
                                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white'
                                }`}
                              >
                                {opt.lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* STEP 6 — CONSENT & FINALIZATION */}
              {step === 6 && (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-[#101D3A]">
                        Step 6 — Consent &amp; Age-Appropriate Safeguards
                      </h3>
                      <p className="text-xs text-[#5C6E8E]">
                        Review and confirm your granular privacy permissions before generating personalized scholarship recommendations.
                      </p>
                    </div>
                    <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-semibold text-[#1B64FF]">
                      10% Weight
                    </span>
                  </div>

                  <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs">
                    <label className="flex cursor-pointer items-start gap-2.5 font-semibold text-[#101D3A]">
                      <input
                        type="checkbox"
                        checked={draft.consentGranted && draft.dataProcessingConsent}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            consentGranted: e.target.checked,
                            dataProcessingConsent: e.target.checked,
                          }))
                        }
                        className="mt-0.5 h-4 w-4 accent-[#1B64FF]"
                      />
                      <span>
                        Privacy Policy &amp; Data Processing Consent (Required): Store my verified student profile securely in Supabase under strict Row-Level Security.
                      </span>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={draft.aiAssistanceConsent}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, aiAssistanceConsent: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 accent-[#1B64FF]"
                      />
                      <span>
                        AI Assistance Consent (Optional): Allow Google Gemini AI explanations using minimized eligibility context (never sharing Aadhaar or raw financial IDs).
                      </span>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={draft.documentProcessingConsent}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, documentProcessingConsent: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 accent-[#1B64FF]"
                      />
                      <span>
                        Document Processing Consent (Optional): Extract structured verification metadata only when I confirm uploaded certificates in my Vault.
                      </span>
                    </label>

                    {isMinor && (
                      <div className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950">
                        <p className="flex items-center gap-1.5 font-bold">
                          <Info className="h-4 w-4" aria-hidden="true" />
                          Under-18 Guardian Consent Required (Detected Age: {effectiveAge})
                        </p>
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label htmlFor="onb-guardian-rel" className="mb-1 block text-[11px] font-semibold">
                              Guardian Relationship
                            </label>
                            <select
                              id="onb-guardian-rel"
                              value={draft.guardianRelation}
                              onChange={(e) =>
                                setDraft((p) => ({
                                  ...p,
                                  guardianRelation: e.target.value as
                                    | 'parent'
                                    | 'legal_guardian'
                                    | 'institution_warden'
                                    | '',
                                }))
                              }
                              className="w-full rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                            >
                              <option value="parent">Parent</option>
                              <option value="legal_guardian">Legal Guardian</option>
                              <option value="institution_warden">Institution Warden</option>
                            </select>
                          </div>
                          <label className="flex cursor-pointer items-center gap-2 pt-4 font-semibold">
                            <input
                              type="checkbox"
                              checked={draft.guardianConsentGranted}
                              onChange={(e) =>
                                setDraft((p) => ({
                                  ...p,
                                  guardianConsentGranted: e.target.checked,
                                  guardianRelation: e.target.checked
                                    ? p.guardianRelation || 'parent'
                                    : '',
                                }))
                              }
                              className="h-4 w-4 accent-[#1B64FF]"
                            />
                            Parent / Guardian grants explicit consent
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {validationError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{validationError}</span>
                </div>
              )}

              {statusMessage && !validationError && (
                <div
                  role="status"
                  className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{statusMessage}</span>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={step <= 1 || saving}
                  onClick={() => {
                    setValidationError(null);
                    setStep((s) => Math.max(1, s - 1));
                  }}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Previous Step
                </button>

                {step < 6 ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void persistStep(step + 1, false)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1B64FF] to-[#134BE3] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_18px_rgba(27,100,255,0.28)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {saving ? 'Saving to Supabase…' : `Save Step ${step} & Continue`}
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void persistStep(6, true)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#1B64FF] to-[#134BE3] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_18px_rgba(27,100,255,0.28)] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {saving ? 'Completing Onboarding…' : 'Complete Onboarding & Show Matches'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
