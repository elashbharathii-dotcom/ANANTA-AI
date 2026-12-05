import { useMemo, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  ExternalLink,
  Scale,
  Send,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import {
  compareScholarshipsWithGemini,
  fetchGeminiUsageSummary,
  sendUnifiedGeminiAssist,
  type Stage6AgentHint,
  type Stage6ComparisonRow,
  type Stage6ContextModule,
  type Stage6GeminiUsageSummary,
} from '../agents/remoteCatalogClient';
import type { LocaleCode } from '../domain/schemas';
import type { OpportunityAssessment } from '../engine/continuity';

interface UnifiedGeminiAssistantDrawerProps {
  activeTab: string;
  locale: LocaleCode;
  assessments: OpportunityAssessment[];
  syncSubjectId: string;
  authToken: string | null;
  activeOpportunityId?: string;
  onOpenDetail: (opportunityId: string) => void;
}

const CONTEXT_STARTERS: Record<Stage6ContextModule, string[]> = {
  discover: [
    'Find verified Central Government & State scholarships for me',
    'Show verified private CSR scholarships like Reliance, Tata, or FFE',
    'Which verified deadlines are closing soon or upcoming?',
  ],
  dashboard: [
    'Summarize my top personalized scholarship matches',
    'Guide my next student onboarding step',
    'Check my eligibility readiness and unconfirmed cycles',
  ],
  vault: [
    'Audit my document readiness checklist against mandatory schemes',
    'Which income & community certificates do NSP/State portals accept?',
  ],
  tracker: [
    'Review my application preparation steps before submission',
    'Monitor confirmed deadlines vs rolling portal intakes',
  ],
  onboarding: [
    'Help me complete missing onboarding details cleanly',
    'Explain why income and domicile affect eligibility',
  ],
};

const AGENT_OPTIONS: Array<{ id: Stage6AgentHint | 'auto'; label: string }> = [
  { id: 'auto', label: 'Auto Agent' },
  { id: 'scholarship_research', label: 'Research' },
  { id: 'government_scheme', label: 'Govt Schemes' },
  { id: 'private_scholarship', label: 'Private CSR' },
  { id: 'eligibility_explanation', label: 'Eligibility' },
  { id: 'student_guidance', label: 'Guidance' },
  { id: 'document_analysis', label: 'Documents' },
  { id: 'application_preparation', label: 'App Prep' },
  { id: 'deadline_monitoring', label: 'Deadlines' },
];

export function UnifiedGeminiAssistantDrawer({
  activeTab,
  locale,
  assessments,
  syncSubjectId,
  authToken,
  activeOpportunityId,
  onOpenDetail,
}: UnifiedGeminiAssistantDrawerProps) {
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState<'en' | 'ta'>(locale === 'ta' ? 'ta' : 'en');
  const [agentHint, setAgentHint] = useState<Stage6AgentHint | 'auto'>('auto');
  const [prompt, setPrompt] = useState('');
  const [aiConsentGranted, setAiConsentGranted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [replyText, setReplyText] = useState<string | null>(null);
  const [activeAgentUsed, setActiveAgentUsed] = useState<string | null>(null);
  const [geminiUsed, setGeminiUsed] = useState(false);
  const [guardBlocked, setGuardBlocked] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparisonRows, setComparisonRows] = useState<Stage6ComparisonRow[]>([]);
  const [usage, setUsage] = useState<Stage6GeminiUsageSummary | null>(null);

  const contextModule: Stage6ContextModule = useMemo(() => {
    if (activeTab === 'vault') return 'vault';
    if (activeTab === 'hub' || activeTab === 'tracker') return 'tracker';
    if (activeTab === 'roles') return 'onboarding';
    if (activeTab === 'dashboard') return 'dashboard';
    return 'discover';
  }, [activeTab]);

  const comparableItems = useMemo(
    () => assessments.filter((a) => !a.opportunity.isSampleFixture).slice(0, 12),
    [assessments],
  );

  const handleOpenDrawer = () => {
    setOpen(true);
    void fetchGeminiUsageSummary().then((u) => {
      if (u) setUsage(u);
    });
  };

  const handleSend = async (customText?: string) => {
    const message = (customText ?? prompt).trim();
    if (!message || loading) return;
    setLoading(true);
    setGuardBlocked(false);
    try {
      const res = await sendUnifiedGeminiAssist({
        message,
        workspaceContext: contextModule,
        agentHint: agentHint === 'auto' ? undefined : agentHint,
        opportunityId: activeOpportunityId ?? comparableItems[0]?.opportunity.id,
        syncSubjectId,
        language,
        aiConsentGranted,
        token: authToken,
      });
      if (res.ok) {
        setReplyText(res.reply ?? 'Completed.');
        setActiveAgentUsed(res.agent ?? null);
        setGeminiUsed(Boolean(res.geminiUsed));
        setGuardBlocked(Boolean(res.blockedByGuardrail));
      } else {
        setReplyText(res.error ?? 'Assistant could not complete request.');
      }
      if (!customText) setPrompt('');
      void fetchGeminiUsageSummary().then((u) => {
        if (u) setUsage(u);
      });
    } finally {
      setLoading(false);
    }
  };

  const handleToggleCompare = (oppId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(oppId)) return prev.filter((id) => id !== oppId);
      if (prev.length >= 2) return [prev[1]!, oppId];
      return [...prev, oppId];
    });
  };

  const handleRunCompare = async () => {
    if (compareIds.length < 2 || loading) return;
    setLoading(true);
    try {
      const res = await compareScholarshipsWithGemini({
        opportunityIds: compareIds,
        language,
        aiConsentGranted,
        token: authToken,
      });
      if (res.ok) {
        setReplyText(res.summary ?? 'Comparison complete.');
        setActiveAgentUsed('student_guidance');
        setGeminiUsed(Boolean(res.geminiUsed));
        setComparisonRows(res.comparison ?? []);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {/* Persistent Context-Aware Launcher across Discover, Dashboard, Vault & Tracker */}
      <button
        type="button"
        onClick={handleOpenDrawer}
        aria-label="Open Unified Gemini Assistant"
        className="fixed right-5 bottom-20 z-40 inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/40 bg-gradient-to-r from-[#2563EB] to-[#1D4ED8] px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:brightness-105 lg:bottom-6"
      >
        <Sparkles className="h-4 w-4 text-[#5EEAD4]" aria-hidden="true" />
        <span>Ask Gemini AI ({contextModule})</span>
      </button>

      {open && (
        <aside
          aria-label="Unified Gemini Intelligence Assistant"
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-slate-200 bg-white/95 shadow-2xl backdrop-blur-xl"
        >
          <header className="flex items-center justify-between border-b border-slate-200 bg-gradient-to-r from-[#F0F6FF] to-white px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-white">
                <Bot className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-[#101D3A]">
                  ANANTA Gemini Intelligence
                </h2>
                <p className="text-[11px] text-[#5C6E8E] capitalize">
                  Active Workspace: {contextModule} • Deterministic Rules First
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close Unified Gemini Assistant"
              className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
            {/* Consent, Language & Usage Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2">
              <label className="flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={aiConsentGranted}
                  onChange={(e) => setAiConsentGranted(e.target.checked)}
                  className="accent-[#2563EB]"
                />
                <span>Gemini Synthesis Consent</span>
              </label>
              <div className="flex items-center gap-1">
                {(['en', 'ta'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguage(lang)}
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      language === lang
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-white text-slate-600'
                    }`}
                  >
                    {lang === 'en' ? 'EN' : 'தமிழ்'}
                  </button>
                ))}
              </div>
            </div>

            {usage && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-100 bg-blue-50/60 px-3 py-1.5 text-[11px] text-[#1E3A8A]">
                <span>Model: {usage.model}</span>
                <span>Calls: {usage.totalRequests} • Avg {usage.averageLatencyMs}ms</span>
              </div>
            )}

            {/* 8 Specialized Agent Selector */}
            <div>
              <p className="mb-1.5 text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Specialized Agents (8)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {AGENT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAgentHint(opt.id)}
                    className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      agentHint === opt.id
                        ? 'border-[#2563EB] bg-[#2563EB] text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Context-Aware Starter Prompts */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold tracking-wider text-slate-400 uppercase">
                Quick Actions for {contextModule}
              </p>
              {CONTEXT_STARTERS[contextModule].map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void handleSend(starter)}
                  className="block w-full cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/40"
                >
                  {starter}
                </button>
              ))}
            </div>

            {/* Response Display */}
            {replyText && (
              <div
                role="status"
                className={`rounded-2xl border p-3.5 ${
                  guardBlocked
                    ? 'border-red-200 bg-red-50 text-red-900'
                    : 'border-blue-200 bg-[#F4F8FF] text-[#101D3A]'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-bold">
                  <span className="flex items-center gap-1 capitalize">
                    {guardBlocked ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                    )}
                    {activeAgentUsed ? activeAgentUsed.replace(/_/g, ' ') : 'ANANTA AI'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {geminiUsed ? 'Gemini Grounded' : 'Deterministic Fallback'}
                  </span>
                </div>
                <p className="leading-relaxed whitespace-pre-line text-xs">{replyText}</p>
              </div>
            )}

            {/* Side-by-Side Verified Scholarship Comparison */}
            {comparableItems.length >= 2 && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1 text-xs font-bold text-[#101D3A]">
                    <Scale className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                    Compare Scholarships (Pick 2)
                  </span>
                  <button
                    type="button"
                    disabled={compareIds.length < 2 || loading}
                    onClick={() => void handleRunCompare()}
                    className="cursor-pointer rounded-lg bg-[#2563EB] px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                  >
                    Compare ({compareIds.length}/2)
                  </button>
                </div>
                <div className="mt-2 max-h-28 space-y-1 overflow-y-auto">
                  {comparableItems.slice(0, 6).map((a) => (
                    <label
                      key={a.opportunity.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg bg-white px-2 py-1 text-[11px] text-slate-700"
                    >
                      <input
                        type="checkbox"
                        checked={compareIds.includes(a.opportunity.id)}
                        onChange={() => handleToggleCompare(a.opportunity.id)}
                        className="accent-[#2563EB]"
                      />
                      <span className="truncate">{a.opportunity.title}</span>
                    </label>
                  ))}
                </div>

                {comparisonRows.length > 0 && (
                  <div className="mt-3 space-y-2 border-t border-slate-200 pt-2">
                    {comparisonRows.map((row) => (
                      <div
                        key={row.opportunityId}
                        className="rounded-xl border border-slate-200 bg-white p-2.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenDetail(row.opportunityId);
                            }}
                            className="cursor-pointer text-left font-bold text-[#1B64FF] hover:underline"
                          >
                            {row.title}
                          </button>
                          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-[#1B64FF]">
                            {row.eligibilityLabel}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-600">{row.benefitText}</p>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                          <span>Missing docs: {row.missingDocumentsCount}</span>
                          <a
                            href={row.officialUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[#2563EB] hover:underline"
                          >
                            Official URL <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="border-t border-slate-200 bg-white p-3"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Ask ANANTA Gemini Assistant"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  language === 'ta'
                    ? 'உதவித்தொகை, தகுதி அல்லது ஆவணங்கள் குறித்து கேளுங்கள்…'
                    : 'Ask about verified schemes, deadlines, docs, or eligibility…'
                }
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !prompt.trim()}
                aria-label="Send Gemini prompt"
                className="inline-flex cursor-pointer items-center justify-center rounded-xl bg-[#2563EB] p-2.5 text-white hover:bg-[#1D4ED8] disabled:opacity-40"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </form>
        </aside>
      )}
    </>
  );
}
