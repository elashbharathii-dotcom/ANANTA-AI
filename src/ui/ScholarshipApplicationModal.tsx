import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AnantaCoreOrchestrator } from '../agents/anantaCore';
import {
  confirmAndExecuteScholarshipSubmission,
  getOrCreateLocalSyncSubjectId,
  recordManualOfficialReceipt,
  type ExecuteSubmissionUiResult,
} from '../agents/applicationExecutor';
import {
  assistStage8ApplicationPreparation,
  completeStage8StudentReview,
  recordStage8SubmissionEvidence,
  saveStage8ApplicationDraft,
} from '../agents/remoteCatalogClient';
import { apiUrl } from '../config/api';
import type { PrepareDraftResult } from '../agents/assistanceAgent';
import type {
  AttributeValue,
  ConsentAllowedAction,
  ConsentGrant,
  DocumentIndexRecord,
  DocumentType,
  LocaleCode,
  Opportunity,
  ProfileAttribute,
  UserIntent,
  UserRole,
} from '../domain/schemas';
import { isSafeHttpUrl } from '../engine/continuity';
import { useAccessibleModal } from './hooks/useAccessibleModal';
import {
  grantApplicationConsent,
  isApplicationConsentValid,
  revokeApplicationConsent,
  saveApplicationDraftToVault,
} from '../vault/vaultService';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface ScholarshipApplicationModalProps {
  open: boolean;
  opportunity: Opportunity | null;
  roles: UserRole[];
  attributes: ProfileAttribute[];
  intents: UserIntent[];
  documents: DocumentIndexRecord[];
  consentGrants: ConsentGrant[];
  vaultLocked: boolean;
  vaultKey: CryptoKey | null;
  locale: LocaleCode;
  presentationMode: 'simple' | 'detailed';
  onQuickUploadDocument?: (input: {
    title: string;
    docType: DocumentType;
    mimeType: string;
    bytes: Uint8Array;
    issuedAt: number | null;
    expiresAt: number | null;
  }) => Promise<void>;
  onClose: () => void;
  onSubmissionComplete?: () => void;
}

const orchestrator = new AnantaCoreOrchestrator();

function reportZeroPiiTelemetry(
  opportunityId: string,
  eventType:
    | 'consent_granted'
    | 'consent_revoked'
    | 'draft_prepared'
    | 'final_confirmation_pending',
  integrationMode?: Opportunity['integrationMode'],
) {
  if (!/^[0-9a-f-]{36}$/i.test(opportunityId) || typeof fetch !== 'function') return;
  void fetch(apiUrl('/api/v1/telemetry/events'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      syncSubjectId: getOrCreateLocalSyncSubjectId(),
      opportunityId,
      eventType,
      integrationMode,
    }),
  }).catch(() => {});
}

export function ScholarshipApplicationModal({
  open,
  opportunity,
  roles,
  attributes,
  intents,
  documents,
  consentGrants,
  vaultLocked,
  vaultKey,
  locale,
  presentationMode,
  onQuickUploadDocument,
  onClose,
  onSubmissionComplete,
}: ScholarshipApplicationModalProps) {
  const [step, setStep] = useState<'consent' | 'prepare' | 'confirm' | 'submitted'>('consent');
  const [selectedActions, setSelectedActions] = useState<ConsentAllowedAction[]>([
    'read_profile_fields',
    'access_required_documents',
    'prepare_application_draft',
    'use_authorised_integration',
  ]);
  const [draftResult, setDraftResult] = useState<PrepareDraftResult | null>(null);
  const [userOverrides, setUserOverrides] = useState<Record<string, AttributeValue>>({});
  const [acceptedDeclarations, setAcceptedDeclarations] = useState(false);
  const [finalConfirmChecked, setFinalConfirmChecked] = useState(false);
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [execResult, setExecResult] = useState<ExecuteSubmissionUiResult | null>(null);
  const [receiptInput, setReceiptInput] = useState('');
  const [receiptSaved, setReceiptSaved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [personalStatement, setPersonalStatement] = useState('');
  const [applicationDescription, setApplicationDescription] = useState('');
  const [scholarshipEssayDraft, setScholarshipEssayDraft] = useState('');
  const [sopDraft, setSopDraft] = useState('');
  const [financialNeedDraft, setFinancialNeedDraft] = useState('');
  const [careerGoalsDraft, setCareerGoalsDraft] = useState('');
  const [missingInfoDetected, setMissingInfoDetected] = useState<string[]>([]);
  const [aiPrepLoading, setAiPrepLoading] = useState(false);
  const [aiPrepNotice, setAiPrepNotice] = useState<string | null>(null);
  const [remoteApplicationId, setRemoteApplicationId] = useState<string | null>(null);
  const [studentAccuracyChecked, setStudentAccuracyChecked] = useState(false);
  const [studentPortalSubmittedConfirmed, setStudentPortalSubmittedConfirmed] = useState(false);
  const modalContainerRef = useRef<HTMLDivElement | null>(null);

  useAccessibleModal({
    open,
    onClose,
    containerRef: modalContainerRef,
  });
  const [submissionDateInput, setSubmissionDateInput] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );

  const activeConsent =
    opportunity &&
    consentGrants
      .filter((c) => c.opportunityId === opportunity.id)
      .sort((a, b) => b.grantedAt - a.grantedAt)[0];

  const consentValidity = opportunity
    ? isApplicationConsentValid(activeConsent, opportunity.id)
    : { valid: false };

  useEffect(() => {
    if (!open || !opportunity) return;
    setErrorMsg(null);
    setExecResult(null);
    setReceiptSaved(false);
    setReceiptInput('');
    setAcceptedDeclarations(false);
    setFinalConfirmChecked(false);
    setStudentAccuracyChecked(false);
    setStudentPortalSubmittedConfirmed(false);
    setSubmissionDateInput(new Date().toISOString().slice(0, 10));
    setPersonalStatement('');
    setApplicationDescription('');
    setScholarshipEssayDraft('');
    setSopDraft('');
    setFinancialNeedDraft('');
    setCareerGoalsDraft('');
    setMissingInfoDetected([]);
    setAiPrepNotice(null);
    setRemoteApplicationId(null);
    setStep(consentValidity.valid ? 'prepare' : 'consent');
  }, [open, opportunity?.id]);

  const handleGeminiAssistPreparation = async () => {
    if (!opportunity) return;
    setAiPrepLoading(true);
    setErrorMsg(null);
    try {
      const res = await assistStage8ApplicationPreparation({
        syncSubjectId: getOrCreateLocalSyncSubjectId(),
        opportunityId: opportunity.id,
        language: locale === 'ta' ? 'ta' : 'en',
        aiConsentGranted: Boolean(consentValidity.valid),
        existingAnswers: draftResult?.mappedFields,
      });
      if (res.ok && res.data) {
        setPersonalStatement(res.data.personalStatementDraft);
        setApplicationDescription(res.data.applicationDescriptionDraft);
        if (res.data.scholarshipEssayDraft) setScholarshipEssayDraft(res.data.scholarshipEssayDraft);
        if (res.data.statementOfPurposeDraft) setSopDraft(res.data.statementOfPurposeDraft);
        if (res.data.financialNeedStatement) setFinancialNeedDraft(res.data.financialNeedStatement);
        if (res.data.careerGoalsStatement) setCareerGoalsDraft(res.data.careerGoalsStatement);
        setMissingInfoDetected(res.data.missingInfoDetected);
        setAiPrepNotice(res.data.aiDraftNotice);
        const draftSave = await saveStage8ApplicationDraft({
          syncSubjectId: getOrCreateLocalSyncSubjectId(),
          opportunityId: opportunity.id,
          portalStatus: 'preparing',
          draftPayload: {
            personalStatement: res.data.personalStatementDraft,
            applicationDescription: res.data.applicationDescriptionDraft,
            formAnswers: {
              ...(draftResult?.mappedFields ?? {}),
              ...(res.data.scholarshipEssayDraft ? { scholarshipEssayDraft: res.data.scholarshipEssayDraft } : {}),
              ...(res.data.statementOfPurposeDraft ? { statementOfPurposeDraft: res.data.statementOfPurposeDraft } : {}),
              ...(res.data.financialNeedStatement ? { financialNeedStatement: res.data.financialNeedStatement } : {}),
              ...(res.data.careerGoalsStatement ? { careerGoalsStatement: res.data.careerGoalsStatement } : {}),
            },
            checklistItems: res.data.checklistItems,
            missingInfoDetected: res.data.missingInfoDetected,
          },
          aiAssistanceNotes: { geminiUsed: res.data.geminiUsed, model: res.data.geminiModel },
        });
        if (draftSave.ok && draftSave.applicationId) {
          setRemoteApplicationId(draftSave.applicationId);
        }
      } else {
        const localFallback = `I am applying for ${opportunity.title} offered by ${opportunity.provider}. All submitted academic and eligibility details match my official records.`;
        setPersonalStatement(localFallback);
        setApplicationDescription(`Prepared package for ${opportunity.title} (${opportunity.provider}).`);
        setAiPrepNotice('Draft template prepared locally — review and edit before confirming submission.');
      }
    } finally {
      setAiPrepLoading(false);
    }
  };

  const runDraftPreparation = async (grant: ConsentGrant) => {
    if (!opportunity) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await orchestrator.prepareScholarshipApplication({
        input: {
          opportunity,
          roles,
          attributes,
          intents,
          documents,
          vaultLocked,
          vaultKey,
          userProvidedFields: userOverrides,
        },
        consent: grant,
        locale,
        presentationMode,
      });

      if (!res.ok || !res.data) {
        setErrorMsg(res.error?.message ?? 'Unable to prepare scholarship application draft.');
        return;
      }

      await saveApplicationDraftToVault(res.data.draft);
      setDraftResult(res.data);
      reportZeroPiiTelemetry(
        opportunity.id,
        'draft_prepared',
        opportunity.integrationMode,
      );
      setStep('prepare');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to prepare draft.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (open && opportunity && step === 'prepare' && consentValidity.valid && activeConsent && !draftResult && !busy) {
      void runDraftPreparation(activeConsent);
    }
  }, [open, opportunity?.id, step]);

  if (!open || !opportunity) return null;

  const destinationUrl = opportunity.applicationUrl ?? opportunity.sourceUrl;

  const handleGrantConsentAndPrepare = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const grant = await grantApplicationConsent({
        opportunityId: opportunity.id,
        opportunityTitle: opportunity.title,
        allowedActions: selectedActions,
      });
      reportZeroPiiTelemetry(opportunity.id, 'consent_granted', opportunity.integrationMode);
      await runDraftPreparation(grant);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record consent.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeConsent = async () => {
    if (!activeConsent) return;
    setBusy(true);
    try {
      await revokeApplicationConsent(activeConsent.id, opportunity.id);
      reportZeroPiiTelemetry(opportunity.id, 'consent_revoked', opportunity.integrationMode);
      setDraftResult(null);
      setStep('consent');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProgressDraft = async () => {
    if (!opportunity) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const checklistItems = opportunity.requiredDocuments.map((doc) => ({
        id: doc.docType,
        label: doc.label,
        required: doc.mandatory,
        completed: documents.some(
          (d) =>
            d.docType === doc.docType &&
            (d.expiresAt === null || d.expiresAt > Date.now()),
        ),
      }));
      const saved = await saveStage8ApplicationDraft({
        syncSubjectId: getOrCreateLocalSyncSubjectId(),
        opportunityId: opportunity.id,
        portalStatus: 'in_progress',
        draftPayload: {
          personalStatement: personalStatement || undefined,
          applicationDescription: applicationDescription || undefined,
          formAnswers: {
            ...(draftResult?.mappedFields ?? {}),
            ...(scholarshipEssayDraft ? { scholarshipEssayDraft } : {}),
            ...(sopDraft ? { statementOfPurposeDraft: sopDraft } : {}),
            ...(financialNeedDraft ? { financialNeedStatement: financialNeedDraft } : {}),
            ...(careerGoalsDraft ? { careerGoalsStatement: careerGoalsDraft } : {}),
          },
          checklistItems,
          missingInfoDetected,
        },
      });
      if (saved.ok && saved.applicationId) {
        setRemoteApplicationId(saved.applicationId);
        setAiPrepNotice('Application progress saved to Tracker (Application in progress).');
        onSubmissionComplete?.();
      } else {
        setAiPrepNotice('Draft saved locally in encrypted Vault.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuickDocFile = async (docType: DocumentType, label: string, file: File) => {
    if (!onQuickUploadDocument || !opportunity) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const buffer = await file.arrayBuffer();
      await onQuickUploadDocument({
        title: `${label} (${file.name})`,
        docType,
        mimeType: file.type || 'application/pdf',
        bytes: new Uint8Array(buffer),
        issuedAt: Date.now(),
        expiresAt: null,
      });
      if (activeConsent) {
        await runDraftPreparation(activeConsent);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save document.');
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteSubmission = async () => {
    if (!draftResult || !activeConsent || !opportunity) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      let ensuredAppId = remoteApplicationId;
      if (/^[0-9a-f-]{36}$/i.test(opportunity.id)) {
        if (!ensuredAppId) {
          const saved = await saveStage8ApplicationDraft({
            syncSubjectId: getOrCreateLocalSyncSubjectId(),
            opportunityId: opportunity.id,
            portalStatus: 'ready_for_review',
            draftPayload: {
              personalStatement: personalStatement || undefined,
              applicationDescription: applicationDescription || undefined,
              formAnswers: draftResult.mappedFields,
              missingInfoDetected,
            },
          });
          if (saved.ok && saved.applicationId) {
            ensuredAppId = saved.applicationId;
            setRemoteApplicationId(saved.applicationId);
          }
        }
        if (ensuredAppId) {
          await completeStage8StudentReview({
            applicationId: ensuredAppId,
            studentConfirmedAccuracy: studentAccuracyChecked,
            reviewedPersonalStatement: personalStatement || undefined,
            reviewedApplicationDescription: applicationDescription || undefined,
            reviewedFormAnswers: draftResult.mappedFields,
          }).catch(() => {});
        }
      }
      const res = await confirmAndExecuteScholarshipSubmission({
        opportunity,
        draft: draftResult.draft,
        consent: activeConsent,
        mappedFields: draftResult.mappedFields,
        explicitFinalConfirmation: finalConfirmChecked,
        acceptedDeclarations,
      });
      setExecResult(res);
      setStep('submitted');
      onSubmissionComplete?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Submission execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManualReceipt = async () => {
    if (!studentPortalSubmittedConfirmed) {
      setErrorMsg('Please confirm that you submitted the application personally on the official portal.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const submittedAtIso = submissionDateInput
      ? new Date(`${submissionDateInput}T12:00:00.000Z`).toISOString()
      : new Date().toISOString();
    try {
      await recordManualOfficialReceipt({
        opportunity,
        receiptReference: receiptInput,
        submittedAtIso,
      });
      let targetRemoteAppId = remoteApplicationId;
      if (!targetRemoteAppId && /^[0-9a-f-]{36}$/i.test(opportunity.id)) {
        const draftSave = await saveStage8ApplicationDraft({
          syncSubjectId: getOrCreateLocalSyncSubjectId(),
          opportunityId: opportunity.id,
          portalStatus: 'ready_for_review',
          draftPayload: {
            personalStatement: personalStatement || undefined,
            applicationDescription: applicationDescription || undefined,
            formAnswers: draftResult?.mappedFields ?? {},
          },
        });
        if (draftSave.ok && draftSave.applicationId) {
          targetRemoteAppId = draftSave.applicationId;
          setRemoteApplicationId(draftSave.applicationId);
        }
      }
      if (targetRemoteAppId) {
        await recordStage8SubmissionEvidence({
          applicationId: targetRemoteAppId,
          submissionMethod:
            opportunity.integrationMode === 'official_api'
              ? 'official_api'
              : opportunity.integrationMode === 'authorised_portal'
                ? 'authorized_partner'
                : 'guided_portal',
          evidence: {
            evidenceType: 'student_receipt_reference',
            receiptReference: receiptInput.trim(),
            evidenceUrl: destinationUrl,
            capturedAtIso: submittedAtIso,
            providerName: opportunity.provider,
          },
        });
      }
      setReceiptSaved(true);
      onSubmissionComplete?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save receipt reference.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-scrim)] p-4 backdrop-blur-xs"
    >
      <div
        ref={modalContainerRef}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-border)] pb-3">
          <div>
            <p className="text-xs font-medium text-[var(--color-primary)]">
              Stage 8 Official Application &amp; Submission Assistant
            </p>
            <h2 id="app-modal-title" className="text-base font-semibold text-[var(--color-fg)]">
              {opportunity.title}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--color-fg-muted)]">
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--color-primary-subtle)] px-2 py-0.5 font-medium text-[var(--color-primary)]">
                Channel:{' '}
                {opportunity.integrationMode === 'official_api'
                  ? 'Official API'
                  : opportunity.integrationMode === 'authorised_portal'
                    ? 'Authorized Partner / Guided Portal'
                    : 'Guided Official Portal'}
              </span>
              {opportunity.deadlineAt && (
                <span className="inline-flex items-center gap-1">
                  <Calendar className="h-3 w-3" aria-hidden="true" />
                  Official Deadline: {new Date(opportunity.deadlineAt).toLocaleDateString()}
                </span>
              )}
              {isSafeHttpUrl(destinationUrl) && (
                <a
                  href={destinationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[var(--color-primary)] hover:underline"
                >
                  Official Portal <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close application assistant"
            className="rounded-[var(--radius-sm)] p-1.5 text-[var(--color-fg-muted)] hover:bg-[var(--color-surface-subtle)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Visual 5-phase Stage 8 stepper */}
        <nav aria-label="Application workflow progress" className="mt-3 grid grid-cols-4 gap-1.5 text-[11px]">
          {(
            [
              ['consent', '1. Eligibility & Consent'],
              ['prepare', '2. Prepare & Gemini'],
              ['confirm', '3. Student Review'],
              ['submitted', '4. Submit & Evidence'],
            ] as const
          ).map(([key, label]) => {
            const active = step === key;
            return (
              <div
                key={key}
                className={`rounded-lg border px-2 py-1.5 text-center font-medium ${
                  active
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary-subtle)] text-[var(--color-primary)]'
                    : 'border-[var(--color-border)] bg-[var(--color-bg)] text-[var(--color-fg-muted)]'
                }`}
              >
                {label}
              </div>
            );
          })}
        </nav>

        {vaultLocked && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-xs text-[var(--color-warning-fg)]"
          >
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Your Vault is locked. Unlock your Vault before preparing or submitting applications.</span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-[var(--radius-sm)] border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] p-3 text-xs text-[var(--color-danger-fg)]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Phase 4: Scoped Revocable Consent */}
        {step === 'consent' && (
          <div className="mt-4 space-y-4 text-sm">
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4">
              <p className="flex items-center gap-2 font-medium text-[var(--color-fg)]">
                <ShieldCheck className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
                Authorise ANANTA AI for this specific scholarship
              </p>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
                This consent authorises reading only required profile fields, matching required documents,
                and preparing your application draft. It <strong>never</strong> allows accepting legal declarations
                or submitting an application without your explicit final confirmation. You can revoke this consent anytime.
              </p>
            </div>

            <div className="space-y-2">
              {(
                [
                  ['read_profile_fields', 'Retrieve required profile attributes'],
                  ['access_required_documents', 'Check and reference matching Vault documents'],
                  ['prepare_application_draft', 'Validate & prepare structured application draft'],
                  ['use_authorised_integration', 'Prepare submission via authorised portal/guided workflow'],
                ] as const
              ).map(([key, label]) => {
                const checked = selectedActions.includes(key);
                return (
                  <label key={key} className="flex items-center gap-2.5 text-xs text-[var(--color-fg)]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedActions((prev) =>
                          e.target.checked
                            ? Array.from(new Set([...prev, key]))
                            : prev.filter((item) => item !== key),
                        );
                      }}
                    />
                    <span>{label}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={vaultLocked || selectedActions.length < 3}
                onClick={() => void handleGrantConsentAndPrepare()}
              >
                Grant Consent & Prepare Draft
              </Button>
            </div>
          </div>
        )}

        {/* Phase 5: Draft Mapping & Missing Info Prompt */}
        {step === 'prepare' && draftResult && (
          <div className="mt-4 space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone={draftResult.draft.readyForConfirmation ? 'success' : 'warning'}>
                {draftResult.draft.readyForConfirmation
                  ? 'Draft complete — ready for final review'
                  : 'Action needed — fill missing details or documents'}
              </StatusBadge>
              <Button variant="ghost" size="sm" onClick={() => void handleRevokeConsent()}>
                Revoke Consent & Wipe Draft
              </Button>
            </div>

            {opportunity.requiredDocuments.length > 0 && (
              <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[var(--color-fg)]">
                    Personalized Document Checklist &amp; Completeness Check
                  </p>
                  <span className="text-[11px] text-[var(--color-fg-muted)]">
                    Checks Vault presence only — portal verifies originals
                  </span>
                </div>
                <ul className="mt-2 space-y-2">
                  {opportunity.requiredDocuments.map((reqDoc) => {
                    const matchedVault = documents.find(
                      (d) =>
                        d.docType === reqDoc.docType &&
                        (d.expiresAt === null || d.expiresAt > Date.now()),
                    );
                    return (
                      <li
                        key={reqDoc.docType}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-2"
                      >
                        <div>
                          <span className="font-medium text-[var(--color-fg)]">
                            {reqDoc.label}
                          </span>{' '}
                          <span className="text-[11px] text-[var(--color-fg-muted)]">
                            ({reqDoc.mandatory ? 'Mandatory' : 'Optional'})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge tone={matchedVault ? 'success' : 'warning'}>
                            {matchedVault ? 'Uploaded in Vault' : 'Missing'}
                          </StatusBadge>
                          {!matchedVault && onQuickUploadDocument && !vaultLocked && (
                            <label className="cursor-pointer rounded border border-[var(--color-border-strong)] bg-[var(--color-primary-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-primary)] hover:opacity-90">
                              Upload
                              <input
                                type="file"
                                accept=".pdf,.png,.jpg,.jpeg"
                                className="sr-only"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) void handleQuickDocFile(reqDoc.docType, reqDoc.label, f);
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {opportunity.steps.length > 0 && (
              <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3 text-xs">
                <p className="font-semibold text-[var(--color-fg)]">
                  Step-by-Step Official Application Walkthrough
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--color-fg-muted)]">
                  {opportunity.integrationMode === 'official_api'
                    ? 'Authorized submission API supported after your review.'
                    : 'ANANTA AI prepares your answers & checklist. Final submission happens directly on the official portal — CAPTCHA, OTP, and Aadhaar gates are never bypassed.'}
                </p>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-[var(--color-fg)]">
                  {opportunity.steps.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ol>
              </div>
            )}

            {draftResult.draft.missingDocLabels.length > 0 && (
              <div className="rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-xs text-[var(--color-warning-fg)]">
                Missing / expired documents: {draftResult.draft.missingDocLabels.join(', ')}. Upload them above or in the Vault tab before final submission.
              </div>
            )}

            <div className="space-y-3">
              {draftResult.fieldSummaries.map((f) => {
                const isMissing = f.source === 'missing';
                return (
                  <div
                    key={f.fieldKey}
                    className="rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[var(--color-fg)]">{f.label}</span>
                      <StatusBadge tone={isMissing ? 'warning' : 'neutral'}>
                        {isMissing
                          ? 'Missing — enter below'
                          : f.source === 'profile_vault'
                            ? 'From Profile Vault'
                            : 'Entered'}
                      </StatusBadge>
                    </div>
                    <div className="mt-2">
                      {typeof f.value === 'boolean' || f.fieldKey === 'bankPassbookReady' ? (
                        <select
                          aria-label={f.label}
                          value={
                            userOverrides[f.fieldKey] !== undefined
                              ? String(userOverrides[f.fieldKey])
                              : f.value !== null
                                ? String(f.value)
                                : ''
                          }
                          onChange={(e) =>
                            setUserOverrides((prev) => ({
                              ...prev,
                              [f.fieldKey]: e.target.value === 'true',
                            }))
                          }
                          className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                        >
                          <option value="">Select Yes / No...</option>
                          <option value="true">Yes</option>
                          <option value="false">No</option>
                        </select>
                      ) : (() => {
                        const fieldSpec = opportunity.applicationSchema?.fields.find(
                          (sf) => sf.fieldKey === f.fieldKey,
                        );
                        if (fieldSpec?.options && fieldSpec.options.length > 0) {
                          return (
                            <select
                              aria-label={f.label}
                              value={
                                userOverrides[f.fieldKey] !== undefined
                                  ? String(userOverrides[f.fieldKey])
                                  : f.value !== null
                                    ? String(f.value)
                                    : ''
                              }
                              onChange={(e) =>
                                setUserOverrides((prev) => ({
                                  ...prev,
                                  [f.fieldKey]: e.target.value,
                                }))
                              }
                              className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                            >
                              <option value="">Select {f.label}...</option>
                              {fieldSpec.options.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt.replace(/_/g, ' ')}
                                </option>
                              ))}
                            </select>
                          );
                        }
                        const isNumericField =
                          fieldSpec?.fieldType === 'number' ||
                          f.fieldKey === 'academicScorePercent' ||
                          f.fieldKey === 'annualHouseholdIncomeUsd' ||
                          f.fieldKey === 'annualHouseholdIncomeInr';
                        const isDateField =
                          fieldSpec?.fieldType === 'date' || f.fieldKey === 'dateOfBirth';
                        return (
                          <input
                            aria-label={f.label}
                            type={
                              f.sensitive && !revealSensitive
                                ? 'password'
                                : isDateField
                                  ? 'date'
                                  : isNumericField
                                    ? 'number'
                                    : 'text'
                            }
                            value={
                              userOverrides[f.fieldKey] !== undefined
                                ? String(userOverrides[f.fieldKey])
                                : f.value !== null
                                  ? String(f.value)
                                  : ''
                            }
                            onChange={(e) =>
                              setUserOverrides((prev) => ({
                                ...prev,
                                [f.fieldKey]: isNumericField
                                  ? e.target.value === ''
                                    ? ''
                                    : Number(e.target.value)
                                  : e.target.value,
                              }))
                            }
                            placeholder={`Enter ${f.label} (never guessed by AI)`}
                            className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                          />
                        );
                      })()}
                      {f.validationError && (
                        <p className="mt-1 text-xs text-[var(--color-danger-fg)]">
                          {f.validationError}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-fg)]">
                    <Sparkles className="h-3.5 w-3.5 text-[var(--color-primary)]" aria-hidden="true" />
                    Gemini Application Preparation (Personal Statement &amp; Checklist)
                  </p>
                  <p className="text-[11px] text-[var(--color-fg-muted)]">
                    ANANTA AI drafts a statement and flags missing info. You always review and submit personally — passwords and OTPs are never stored or bypassed.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={aiPrepLoading}
                  onClick={() => void handleGeminiAssistPreparation()}
                >
                  Assist with Gemini
                </Button>
              </div>
              {aiPrepNotice && (
                <p className="rounded bg-[var(--color-primary-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--color-primary)]">
                  {aiPrepNotice}
                </p>
              )}
              {missingInfoDetected.length > 0 && (
                <div className="rounded border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-2.5 text-[11px] text-[var(--color-warning-fg)]">
                  <strong>Missing info detected:</strong> {missingInfoDetected.join(' • ')}
                </div>
              )}
              <div>
                <label htmlFor="stage8-personal-statement" className="mb-1 block text-[11px] font-medium text-[var(--color-fg)]">
                  Personal Statement / Application Narrative (Editable Draft)
                </label>
                <textarea
                  id="stage8-personal-statement"
                  rows={3}
                  value={personalStatement}
                  onChange={(e) => setPersonalStatement(e.target.value)}
                  placeholder="Click 'Assist with Gemini' to draft your personalized statement, or type your own..."
                  className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                />
              </div>
              {applicationDescription && (
                <div>
                  <label htmlFor="stage8-app-description" className="mb-1 block text-[11px] font-medium text-[var(--color-fg)]">
                    Application Summary Description
                  </label>
                  <input
                    id="stage8-app-description"
                    type="text"
                    value={applicationDescription}
                    onChange={(e) => setApplicationDescription(e.target.value)}
                    className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                  />
                </div>
              )}
              {(scholarshipEssayDraft || sopDraft || financialNeedDraft || careerGoalsDraft) && (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {scholarshipEssayDraft && (
                    <div>
                      <label htmlFor="stage8-scholarship-essay" className="mb-1 block text-[11px] font-medium text-[var(--color-fg)]">
                        Scholarship Essay (Editable Draft)
                      </label>
                      <textarea
                        id="stage8-scholarship-essay"
                        rows={2}
                        value={scholarshipEssayDraft}
                        onChange={(e) => setScholarshipEssayDraft(e.target.value)}
                        className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                      />
                    </div>
                  )}
                  {sopDraft && (
                    <div>
                      <label htmlFor="stage8-sop-draft" className="mb-1 block text-[11px] font-medium text-[var(--color-fg)]">
                        Statement of Purpose (Editable Draft)
                      </label>
                      <textarea
                        id="stage8-sop-draft"
                        rows={2}
                        value={sopDraft}
                        onChange={(e) => setSopDraft(e.target.value)}
                        className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                      />
                    </div>
                  )}
                  {financialNeedDraft && (
                    <div>
                      <label htmlFor="stage8-financial-need" className="mb-1 block text-[11px] font-medium text-[var(--color-fg)]">
                        Financial Need Statement (Draft)
                      </label>
                      <textarea
                        id="stage8-financial-need"
                        rows={2}
                        value={financialNeedDraft}
                        onChange={(e) => setFinancialNeedDraft(e.target.value)}
                        className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                      />
                    </div>
                  )}
                  {careerGoalsDraft && (
                    <div>
                      <label htmlFor="stage8-career-goals" className="mb-1 block text-[11px] font-medium text-[var(--color-fg)]">
                        Career Goals Statement (Draft)
                      </label>
                      <textarea
                        id="stage8-career-goals"
                        rows={2}
                        value={careerGoalsDraft}
                        onChange={(e) => setCareerGoalsDraft(e.target.value)}
                        className="w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRevealSensitive((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-[var(--color-primary)] hover:underline"
              >
                {revealSensitive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {revealSensitive ? 'Mask sensitive fields' : 'Show sensitive values'}
              </button>

              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  loading={busy}
                  onClick={() => void handleSaveProgressDraft()}
                >
                  Save Application in Progress
                </Button>
                {activeConsent && (
                  <Button
                    variant="secondary"
                    loading={busy}
                    onClick={() => void runDraftPreparation(activeConsent)}
                  >
                    Re-Validate Draft
                  </Button>
                )}
                <Button
                  variant="primary"
                  disabled={!draftResult.draft.readyForConfirmation}
                  onClick={() => {
                    reportZeroPiiTelemetry(
                      opportunity.id,
                      'final_confirmation_pending',
                      opportunity.integrationMode,
                    );
                    setStep('confirm');
                  }}
                >
                  Review Final Confirmation
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Phase 7: Mandatory Final Confirmation Gate */}
        {step === 'confirm' && draftResult && (
          <div className="mt-4 space-y-4 text-sm">
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4 text-xs">
              <p className="font-semibold text-[var(--color-fg)]">Final Submission Review</p>
              <p className="mt-1 text-[var(--color-fg-muted)]">
                Destination Portal: <strong>{draftResult.reviewSummary.portalName}</strong> ({destinationUrl})
              </p>
              <p className="mt-1 text-[var(--color-fg-muted)]">
                Benefits & Conditions: {opportunity.benefitSummary}
              </p>
              {personalStatement.trim() && (
                <div className="mt-2 rounded bg-[var(--color-bg)] p-2.5">
                  <p className="font-medium text-[var(--color-fg)]">Reviewed Personal Statement</p>
                  <p className="mt-1 whitespace-pre-wrap text-[var(--color-fg-muted)]">
                    {personalStatement}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] p-3 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--color-fg)]">
                <ClipboardCheck className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
                Student Accuracy Review &amp; Security Policy
              </p>
              <label className="flex items-start gap-2 font-medium text-[var(--color-fg)]">
                <input
                  type="checkbox"
                  checked={studentAccuracyChecked}
                  onChange={(e) => setStudentAccuracyChecked(e.target.checked)}
                />
                <span>
                  I have inspected all pre-filled fields, attached documents, and my personal statement and confirmed they are accurate.
                </span>
              </label>
            </div>

            <div className="rounded-[var(--radius-sm)] border border-[var(--color-border)] p-3 text-xs">
              <p className="font-medium text-[var(--color-fg)]">
                Attached Documents (Completeness Checked — Official Verification on Portal)
              </p>
              {draftResult.reviewSummary.attachedDocuments.length === 0 ? (
                <p className="mt-1 text-[var(--color-fg-muted)]">No uploaded documents required/attached.</p>
              ) : (
                <ul className="mt-1 list-disc pl-4 text-[var(--color-fg-muted)]">
                  {draftResult.reviewSummary.attachedDocuments.map((d) => (
                    <li key={d.docId}>
                      <FileCheck2 className="mr-1 inline h-3.5 w-3.5 text-[var(--color-success-fg)]" />
                      {d.title} ({d.docType})
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-3 text-xs text-[var(--color-warning-fg)]">
              <p className="font-semibold">Legal Declarations (Must be confirmed directly by you)</p>
              {draftResult.reviewSummary.declarations.map((decl, i) => (
                <p key={i}>• {decl}</p>
              ))}
              <label className="mt-2 flex items-start gap-2 font-medium text-[var(--color-fg)]">
                <input
                  type="checkbox"
                  checked={acceptedDeclarations}
                  onChange={(e) => setAcceptedDeclarations(e.target.checked)}
                />
                <span>I accept the official scheme declarations above in full truthfulness.</span>
              </label>
              <label className="flex items-start gap-2 font-medium text-[var(--color-fg)]">
                <input
                  type="checkbox"
                  checked={finalConfirmChecked}
                  onChange={(e) => setFinalConfirmChecked(e.target.checked)}
                />
                <span>I explicitly confirm final submission / official portal handoff.</span>
              </label>
            </div>

            <div className="flex justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={() => setStep('prepare')}>
                Back to Draft
              </Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={!acceptedDeclarations || !finalConfirmChecked || !studentAccuracyChecked}
                onClick={() => void handleExecuteSubmission()}
              >
                Confirm &amp; Execute Application Step
              </Button>
            </div>
          </div>
        )}

        {/* Phases 6 & 8: Guided Handoff / API Result & Receipt Persistence */}
        {step === 'submitted' && execResult && (
          <div className="mt-4 space-y-4 text-sm">
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4">
              <p className="flex items-center gap-2 font-semibold text-[var(--color-fg)]">
                <CheckCircle2 className="h-4 w-4 text-[var(--color-primary)]" aria-hidden="true" />
                {execResult.submitted ? 'Submission Confirmed by Portal' : 'Ready on Official Portal'}
              </p>
              <p className="mt-1 text-xs text-[var(--color-fg-muted)]">{execResult.message}</p>
              {execResult.record.receiptReference && (
                <p className="mt-2 text-xs font-medium text-[var(--color-success-fg)]">
                  Receipt Reference: {execResult.record.receiptReference}
                </p>
              )}
            </div>

            {!execResult.submitted && (
              <div className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--color-border)] p-3 text-xs">
                <p className="font-medium text-[var(--color-fg)]">
                  Step-by-step official submission &amp; student confirmation:
                </p>
                <p className="text-[11px] text-[var(--color-fg-muted)]">
                  Complete your login (e.g. 14-digit NSP OTR / FaceAuth / OTP / CAPTCHA) directly on the official portal below. ANANTA AI never submits automatically or bypasses government security checks.
                </p>
                {isSafeHttpUrl(destinationUrl) && (
                  <a
                    href={destinationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-[var(--color-primary)] hover:underline"
                  >
                    Open Official Portal ({opportunity.provider})
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}

                <label className="flex items-start gap-2 rounded bg-[var(--color-surface-subtle)] p-2 font-medium text-[var(--color-fg)]">
                  <input
                    type="checkbox"
                    checked={studentPortalSubmittedConfirmed}
                    onChange={(e) => setStudentPortalSubmittedConfirmed(e.target.checked)}
                  />
                  <span>
                    I confirm I logged into the official portal and completed submission personally (this records &ldquo;Submitted — student confirmed&rdquo;, not independent government API verification).
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex flex-col gap-1 text-[11px] text-[var(--color-fg-muted)]">
                    Submission Date
                    <input
                      type="date"
                      aria-label="Official Portal Submission Date"
                      value={submissionDateInput}
                      onChange={(e) => setSubmissionDateInput(e.target.value)}
                      className="rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2 py-1.5 text-xs text-[var(--color-fg)]"
                    />
                  </label>
                  <label className="min-w-52 flex-1 flex-col gap-1 text-[11px] text-[var(--color-fg-muted)] flex">
                    Official Acknowledgement / Reference Number
                    <input
                      type="text"
                      value={receiptInput}
                      onChange={(e) => setReceiptInput(e.target.value)}
                      placeholder="e.g. NSP-TN-2026-88412"
                      className="rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] px-2.5 py-1.5 text-xs text-[var(--color-fg)]"
                    />
                  </label>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={busy}
                    disabled={
                      receiptSaved ||
                      !studentPortalSubmittedConfirmed ||
                      receiptInput.trim().length < 3
                    }
                    onClick={() => void handleSaveManualReceipt()}
                  >
                    {receiptSaved ? 'Receipt Saved' : 'Record Official Receipt'}
                  </Button>
                </div>

                {receiptSaved && (
                  <p className="rounded border border-[var(--color-success-border)] bg-[var(--color-success-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--color-success-fg)]">
                    Tracker updated to <strong>Submitted — student confirmed</strong> (Ref:{' '}
                    {receiptInput.trim()} on {submissionDateInput}). Official review status remains subject to portal confirmation.
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <Button variant="secondary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
