import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { AnantaCoreOrchestrator } from '../agents/anantaCore';
import type { NextQuestionSpec } from '../agents/eligibilityAgent';
import { explainEligibilityWithGemini } from '../agents/remoteCatalogClient';
import type {
  AttributeValue,
  DocumentIndexRecord,
  LocaleCode,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import { isSafeHttpUrl, type OpportunityAssessment } from '../engine/continuity';
import { pickLocalized, t } from '../i18n/translations';
import {
  isSpeechSynthesisSupported,
  speakText,
  stopSpeaking,
} from './VoiceAndSpeech';
import { Button } from './primitives/Button';
import { OfficialOrganizationVisual } from './primitives/OfficialOrganizationVisual';
import { StatusBadge } from './primitives/StatusBadge';

interface OpportunityDetailPageProps {
  assessment: OpportunityAssessment;
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  documents: DocumentIndexRecord[];
  vaultLocked: boolean;
  locale: LocaleCode;
  presentationMode: 'simple' | 'detailed';
  isSaved: boolean;
  onChangeMode: (mode: 'simple' | 'detailed') => Promise<void>;
  onToggleSave: () => Promise<void>;
  onSaveAttribute: (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => Promise<void>;
  onStartTracking: () => Promise<void>;
  onPrepareApplication?: () => void;
  onAskAi?: () => void;
  onOpenGuidance: () => void;
  onBack: () => void;
}

const coreOrchestrator = new AnantaCoreOrchestrator();

export function OpportunityDetailPage({
  assessment,
  roles,
  attributes,
  intents,
  documents,
  vaultLocked,
  locale,
  presentationMode,
  isSaved,
  onChangeMode,
  onToggleSave,
  onSaveAttribute,
  onStartTracking,
  onPrepareApplication,
  onAskAi,
  onOpenGuidance,
  onBack,
}: OpportunityDetailPageProps) {
  const dict = t(locale);
  const { opportunity, eligibility, documents: docReadiness } = assessment;

  const [plainExplanation, setPlainExplanation] = useState<string>('');
  const [geminiExplanation, setGeminiExplanation] = useState<string>('');
  const [geminiExplaining, setGeminiExplaining] = useState(false);
  const [geminiExplainNote, setGeminiExplainNote] = useState<string | null>(null);
  const [nextQuestion, setNextQuestion] = useState<NextQuestionSpec | null>(null);
  const [invokedAgents, setInvokedAgents] = useState<string[]>([]);
  const [answerDraft, setAnswerDraft] = useState('');
  const [speaking, setSpeaking] = useState(false);

  const ttsSupported = isSpeechSynthesisSupported();

  useEffect(() => {
    let active = true;
    void coreOrchestrator
      .checkOpportunityReadiness({
        profileInput: {
          roles,
          attributes,
          intents,
          requiredFields: eligibility.missingFields,
        },
        opportunity,
        vaultDocuments: documents,
        vaultLocked,
        locale,
        presentationMode,
      })
      .then((res) => {
        if (!active) return;
        setInvokedAgents(res.invokedAgents);
        if (res.eligibility.ok && res.eligibility.data) {
          setPlainExplanation(res.eligibility.data.plainExplanation);
          setNextQuestion(res.eligibility.data.nextMissingQuestion);
          setAnswerDraft('');
        }
      });
    return () => {
      active = false;
    };
  }, [
    opportunity,
    roles,
    attributes,
    intents,
    documents,
    vaultLocked,
    locale,
    presentationMode,
    eligibility.missingFields,
  ]);

  useEffect(() => {
    return () => stopSpeaking();
  }, []);

  const title =
    presentationMode === 'simple'
      ? pickLocalized(opportunity.simpleTitle, opportunity.title, locale)
      : opportunity.title;
  const explanation =
    presentationMode === 'simple'
      ? pickLocalized(opportunity.simpleSummary, opportunity.summary, locale)
      : opportunity.summary;
  const whoText = pickLocalized(
    opportunity.whoCanApply,
    opportunity.targetRoles.map((r) => r.replace(/_/g, ' ')).join(', '),
    locale,
  );
  const safeUrl = isSafeHttpUrl(opportunity.sourceUrl);

  const handleToggleSpeech = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const ok = speakText(
      `${title}. ${explanation}. ${whoText}. ${plainExplanation}`,
      locale,
    );
    if (ok) setSpeaking(true);
  };

  const handleAnswerOneQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nextQuestion || answerDraft === '') return;
    let parsedValue: AttributeValue = answerDraft;
    if (nextQuestion.valueType === 'number') {
      const n = Number(answerDraft);
      if (Number.isNaN(n) || n < 0) return;
      parsedValue = n;
    } else if (nextQuestion.valueType === 'boolean') {
      parsedValue = answerDraft === 'true';
    }
    await onSaveAttribute(
      nextQuestion.key,
      nextQuestion.label,
      parsedValue,
      nextQuestion.category,
      nextQuestion.sensitivity,
    );
    setAnswerDraft('');
  };

  return (
    <div className="space-y-6">
      {/* Top Bar: Back + Simple/Detailed + TTS */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" size="sm" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {dict.backToDiscovery}
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Reading mode"
            className="inline-flex rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-0.5"
          >
            {(['simple', 'detailed'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={presentationMode === mode}
                onClick={() => void onChangeMode(mode)}
                className={`min-h-[38px] cursor-pointer rounded-[var(--radius-xs)] px-3 py-1 text-xs font-medium transition-colors ${
                  presentationMode === mode
                    ? 'bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                    : 'text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'
                }`}
              >
                {mode === 'simple' ? dict.simpleMode : dict.detailedMode}
              </button>
            ))}
          </div>

          {ttsSupported && (
            <Button variant="secondary" size="sm" onClick={handleToggleSpeech}>
              {speaking ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
              {speaking ? dict.stopListening : dict.listenAloud}
            </Button>
          )}
        </div>
      </div>

      {/* Hero Summary Card */}
      <section className="glass-strip space-y-4 rounded-2xl p-5 sm:p-6">
        <div className="overflow-hidden rounded-xl border border-[var(--color-border)]">
          <OfficialOrganizationVisual opportunity={opportunity} heightClass="h-28" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
                    ? 'Expired Record'
                    : 'Unverified Record'}
            </StatusBadge>
          )}
          {opportunity.lastVerifiedAt && (
            <span className="text-xs text-[var(--color-fg-muted)]">
              Last verified: {new Date(opportunity.lastVerifiedAt).toLocaleDateString('en-IN')}
            </span>
          )}
          <StatusBadge tone="accent">
            {dict.categoryLabels[opportunity.category] ?? opportunity.category}
          </StatusBadge>
          <StatusBadge
            tone={
              opportunity.verificationStatus === 'awaiting_verification'
                ? 'warning'
                : eligibility.status === 'eligible'
                  ? 'success'
                  : eligibility.status === 'possibly_eligible'
                    ? 'warning'
                    : 'danger'
            }
          >
            {opportunity.verificationStatus === 'awaiting_verification'
              ? 'Eligibility cannot be verified'
              : eligibility.status === 'eligible'
                ? 'Eligible'
                : eligibility.status === 'not_eligible'
                  ? 'Not Eligible'
                  : dict.moreInfoNeeded}
          </StatusBadge>
        </div>

        <h2
          className={`mt-3 font-semibold text-[var(--color-fg)] ${
            presentationMode === 'simple' ? 'text-2xl' : 'text-xl'
          }`}
        >
          {title}
        </h2>
        <p
          className={`mt-2 max-w-[68ch] text-[var(--color-fg-muted)] ${
            presentationMode === 'simple' ? 'text-base leading-relaxed' : 'text-sm'
          }`}
        >
          {explanation}
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void onToggleSave()}>
            {isSaved ? (
              <BookmarkCheck className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Bookmark className="h-4 w-4" aria-hidden="true" />
            )}
            {isSaved ? dict.savedOpportunity : dict.saveOpportunity}
          </Button>
          {!assessment.lifecycle && eligibility.status !== 'not_eligible' && (
            <Button variant="primary" onClick={() => void onStartTracking()}>
              Track &amp; Prepare Application
            </Button>
          )}
          {onPrepareApplication && eligibility.status !== 'not_eligible' && (
            <Button variant="primary" onClick={onPrepareApplication}>
              Prepare Scholarship Application
            </Button>
          )}
          <Button variant="secondary" onClick={onOpenGuidance}>
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {dict.getHelpApplying}
          </Button>
          {onAskAi && (
            <Button variant="secondary" onClick={onAskAi}>
              Ask ANANTA AI
            </Button>
          )}
          {safeUrl && (
            <a
              href={opportunity.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-4 py-2 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-subtle)]"
            >
              Official Source Website
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
          {opportunity.applicationUrl &&
            opportunity.applicationUrl !== opportunity.sourceUrl &&
            isSafeHttpUrl(opportunity.applicationUrl) && (
              <a
                href={opportunity.applicationUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-4 py-2 text-sm font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-subtle)]"
              >
                {dict.officialApplicationLink}
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
        </div>
      </section>

      {/* One-Question-at-a-Time Eligibility Helper (never assumes guarantee when info is missing) */}
      {nextQuestion && (
        <section
          aria-labelledby="one-question-heading"
          className="rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-primary-subtle)] p-5"
        >
          <h3
            id="one-question-heading"
            className="text-sm font-semibold text-[var(--color-primary)]"
          >
            {dict.oneQuestionPrompt}
          </h3>
          <p className="mt-1 text-base font-medium text-[var(--color-fg)]">
            {nextQuestion.question}
          </p>
          <form
            onSubmit={(e) => void handleAnswerOneQuestion(e)}
            className="mt-3 flex flex-wrap items-center gap-3"
          >
            {nextQuestion.valueType === 'boolean' ? (
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  onClick={() =>
                    void onSaveAttribute(
                      nextQuestion.key,
                      nextQuestion.label,
                      true,
                      nextQuestion.category,
                      nextQuestion.sensitivity,
                    )
                  }
                >
                  Yes
                </Button>
                <Button
                  variant="secondary"
                  onClick={() =>
                    void onSaveAttribute(
                      nextQuestion.key,
                      nextQuestion.label,
                      false,
                      nextQuestion.category,
                      nextQuestion.sensitivity,
                    )
                  }
                >
                  No
                </Button>
              </div>
            ) : nextQuestion.options ? (
              <>
                <select
                  aria-label={nextQuestion.question}
                  value={answerDraft}
                  onChange={(e) => setAnswerDraft(e.target.value)}
                  className="min-h-[44px] min-w-52 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-fg)]"
                >
                  <option value="">Select…</option>
                  {nextQuestion.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
                <Button type="submit" variant="primary">
                  Save &amp; Check Next
                </Button>
              </>
            ) : (
              <>
                <input
                  type="number"
                  aria-label={nextQuestion.question}
                  value={answerDraft}
                  onChange={(e) => setAnswerDraft(e.target.value)}
                  placeholder={nextQuestion.placeholder}
                  className="min-h-[44px] min-w-44 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-fg)]"
                />
                <Button type="submit" variant="primary">
                  Save &amp; Check Next
                </Button>
              </>
            )}
          </form>
        </section>
      )}

      {/* Two-Column International SaaS Detail Layout */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Left Main Content Column */}
        <div className="space-y-6 lg:col-span-8">
          <section className="glass-strip rounded-2xl p-5 sm:p-6">
            <h3 className="text-base font-bold text-[var(--color-fg)]">
              {dict.whoCanApply} &amp; {dict.benefits}
            </h3>
            <dl className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium text-[var(--color-fg-muted)]">
                  {dict.whoCanApply}
                </dt>
                <dd className="mt-0.5 text-[var(--color-fg)]">{whoText}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-[var(--color-fg-muted)]">
                  {dict.benefits}
                </dt>
                <dd className="mt-0.5 font-semibold text-[var(--color-primary)]">
                  {opportunity.benefitAmountText ?? opportunity.benefitSummary}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-[var(--color-fg-muted)]">
                  {dict.importantDates}
                </dt>
                <dd className="tabular-nums mt-0.5 text-[var(--color-fg)]">
                  {opportunity.deadlineAt
                    ? `Closes: ${new Date(opportunity.deadlineAt).toLocaleDateString()}`
                    : 'Rolling / Annual Portal Intake'}
                  {opportunity.renewalCycleDays
                    ? ` • Renewal every ${opportunity.renewalCycleDays} days`
                    : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-[var(--color-fg-muted)]">
                  Income &amp; Academic Benchmarks
                </dt>
                <dd className="mt-0.5 text-[var(--color-fg)]">
                  {opportunity.maxFamilyIncomeInr
                    ? `Max income: ₹${opportunity.maxFamilyIncomeInr.toLocaleString('en-IN')}/yr`
                    : 'No fixed family income cap stated'}
                  {opportunity.minMarksPercent
                    ? ` • Min marks: ${opportunity.minMarksPercent}%`
                    : ''}
                </dd>
              </div>
            </dl>
          </section>

          <section className="glass-strip rounded-2xl p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-[var(--color-fg)]">
                {dict.eligibilityRequirements} &amp; AI Match Explanation
              </h3>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={geminiExplaining}
                onClick={async () => {
                  setGeminiExplaining(true);
                  try {
                    const attrProfile: Record<string, unknown> = {};
                    for (const a of attributes) attrProfile[a.key] = a.value;
                    const res = await explainEligibilityWithGemini({
                      opportunityId: opportunity.id,
                      profile: attrProfile,
                      availableDocTypes: documents.map((d) => d.docType),
                      language: locale === 'ta' ? 'ta' : 'en',
                      aiConsentGranted: true,
                    });
                    if (res.ok && res.explanation) {
                      setGeminiExplanation(res.explanation);
                      setGeminiExplainNote(
                        res.geminiUsed
                          ? `Plain-language explanation via Gemini (${res.geminiModel ?? 'gemini-3.5-flash-lite'}) — deterministic status preserved.`
                          : 'Deterministic rule-engine explanation (official source verified).',
                      );
                    }
                  } finally {
                    setGeminiExplaining(false);
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {geminiExplaining ? 'Explaining…' : 'Explain Result'}
              </Button>
            </div>
            {(geminiExplanation || plainExplanation) && (
              <div className="mt-2 rounded-xl bg-[var(--color-primary-subtle)] px-3 py-2 text-xs font-medium text-[var(--color-primary)] sm:text-sm">
                <p>{geminiExplanation || plainExplanation}</p>
                {geminiExplainNote && (
                  <p className="mt-1 text-[11px] opacity-80">{geminiExplainNote}</p>
                )}
              </div>
            )}
            <div className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2">
                <span className="font-semibold text-[var(--color-success-fg)]">Satisfied:</span>{' '}
                {eligibility.criteria.filter((c) => c.outcome === 'met').length}
              </div>
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2">
                <span className="font-semibold text-[var(--color-warning-fg)]">Unverified:</span>{' '}
                {eligibility.criteria.filter((c) => c.outcome === 'missing').length}
              </div>
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2">
                <span className="font-semibold text-[var(--color-danger-fg)]">Missing Docs:</span>{' '}
                {docReadiness.missingMandatoryCount}
              </div>
            </div>
            <ul className="mt-3 space-y-2 text-sm">
              {eligibility.criteria.map((c) => (
                <li key={c.id} className="flex items-start gap-2">
                  {c.outcome === 'met' ? (
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success-fg)]"
                      aria-hidden="true"
                    />
                  ) : c.outcome === 'missing' ? (
                    <HelpCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning-fg)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger-fg)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-[var(--color-fg)]">{c.label}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="glass-strip rounded-2xl p-5 sm:p-6">
            <h3 className="text-base font-bold text-[var(--color-fg)]">
              {dict.requiredDocuments}
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              {docReadiness.items.map((doc) => (
                <li
                  key={doc.spec.docType}
                  className="flex items-start justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)] px-3.5 py-2.5"
                >
                  <div>
                    <p className="font-medium text-[var(--color-fg)]">
                      {doc.spec.label}
                      {!doc.spec.mandatory && ' (Optional)'}
                    </p>
                    <p className="text-xs text-[var(--color-fg-muted)]">
                      {doc.reason}
                    </p>
                  </div>
                  <StatusBadge
                    tone={
                      doc.status === 'valid'
                        ? 'success'
                        : doc.status === 'expired'
                          ? 'warning'
                          : 'danger'
                    }
                  >
                    {doc.status}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          </section>
        </div>

        {/* Right Sticky Application Guidance Panel */}
        <aside className="space-y-4 lg:sticky lg:top-20 lg:col-span-4">
          <section className="glass-strip rounded-2xl border-2 border-[var(--color-primary)]/30 p-5">
            <div className="flex items-center justify-between gap-2">
              <StatusBadge tone="accent">Application Guidance Panel</StatusBadge>
              <StatusBadge tone={docReadiness.ready ? 'success' : 'warning'}>
                {docReadiness.ready
                  ? 'Docs Ready'
                  : `${docReadiness.missingMandatoryCount} Doc(s) Missing`}
              </StatusBadge>
            </div>

            <h3 className="mt-3 text-base font-bold text-[var(--color-fg)]">
              {dict.applicationProcedure}
            </h3>
            <ol className="mt-3 space-y-2.5 text-xs sm:text-sm">
              {(presentationMode === 'simple' && opportunity.simpleSteps
                ? opportunity.simpleSteps.map((s) =>
                    pickLocalized(s, s.en, locale),
                  )
                : opportunity.steps
              ).map((step, idx) => (
                <li key={`${idx}-${step.slice(0, 12)}`} className="flex gap-2.5">
                  <span className="tabular-nums flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary-subtle)] text-xs font-semibold text-[var(--color-primary)]">
                    {idx + 1}
                  </span>
                  <span className="text-[var(--color-fg)]">{step}</span>
                </li>
              ))}
            </ol>

            <div className="mt-5 flex flex-col gap-2 border-t border-[var(--color-border)] pt-4">
              {onPrepareApplication && eligibility.status !== 'not_eligible' && (
                <Button variant="primary" size="md" onClick={onPrepareApplication} className="w-full rounded-xl">
                  Prepare Scholarship Application
                </Button>
              )}
              <Button variant="secondary" size="md" onClick={onOpenGuidance} className="w-full rounded-xl">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {dict.getHelpApplying}
              </Button>
              {onAskAi && (
                <Button variant="secondary" size="md" onClick={onAskAi} className="w-full rounded-xl">
                  Ask ANANTA AI
                </Button>
              )}
              {safeUrl && (
                <a
                  href={opportunity.applicationUrl ?? opportunity.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-4 py-2 text-sm font-semibold text-[var(--color-primary)] hover:bg-[var(--color-surface-subtle)]"
                >
                  {dict.officialApplicationLink}
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
            </div>
          </section>
        </aside>
      </div>

      {/* FAQs & Source Provenance */}
      <section className="glass-panel rounded-2xl p-5 sm:p-6">
        <h3 className="flex items-center gap-2 text-base font-semibold text-[var(--color-fg)]">
          <ShieldCheck
            className="h-4 w-4 text-[var(--color-accent)]"
            aria-hidden="true"
          />
          {dict.sourceVerificationDetails}
        </h3>
        <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-[var(--color-fg-muted)]">Provider &amp; Provenance</dt>
            <dd className="mt-0.5 text-[var(--color-fg)]">
              {opportunity.provider} (
              {opportunity.provenance?.sourceType ??
                (opportunity.isSampleFixture ? 'sample_fixture' : 'official_catalog')}
              )
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-fg-muted)]">Verification Status</dt>
            <dd className="mt-0.5 text-[var(--color-fg)]">
              {opportunity.verificationStatus}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-fg-muted)]">Agents Invoked (ANANTA CORE)</dt>
            <dd className="font-mono-data mt-0.5 text-[var(--color-fg)]">
              {invokedAgents.join(' → ') || 'pending'}
            </dd>
          </div>
        </dl>

        {opportunity.commonQuestions && opportunity.commonQuestions.length > 0 && (
          <div className="mt-4 border-t border-[var(--color-border)] pt-4">
            <h4 className="mb-2 text-sm font-semibold text-[var(--color-fg)]">
              {dict.commonQuestions}
            </h4>
            <dl className="space-y-2 text-sm">
              {opportunity.commonQuestions.map((faq, idx) => (
                <div
                  key={idx}
                  className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3"
                >
                  <dt className="font-medium text-[var(--color-fg)]">
                    {pickLocalized(faq.q, faq.q.en, locale)}
                  </dt>
                  <dd className="mt-1 text-[var(--color-fg-muted)]">
                    {pickLocalized(faq.a, faq.a.en, locale)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </section>
    </div>
  );
}
