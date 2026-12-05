import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Shield, Sparkles, X } from 'lucide-react';
import { AnantaCoreOrchestrator } from '../agents/anantaCore';
import type {
  DocumentIndexRecord,
  LocaleCode,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import type { GuidanceResponse } from '../engine/aiAdapter';
import { isSafeHttpUrl, type OpportunityAssessment } from '../engine/continuity';
import { StatusBadge } from './primitives/StatusBadge';

interface GuidanceDrawerProps {
  open: boolean;
  onClose: () => void;
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  documents: DocumentIndexRecord[];
  assessment: OpportunityAssessment | null;
  locale: LocaleCode;
  presentationMode: 'simple' | 'detailed';
  vaultLocked: boolean;
}

const guidanceOrchestrator = new AnantaCoreOrchestrator();

export function GuidanceDrawer({
  open,
  onClose,
  roles,
  attributes,
  intents,
  documents,
  assessment,
  locale,
  presentationMode,
  vaultLocked,
}: GuidanceDrawerProps) {
  const [question, setQuestion] = useState('');
  const [response, setResponse] = useState<GuidanceResponse | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (vaultLocked) {
      setResponse(null);
    }
  }, [vaultLocked]);

  useEffect(() => {
    if (open) {
      openerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      closeBtnRef.current?.focus();
    } else if (openerRef.current) {
      openerRef.current.focus();
      openerRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
        const focusables = [closeBtnRef.current, inputRef.current].filter(
          (el): el is HTMLButtonElement | HTMLInputElement => Boolean(el),
        );
        if (focusables.length < 2) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void guidanceOrchestrator
      .requestGuidance({
        input: {
          question,
          roles,
          attributes,
          intents,
          documents,
          assessment,
        },
        locale,
        presentationMode,
      })
      .then((res) => {
        if (active && res.ok && res.data) {
          setResponse(res.data);
        }
      });
    return () => {
      active = false;
    };
  }, [
    open,
    assessment,
    roles,
    attributes,
    intents,
    documents,
    question,
    locale,
    presentationMode,
  ]);

  if (!open) return null;

  const safeUrl =
    assessment && isSafeHttpUrl(assessment.opportunity.sourceUrl)
      ? assessment.opportunity.sourceUrl
      : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[var(--color-scrim)]"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="guidance-drawer-title"
        className="flex h-full w-full max-w-lg flex-col border-l border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-drawer)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-4">
          <div>
            <h2
              id="guidance-drawer-title"
              className="flex items-center gap-2 text-lg font-semibold text-[var(--color-fg)]"
            >
              <Sparkles
                className="h-5 w-5 text-[var(--color-primary)]"
                aria-hidden="true"
              />
              Application Assistance (Agent 5)
            </h2>
            <p className="mt-0.5 text-xs text-[var(--color-fg-muted)]">
              {response?.providerName ?? 'Offline Deterministic Logic — No Generative AI'}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close guidance drawer"
            className="min-h-[44px] min-w-[44px] sm:min-h-[36px] sm:min-w-[36px] inline-flex cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-fg-muted)] hover:bg-[var(--color-surface-subtle)] hover:text-[var(--color-fg)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-4 overflow-y-auto pr-1">
          {response && (
            <>
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold text-[var(--color-fg)]">
                    {response.headline}
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {!response.isGenerativeAi && (
                      <StatusBadge tone="neutral">Deterministic</StatusBadge>
                    )}
                    {response.isSampleFixture && (
                      <StatusBadge tone="neutral">Sample Fixture</StatusBadge>
                    )}
                  </div>
                </div>
                {response.cautionNote && (
                  <p className="mt-1.5 text-xs text-[var(--color-warning-fg)]">
                    {response.cautionNote}
                  </p>
                )}
              </div>

              {response.answer && (
                <div
                  role="status"
                  className="rounded-[var(--radius-md)] border border-[var(--color-primary)] bg-[var(--color-primary-subtle)] p-4 text-sm text-[var(--color-fg)]"
                >
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-[var(--color-primary)]">
                    Local Deterministic Answer
                  </p>
                  <p>{response.answer}</p>
                </div>
              )}

              <div>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-fg-muted)]">
                  Grounded Action Checklist (Read-Only — You Submit Externally)
                </h4>
                <ol className="space-y-2">
                  {response.steps.map((step, index) => (
                    <li
                      key={`${index}-${step.slice(0, 16)}`}
                      className="flex gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-sm text-[var(--color-fg)]"
                    >
                      <span className="tabular-nums flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-primary-subtle)] text-xs font-semibold text-[var(--color-primary)]">
                        {index + 1}
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              {response.sourceCitation && (
                <div className="wrap-anywhere flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-fg-muted)]">
                  <ExternalLink
                    className="h-3.5 w-3.5 shrink-0 text-[var(--color-primary)]"
                    aria-hidden="true"
                  />
                  {safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--color-primary)] hover:underline"
                    >
                      {response.sourceCitation}
                    </a>
                  ) : (
                    <span>{response.sourceCitation}</span>
                  )}
                </div>
              )}

              <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3">
                <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--color-accent)]">
                  <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Zero PII Leaked — Redacted Fields:{' '}
                  <span className="tabular-nums">
                    {response.minimizedContext.redactedAttributeKeys.length}
                  </span>
                </p>
              </div>
            </>
          )}
        </div>

        <div className="mt-4 border-t border-[var(--color-border)] pt-4">
          <label
            htmlFor="guidance-question-input"
            className="mb-1.5 block text-xs font-medium text-[var(--color-fg)]"
          >
            Ask a local continuity question (expiry, missing docs, deadline, eligibility)
          </label>
          <input
            ref={inputRef}
            id="guidance-question-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. What document expires earliest?"
            className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
          />
        </div>
      </aside>
    </div>
  );
}
