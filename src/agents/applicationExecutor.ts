import { apiUrl } from '../config/api';
import type {
  ApplicationDraft,
  ApplicationSubmissionRecord,
  AttributeValue,
  ConsentGrant,
  Opportunity,
} from '../domain/schemas';
import { db, type AnantaDatabase } from '../vault/db';
import { isApplicationConsentValid } from '../vault/vaultService';

export function getOrCreateLocalSyncSubjectId(): string {
  const KEY = 'ananta_sync_subject_uuid';
  if (typeof localStorage !== 'undefined') {
    const existing = localStorage.getItem(KEY);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : '11111111-1111-4111-8111-111111111111';
    localStorage.setItem(KEY, created);
    return created;
  }
  return '11111111-1111-4111-8111-111111111111';
}

export interface ExecuteSubmissionUiInput {
  opportunity: Opportunity;
  draft: ApplicationDraft;
  consent: ConsentGrant | null;
  mappedFields: Record<string, AttributeValue>;
  explicitFinalConfirmation: boolean;
  acceptedDeclarations: boolean;
  cycleLabel?: string;
}

export interface ExecuteSubmissionUiResult {
  submitted: boolean;
  duplicateBlocked?: boolean;
  requiresHumanGate?: 'captcha_or_otp' | 'manual_portal_submission' | null;
  destinationUrl: string;
  message: string;
  record: ApplicationSubmissionRecord;
}

function isUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

export async function confirmAndExecuteScholarshipSubmission(
  input: ExecuteSubmissionUiInput,
  targetDb: AnantaDatabase = db,
): Promise<ExecuteSubmissionUiResult> {
  const {
    opportunity,
    consent,
    mappedFields,
    explicitFinalConfirmation,
    acceptedDeclarations,
    cycleLabel = 'Current Cycle',
  } = input;

  // Demo fixtures and unverified catalogue records must never enter an application workflow.
  // This prevents a sample scholarship card from being mistaken for a real government scheme.
  if (opportunity.isSampleFixture || opportunity.verificationStatus !== 'officially_verified') {
    throw new Error(
      'Application blocked: this opportunity is a sample or has not been officially verified. Use the official source to confirm a live scheme before applying.',
    );
  }

  if (!explicitFinalConfirmation || !acceptedDeclarations) {
    throw new Error(
      'Final submission cancelled: you must explicitly confirm submission and accept scheme declarations.',
    );
  }

  const consentCheck = isApplicationConsentValid(consent, opportunity.id);
  if (!consentCheck.valid) {
    throw new Error(consentCheck.reason ?? 'Consent revoked or expired.');
  }

  // Local duplicate guard across IndexedDB
  const existingLocal = await targetDb.applicationSubmissions
    .where('opportunityId')
    .equals(opportunity.id)
    .toArray();
  const alreadySubmitted = existingLocal.find(
    (s) =>
      s.cycleLabel === cycleLabel &&
      ['submitted', 'institute_verification', 'department_verification', 'approved', 'renewal_due'].includes(
        s.portalStatus,
      ),
  );
  if (alreadySubmitted) {
    return {
      submitted: false,
      duplicateBlocked: true,
      destinationUrl: opportunity.applicationUrl ?? opportunity.sourceUrl,
      message: `Duplicate submission blocked: already submitted for "${cycleLabel}" (Receipt: ${
        alreadySubmitted.receiptReference ?? alreadySubmitted.applicationId
      }).`,
      record: alreadySubmitted,
    };
  }

  const syncSubjectId = getOrCreateLocalSyncSubjectId();
  const idempotencyKey = `${syncSubjectId}_${opportunity.id}_${cycleLabel}`;
  const destinationUrl = opportunity.applicationUrl ?? opportunity.sourceUrl;
  const portalName = opportunity.applicationSchema?.portalName ?? opportunity.provider;
  const schemeId = opportunity.applicationSchema?.schemeCode ?? opportunity.id;
  const now = Date.now();

  // For real PostgreSQL UUID opportunities & backend-connected modes, delegate to backend executor
  if (isUuid(opportunity.id) && typeof fetch === 'function') {
    try {
      const res = await fetch(apiUrl('/api/v1/submissions/execute'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          syncSubjectId,
          opportunityId: opportunity.id,
          cycleLabel,
          explicitFinalConfirmation,
          acceptedDeclarations,
          mappedFields,
        }),
      });
      const json = (await res.json()) as {
        submitted?: boolean;
        duplicateBlocked?: boolean;
        portalStatus?: ApplicationSubmissionRecord['portalStatus'];
        applicationId?: string | null;
        receiptReference?: string | null;
        requiresHumanGate?: 'captcha_or_otp' | 'manual_portal_submission' | null;
        message?: string;
      };

      if (res.status === 409 && json.duplicateBlocked) {
        const rec: ApplicationSubmissionRecord = {
          id: `sub_${opportunity.id}`,
          opportunityId: opportunity.id,
          applicationId: json.applicationId ?? `app_${opportunity.id}`,
          schemeId,
          receiptReference: json.receiptReference ?? null,
          submittedAt: now,
          portalName,
          portalStatus: 'submitted',
          verificationStatus: opportunity.verificationStatus,
          nextActionAt: null,
          renewalAt: null,
          cycleLabel,
          idempotencyKey,
          lastError: null,
          updatedAt: now,
        };
        await targetDb.applicationSubmissions.put(rec);
        return {
          submitted: false,
          duplicateBlocked: true,
          destinationUrl,
          message: json.message ?? 'Duplicate submission blocked by server.',
          record: rec,
        };
      }

      const rec: ApplicationSubmissionRecord = {
        id: `sub_${opportunity.id}`,
        opportunityId: opportunity.id,
        applicationId: json.applicationId ?? `pending_${opportunity.id}`,
        schemeId,
        receiptReference: json.receiptReference ?? null,
        submittedAt: json.submitted ? now : null,
        portalName,
        portalStatus: json.portalStatus ?? (res.ok ? 'awaiting_final_confirmation' : 'submission_failed'),
        verificationStatus: opportunity.verificationStatus,
        nextActionAt: opportunity.deadlineAt,
        renewalAt:
          json.submitted && opportunity.renewalCycleDays
            ? now + opportunity.renewalCycleDays * 86_400_000
            : null,
        cycleLabel,
        idempotencyKey,
        lastError: res.ok ? null : (json.message ?? `HTTP ${res.status}`),
        updatedAt: now,
      };
      await targetDb.applicationSubmissions.put(rec);
      await targetDb.auditLogs.add({
        id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
        action: json.submitted ? 'application.submitted' : 'application.handoff_prepared',
        detail: `${portalName} (${schemeId}): ${json.message ?? rec.portalStatus}`,
      });

      return {
        submitted: Boolean(json.submitted),
        requiresHumanGate: json.requiresHumanGate ?? null,
        destinationUrl,
        message: json.message ?? 'Ready for official portal step.',
        record: rec,
      };
    } catch {
      // Backend unreachable: if Official API was expected, NEVER claim submitted; fail safely
      if (opportunity.integrationMode === 'official_api') {
        const failedRec: ApplicationSubmissionRecord = {
          id: `sub_${opportunity.id}`,
          opportunityId: opportunity.id,
          applicationId: `failed_${opportunity.id}`,
          schemeId,
          receiptReference: null,
          submittedAt: null,
          portalName,
          portalStatus: 'submission_failed',
          verificationStatus: opportunity.verificationStatus,
          nextActionAt: opportunity.deadlineAt,
          renewalAt: null,
          cycleLabel,
          idempotencyKey,
          lastError: 'Backend submission endpoint unreachable — application NOT submitted.',
          updatedAt: now,
        };
        await targetDb.applicationSubmissions.put(failedRec);
        return {
          submitted: false,
          destinationUrl,
          message: 'Backend submission endpoint unreachable — application was NOT submitted.',
          record: failedRec,
        };
      }
    }
  }

  // Category C / Local Guided Official Portal Handoff (honest: awaiting user submission on official portal + receipt)
  const guidedRec: ApplicationSubmissionRecord = {
    id: `sub_${opportunity.id}`,
    opportunityId: opportunity.id,
    applicationId: `guided_${opportunity.id}`,
    schemeId,
    receiptReference: null,
    submittedAt: null,
    portalName,
    portalStatus: 'awaiting_final_confirmation',
    verificationStatus: opportunity.verificationStatus,
    nextActionAt: opportunity.deadlineAt,
    renewalAt: null,
    cycleLabel,
    idempotencyKey,
    lastError: null,
    updatedAt: now,
  };
  await targetDb.applicationSubmissions.put(guidedRec);
  await targetDb.auditLogs.add({
    id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    action: 'application.guided_portal_ready',
    detail: `Guided submission prepared for ${portalName} (${schemeId}). Official receipt required to confirm submission.`,
  });

  return {
    submitted: false,
    requiresHumanGate: 'manual_portal_submission',
    destinationUrl,
    message:
      'Application details verified locally. Open the official portal link to submit directly, then record your official receipt number.',
    record: guidedRec,
  };
}

export async function recordManualOfficialReceipt(
  input: {
    opportunity: Opportunity;
    receiptReference: string;
    cycleLabel?: string;
    submittedAtIso?: string;
  },
  targetDb: AnantaDatabase = db,
): Promise<ApplicationSubmissionRecord> {
  if (input.opportunity.isSampleFixture || input.opportunity.verificationStatus !== 'officially_verified') {
    throw new Error(
      'Receipt blocked: this opportunity is a sample or has not been officially verified.',
    );
  }
  const receipt = input.receiptReference.trim();
  if (receipt.length < 3) {
    throw new Error('Please enter the valid official acknowledgement / receipt number from the portal.');
  }
  const parsedSubMs = input.submittedAtIso ? Date.parse(input.submittedAtIso) : NaN;
  const submittedMs = Number.isFinite(parsedSubMs) ? parsedSubMs : Date.now();
  const now = Date.now();
  const cycleLabel = input.cycleLabel ?? 'Current Cycle';
  const portalName = input.opportunity.applicationSchema?.portalName ?? input.opportunity.provider;
  const schemeId = input.opportunity.applicationSchema?.schemeCode ?? input.opportunity.id;
  const syncSubjectId = getOrCreateLocalSyncSubjectId();

  let serverAppId = `manual_${input.opportunity.id}_${now}`;
  if (isUuid(input.opportunity.id) && typeof fetch === 'function') {
    try {
      const res = await fetch(apiUrl('/api/v1/submissions/record-receipt'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          syncSubjectId,
          opportunityId: input.opportunity.id,
          cycleLabel,
          receiptReference: receipt,
          portalName,
        }),
      });
      if (res.ok) {
        const j = (await res.json()) as { applicationId?: string };
        if (j.applicationId) serverAppId = j.applicationId;
      } else if (res.status === 409) {
        const err = (await res.json()) as { message?: string };
        throw new Error(err.message ?? 'Duplicate submission receipt blocked.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('Duplicate')) throw err;
    }
  }

  const record: ApplicationSubmissionRecord = {
    id: `sub_${input.opportunity.id}`,
    opportunityId: input.opportunity.id,
    applicationId: serverAppId,
    schemeId,
    receiptReference: receipt,
    submittedAt: submittedMs,
    portalName,
    portalStatus: 'submitted',
    verificationStatus: input.opportunity.verificationStatus,
    nextActionAt: now + 14 * 86_400_000,
    renewalAt: input.opportunity.renewalCycleDays
      ? now + input.opportunity.renewalCycleDays * 86_400_000
      : null,
    cycleLabel,
    idempotencyKey: `${syncSubjectId}_${input.opportunity.id}_${cycleLabel}`,
    lastError: null,
    updatedAt: now,
  };

  await targetDb.applicationSubmissions.put(record);
  await targetDb.auditLogs.add({
    id: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    action: 'application.receipt_recorded',
    detail: `Recorded official portal receipt "${receipt}" for ${portalName}.`,
  });

  return record;
}
