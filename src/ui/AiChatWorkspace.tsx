import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  ExternalLink,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AnantaCoreOrchestrator } from '../agents/anantaCore';
import {
  fetchGeminiStatus,
  type AssistantChatReply,
  type GeminiStatusResponse,
  type GuidedProfileQuestion,
} from '../agents/remoteCatalogClient';
import type {
  AttributeValue,
  AuthUser,
  DocumentIndexRecord,
  LocaleCode,
  Opportunity,
  ProfileAttribute,
} from '../domain/schemas';
import { PROFILE_ATTRIBUTE_CATALOG } from '../domain/seed';
import { isSafeHttpUrl, type OpportunityAssessment } from '../engine/continuity';
import { scrubFreeTextPii } from '../engine/privacyGate';
import {
  isSpeechSynthesisSupported,
  isVoiceSearchSupported,
  speakText,
  startVoiceSearch,
  stopSpeaking,
} from './VoiceAndSpeech';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  extractedSignals?: Record<string, string | number | boolean>;
  guidedQuestions?: GuidedProfileQuestion[];
  matchedOpportunities?: AssistantChatReply['matchedOpportunities'];
  missingProfilePromptFields?: string[];
  citations?: string[];
  geminiUsed?: boolean;
  geminiModel?: string;
  timestamp: number;
}

interface AiChatWorkspaceProps {
  locale: LocaleCode;
  attributes: ProfileAttribute[];
  documents: DocumentIndexRecord[];
  assessments: OpportunityAssessment[];
  syncSubjectId: string;
  currentUser: AuthUser | null;
  authToken: string | null;
  initialPrompt?: string | null;
  activeOpportunityId?: string;
  onOpenDetail: (opportunityId: string) => void;
  onNavigateProfile: () => void;
  onPrepareApplication?: (opportunity: Opportunity) => void;
  onSaveAttribute?: (
    key: string,
    label: string,
    value: AttributeValue,
    category: ProfileAttribute['category'],
    sensitivity: ProfileAttribute['sensitivity'],
  ) => Promise<void>;
}

const SUGGESTED_PROMPTS: Record<LocaleCode, string[]> = {
  en: [
    'I am studying B.Tech in Tamil Nadu. Find scholarships for which I qualify.',
    'Which documents am I missing?',
    'Help me prepare my application.',
    'Guide me through the official application process.',
  ],
  ta: [
    'நான் தமிழ்நாட்டில் B.Tech படிக்கிறேன். எனக்குத் தகுதியான உதவித்தொகைகளைக் கண்டறியவும்.',
    'எந்த ஆவணங்கள் என்னிடம் இல்லை?',
    'என் விண்ணப்பத்தைத் தயார் செய்ய உதவுங்கள்.',
    'அதிகாரப்பூர்வ விண்ணப்ப நடைமுறையைப் படிப்படியாக வழிகாட்டவும்.',
  ],
};

const chatOrchestrator = new AnantaCoreOrchestrator();

export function AiChatWorkspace({
  locale,
  attributes,
  documents,
  assessments,
  syncSubjectId,
  currentUser,
  authToken,
  initialPrompt,
  activeOpportunityId,
  onOpenDetail,
  onNavigateProfile,
  onPrepareApplication,
  onSaveAttribute,
}: AiChatWorkspaceProps) {
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: 'welcome_turn',
      role: 'assistant',
      content:
        locale === 'ta'
          ? 'வணக்கம்! நான் ANANTA AI. சரிபார்க்கப்பட்ட உதவித்தொகைகள், தகுதி விதிகள், தேவையான ஆவணங்கள் மற்றும் NSP விண்ணப்பப் படிகளில் உங்களுக்கு உதவுவேன். நான் ஒருபோதும் Aadhaar OTP அல்லது கடவுச்சொல்லைக் கேட்க மாட்டேன்.'
          : 'Hello! I am ANANTA AI. Ask me to find verified scholarships, explain why you are eligible or what info is missing, check document readiness, view data.gov.in disbursement history, or walk through NSP OTR/APAAR login steps. I never ask for OTPs or passwords.',
      timestamp: Date.now(),
    },
  ]);
  const [inputText, setInputText] = useState(initialPrompt ?? '');
  const [persistConsent, setPersistConsent] = useState(false);
  const [aiConsentGranted, setAiConsentGranted] = useState(true);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [guidedDrafts, setGuidedDrafts] = useState<Record<string, string>>({});
  const [savedSignalTurns, setSavedSignalTurns] = useState<Set<string>>(new Set());
  const [geminiStatus, setGeminiStatus] = useState<GeminiStatusResponse | null>(null);
  const stopVoiceRef = useRef<(() => void) | null>(null);

  const voiceSupported = useMemo(() => isVoiceSearchSupported(), []);
  const ttsSupported = useMemo(() => isSpeechSynthesisSupported(), []);

  useEffect(() => {
    if (initialPrompt) {
      setInputText(initialPrompt);
    }
  }, [initialPrompt]);

  useEffect(() => {
    let cancelled = false;
    void fetchGeminiStatus(true)
      .then((status) => {
        if (!cancelled && status) {
          setGeminiStatus(status);
        }
      })
      .catch(() => {
        // Ignore offline/test environments gracefully
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceRef.current?.();
      stopSpeaking();
    };
  }, []);

  const buildLocalFallbackTurn = (query: string): ChatTurn => {
    const qLower = query.toLowerCase();
    const realItems = assessments.filter((a) => !a.opportunity.isSampleFixture);
    const pool = realItems.length > 0 ? realItems : assessments;

    const matched = pool
      .filter((a) => {
        if (!qLower.trim()) return true;
        const text = `${a.opportunity.title} ${a.opportunity.provider} ${a.opportunity.summary} ${a.opportunity.regionCode}`.toLowerCase();
        return qLower
          .split(/\s+/)
          .filter((t) => t.length >= 3)
          .some((tok) => text.includes(tok));
      })
      .slice(0, 4);

    const effective = matched.length > 0 ? matched : pool.slice(0, 3);
    const lines = effective.map(
      (a, idx) =>
        `${idx + 1}. **${a.opportunity.title}** — ${a.opportunity.benefitSummary} (${
          a.eligibility.decision === 'ELIGIBLE'
            ? 'Eligible'
            : a.eligibility.decision === 'POTENTIALLY_ELIGIBLE'
              ? 'Possibly eligible'
              : a.eligibility.decision === 'NOT_ELIGIBLE'
                ? 'Not eligible'
                : 'More information required'
        })`,
    );

    return {
      id: `turn_${Date.now()}_local`,
      role: 'assistant',
      content:
        effective.length > 0
          ? `Offline/Local Autonomous Scholarship Summary:\n\n${lines.join('\n')}`
          : 'No matching opportunities found locally.',
      matchedOpportunities: effective.map((a) => ({
        opportunity: a.opportunity,
        eligibilityStatus:
          a.eligibility.decision === 'ELIGIBLE'
            ? 'eligible'
            : a.eligibility.decision === 'POTENTIALLY_ELIGIBLE'
              ? 'possibly_eligible'
              : a.eligibility.decision === 'NOT_ELIGIBLE'
                ? 'not_eligible'
                : 'more_information_required',
        eligibilityLabel:
          a.eligibility.decision === 'ELIGIBLE'
            ? 'Eligible'
            : a.eligibility.decision === 'POTENTIALLY_ELIGIBLE'
              ? 'Possibly eligible'
              : a.eligibility.decision === 'NOT_ELIGIBLE'
                ? 'Not eligible'
                : 'More information required',
        eligibilityReasons:
          a.eligibility.decision === 'ELIGIBLE'
            ? ['All evaluated eligibility criteria matched']
            : a.eligibility.decision === 'NOT_ELIGIBLE'
              ? a.eligibility.criteria
                  .filter((c) => c.outcome === 'unmet')
                  .map((c) => `Not met: ${c.label}`)
              : a.eligibility.missingFields.map((f) => `Provide "${f}" to confirm`),
        missingProfileFields: a.eligibility.missingFields,
        missingDocumentTypes: a.documents.items
          .filter((i) => i.status !== 'valid' && i.spec.mandatory)
          .map((i) => i.spec.label),
      })),
      missingProfilePromptFields: Array.from(
        new Set(effective.flatMap((a) => a.eligibility.missingFields)),
      ),
      citations: effective.map((a) => a.opportunity.applicationUrl ?? a.opportunity.sourceUrl),
      timestamp: Date.now(),
    };
  };

  const handleSend = async (overrideText?: string) => {
    const raw = (overrideText ?? inputText).trim();
    if (!raw || sending) return;

    const { cleaned, hadRedaction } = scrubFreeTextPii(raw);
    const userTurn: ChatTurn = {
      id: `turn_${Date.now()}_user`,
      role: 'user',
      content: hadRedaction
        ? `${cleaned} (Sensitive identifiers automatically masked)`
        : cleaned,
      timestamp: Date.now(),
    };

    setTurns((prev) => [...prev, userTurn]);
    if (!overrideText) setInputText('');
    setSending(true);

    try {
      const reply = await chatOrchestrator.runUnifiedAssistantTurn({
        message: cleaned,
        locale,
        profileAttributes: attributes,
        vaultDocuments: documents,
        persistHistory: persistConsent,
        aiConsentGranted,
        sessionId,
        activeOpportunityId,
        syncSubjectId: currentUser?.syncSubjectId ?? syncSubjectId,
        authToken,
      });

      if (!reply.available) {
        setTurns((prev) => [...prev, buildLocalFallbackTurn(cleaned)]);
        return;
      }

      if (reply.sessionId) {
        setSessionId(reply.sessionId);
      }

      setTurns((prev) => [
        ...prev,
        {
          id: `turn_${Date.now()}_assistant`,
          role: 'assistant',
          content: reply.reply,
          extractedSignals: reply.extractedSignals,
          guidedQuestions: reply.guidedQuestions,
          matchedOpportunities: reply.matchedOpportunities,
          missingProfilePromptFields: reply.missingProfilePromptFields,
          citations: reply.citations,
          geminiUsed: reply.geminiUsed,
          geminiModel: reply.geminiModel,
          timestamp: Date.now(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleVoiceToggle = () => {
    if (listening) {
      stopVoiceRef.current?.();
      setListening(false);
      return;
    }
    setListening(true);
    stopVoiceRef.current = startVoiceSearch(
      locale,
      (transcript) => setInputText(transcript),
      () => setListening(false),
      () => setListening(false),
    );
  };

  const handleClearChat = () => {
    stopSpeaking();
    setSpeakingTurnId(null);
    setSessionId(undefined);
    setTurns((prev) => prev.slice(0, 1));
  };

  return (
    <div className="space-y-4">
      {/* Privacy & Consent Banner */}
      <section className="glass-strip rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-primary-subtle)] text-[var(--color-primary)]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--color-fg)]">
                  ANANTA AI Conversational Scholarship Assistant
                </h2>
                {geminiStatus && (
                  <span
                    title={geminiStatus.error ?? `Model: ${geminiStatus.model}`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                      geminiStatus.connected ?? geminiStatus.configured
                        ? 'border-[var(--color-success-border)] bg-[var(--color-success-bg)] text-[var(--color-success-fg)]'
                        : 'border-[var(--color-border-strong)] bg-white/80 text-[var(--color-fg-muted)]'
                    }`}
                  >
                    <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                    {(geminiStatus.connected ?? geminiStatus.configured)
                      ? `Gemini ${geminiStatus.model} Active`
                      : geminiStatus.configured && geminiStatus.status
                        ? `Gemini ${geminiStatus.status} — Deterministic Mode`
                        : 'Grounded Deterministic Mode'}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--color-fg-muted)]">
                Coordinated multi-agent guidance across verified schemes, eligibility checks, vault doc gaps, and official portal steps.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5 text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={aiConsentGranted}
                onChange={(e) => setAiConsentGranted(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              Use non-PII profile context
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-[var(--color-fg)]">
              <input
                type="checkbox"
                checked={persistConsent}
                onChange={(e) => setPersistConsent(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-primary)]"
              />
              Save scrubbed session
            </label>
            <Button variant="secondary" size="sm" onClick={handleClearChat}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </Button>
          </div>
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--color-success-fg)]">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Aadhaar numbers, PAN, phone numbers, and Vault files are automatically masked and never sent to external APIs.
        </p>
      </section>

      {/* Suggested Prompts */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTED_PROMPTS[locale].map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => void handleSend(prompt)}
            className="cursor-pointer rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-1.5 text-xs text-[var(--color-fg)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-primary-subtle)]"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* Chat Thread */}
      <section
        aria-label="Assistant conversation"
        className="glass-panel space-y-4 rounded-[var(--radius-md)] p-4 sm:p-5"
      >
        <div className="max-h-[520px] space-y-4 overflow-y-auto pr-1">
          {turns.map((turn) => (
            <div
              key={turn.id}
              className={`flex gap-3 ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {turn.role === 'assistant' && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#BFDBFE] bg-[var(--color-primary-subtle)] text-[var(--color-primary)]">
                  <Bot className="h-4 w-4" aria-hidden="true" />
                </div>
              )}

              <div
                className={`max-w-[85%] space-y-2.5 rounded-[var(--radius-md)] border p-3.5 text-sm ${
                  turn.role === 'user'
                    ? 'border-[#BFDBFE] bg-[var(--color-primary-subtle)] text-[var(--color-fg)]'
                    : 'border-[var(--color-border)] bg-[var(--color-surface-subtle)] text-[var(--color-fg)]'
                }`}
              >
                {turn.role === 'assistant' && (
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-wider">
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#BFDBFE] bg-[var(--color-surface)] px-2 py-0.5 text-[var(--color-primary)]">
                      <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                      {turn.geminiUsed && turn.geminiModel
                        ? `AI Synthesis · ${turn.geminiModel}`
                        : 'AI Assistant Synthesis'}
                    </span>
                    {turn.matchedOpportunities && turn.matchedOpportunities.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[var(--color-success-border)] bg-[var(--color-success-bg)] px-2 py-0.5 text-[var(--color-success-fg)]">
                        <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                        Verified Govt Rules Attached
                      </span>
                    )}
                  </div>
                )}
                <div className="whitespace-pre-line leading-relaxed">{turn.content}</div>

                {onSaveAttribute &&
                  turn.extractedSignals &&
                  Object.keys(turn.extractedSignals).length > 0 &&
                  !savedSignalTurns.has(turn.id) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-primary)] bg-[var(--color-primary-subtle)] px-3 py-2 text-xs">
                      <span className="font-medium text-[var(--color-fg)]">
                        Save detected profile attributes ({Object.keys(turn.extractedSignals).join(', ')}) to your local Vault profile?
                      </span>
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          void (async () => {
                            for (const [k, v] of Object.entries(turn.extractedSignals ?? {})) {
                              const spec = PROFILE_ATTRIBUTE_CATALOG.find((c) => c.key === k);
                              await onSaveAttribute(
                                k,
                                spec?.label ?? k,
                                v,
                                spec?.category ?? 'demographics',
                                spec?.sensitivity ?? 'public_predicate',
                              );
                            }
                            setSavedSignalTurns((prev) => new Set(prev).add(turn.id));
                          })();
                        }}
                      >
                        Save Detected Details
                      </Button>
                    </div>
                  )}

                {turn.matchedOpportunities && turn.matchedOpportunities.length > 0 && (
                  <div className="space-y-2 border-t border-[var(--color-border)] pt-2.5">
                    {turn.matchedOpportunities.map((m) => (
                      <div
                        key={m.opportunity.id}
                        className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--color-fg)]">
                            {m.opportunity.title}
                          </span>
                          <StatusBadge
                            tone={
                              m.eligibilityStatus === 'eligible'
                                ? 'success'
                                : m.eligibilityStatus === 'not_eligible'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {m.eligibilityLabel ??
                              (m.eligibilityStatus === 'eligible'
                                ? 'Eligible'
                                : m.eligibilityStatus === 'possibly_eligible'
                                  ? 'Possibly eligible'
                                  : m.eligibilityStatus === 'more_information_required'
                                    ? 'More information required'
                                    : 'Not eligible')}
                          </StatusBadge>
                        </div>
                        <p className="mt-1 text-[var(--color-fg-muted)]">
                          {m.opportunity.benefitAmountText ?? m.opportunity.benefitSummary}
                        </p>
                        {m.eligibilityReasons.length > 0 && (
                          <p className="mt-1 text-[var(--color-fg)]">
                            {m.eligibilityReasons.slice(0, 2).join(' • ')}
                          </p>
                        )}
                        {m.missingDocumentTypes.length > 0 && (
                          <p className="mt-1 text-[var(--color-warning-fg)]">
                            Missing docs: {m.missingDocumentTypes.join(', ')}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => onOpenDetail(m.opportunity.id)}
                          >
                            View Details
                          </Button>
                          {onPrepareApplication && m.eligibilityStatus !== 'not_eligible' && (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={() => onPrepareApplication(m.opportunity)}
                            >
                              Prepare Application
                            </Button>
                          )}
                          {isSafeHttpUrl(m.opportunity.applicationUrl ?? m.opportunity.sourceUrl) && (
                            <a
                              href={m.opportunity.applicationUrl ?? m.opportunity.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--color-primary)] hover:underline"
                            >
                              Official Portal
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {onSaveAttribute &&
                  turn.guidedQuestions &&
                  turn.guidedQuestions.length > 0 && (
                    <div className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-3 text-xs">
                      <p className="font-semibold text-[var(--color-primary)]">
                        Guided Profile Intake (Answer here to refine results)
                      </p>
                      {turn.guidedQuestions.map((q) => {
                        const draftVal = guidedDrafts[`${turn.id}_${q.key}`] ?? '';
                        const submitGuidedAnswer = async (val: AttributeValue) => {
                          const spec = PROFILE_ATTRIBUTE_CATALOG.find((c) => c.key === q.key);
                          await onSaveAttribute(
                            q.key,
                            spec?.label ?? q.label,
                            val,
                            spec?.category ?? 'demographics',
                            spec?.sensitivity ?? 'public_predicate',
                          );
                          await handleSend(`Updated ${q.label}: ${String(val)} — recheck my scholarship eligibility`);
                        };

                        return (
                          <div key={q.key} className="space-y-1.5">
                            <p className="font-medium text-[var(--color-fg)]">{q.question}</p>
                            {q.valueType === 'boolean' ? (
                              <div className="flex gap-2">
                                <Button size="sm" variant="primary" onClick={() => void submitGuidedAnswer(true)}>
                                  Yes
                                </Button>
                                <Button size="sm" variant="secondary" onClick={() => void submitGuidedAnswer(false)}>
                                  No
                                </Button>
                              </div>
                            ) : q.options && q.options.length > 0 ? (
                              <div className="flex flex-wrap gap-2">
                                <select
                                  aria-label={q.label}
                                  value={draftVal}
                                  onChange={(e) =>
                                    setGuidedDrafts((prev) => ({
                                      ...prev,
                                      [`${turn.id}_${q.key}`]: e.target.value,
                                    }))
                                  }
                                  className="min-h-[34px] rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
                                >
                                  <option value="">Select {q.label}</option>
                                  {q.options.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  disabled={!draftVal}
                                  onClick={() => void submitGuidedAnswer(draftVal)}
                                >
                                  Save &amp; Recheck
                                </Button>
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                <input
                                  type={q.valueType === 'number' ? 'number' : 'text'}
                                  aria-label={q.label}
                                  placeholder={q.placeholder}
                                  value={draftVal}
                                  onChange={(e) =>
                                    setGuidedDrafts((prev) => ({
                                      ...prev,
                                      [`${turn.id}_${q.key}`]: e.target.value,
                                    }))
                                  }
                                  className="min-h-[34px] rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1 text-xs text-[var(--color-fg)]"
                                />
                                <Button
                                  size="sm"
                                  variant="primary"
                                  disabled={!draftVal.trim()}
                                  onClick={() =>
                                    void submitGuidedAnswer(
                                      q.valueType === 'number' ? Number(draftVal) : draftVal.trim(),
                                    )
                                  }
                                >
                                  Save &amp; Recheck
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                {turn.missingProfilePromptFields && turn.missingProfilePromptFields.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] px-3 py-2 text-xs text-[var(--color-warning-fg)]">
                    <span>
                      Missing profile details: {turn.missingProfilePromptFields.join(', ')}
                    </span>
                    <Button size="sm" variant="secondary" onClick={onNavigateProfile}>
                      Update Student Profile
                    </Button>
                  </div>
                )}

                {turn.role === 'assistant' && ttsSupported && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (speakingTurnId === turn.id) {
                          stopSpeaking();
                          setSpeakingTurnId(null);
                        } else {
                          setSpeakingTurnId(turn.id);
                          speakText(turn.content, locale);
                        }
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--color-fg-muted)] hover:text-[var(--color-primary)]"
                    >
                      {speakingTurnId === turn.id ? (
                        <>
                          <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                          Stop audio
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Listen
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {turn.role === 'user' && (
                <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface-subtle)] text-[var(--color-fg)]">
                  <User className="h-4 w-4" aria-hidden="true" />
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Input Row */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="flex flex-wrap items-center gap-2 border-t border-[var(--color-border)] pt-3"
        >
          <input
            type="text"
            aria-label="Ask ANANTA AI about scholarships, eligibility, documents, or NSP steps"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={
              locale === 'ta'
                ? 'உதவித்தொகை, தகுதி அல்லது NSP விவரங்களைக் கேளுங்கள்…'
                : 'Ask about eligible scholarships, documents needed, or NSP OTR login steps…'
            }
            className="min-h-[42px] min-w-52 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
          />
          {voiceSupported && (
            <Button
              type="button"
              variant={listening ? 'danger' : 'secondary'}
              onClick={handleVoiceToggle}
              aria-label="Voice input"
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </Button>
          )}
          <Button type="submit" variant="primary" disabled={sending || !inputText.trim()}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {sending ? 'Thinking…' : 'Send'}
          </Button>
        </form>
      </section>
    </div>
  );
}
