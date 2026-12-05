import { describe, expect, it } from 'vitest';
import {
  analyzeDocumentReadiness,
  canTransitionLifecycle,
  transitionLifecycleStage,
} from '../src/engine/continuity';
import type {
  DocumentIndexRecord,
  OpportunityLifecycle,
  RequiredDocumentSpec,
} from '../src/domain/schemas';

const DAY_MS = 86_400_000;

describe('Continuity Lifecycle & Document Readiness', () => {
  it('flags missing, expired, and stale maxAgeDays documents accurately', () => {
    const now = 1_700_000_000_000;
    const required: RequiredDocumentSpec[] = [
      {
        docType: 'identity_proof',
        label: 'Photo ID',
        mandatory: true,
        maxAgeDays: null,
      },
      {
        docType: 'income_certificate',
        label: 'Income Certificate',
        mandatory: true,
        maxAgeDays: 365,
      },
      {
        docType: 'academic_transcript',
        label: 'Transcript',
        mandatory: true,
        maxAgeDays: null,
      },
    ];

    const docs: DocumentIndexRecord[] = [
      {
        id: 'd1',
        docType: 'identity_proof',
        title: 'National ID',
        mimeType: 'application/pdf',
        byteSize: 1024,
        opfsPath: 'd1.bin',
        encrypted: true,
        ivBase64: 'abc',
        storageBackend: 'opfs-worker',
        issuedAt: now - 500 * DAY_MS,
        expiresAt: null,
        createdAt: now - 10 * DAY_MS,
        updatedAt: now - 10 * DAY_MS,
      },
      {
        id: 'd2',
        docType: 'income_certificate',
        title: 'Old Income Cert',
        mimeType: 'application/pdf',
        byteSize: 1024,
        opfsPath: 'd2.bin',
        encrypted: true,
        ivBase64: 'def',
        storageBackend: 'opfs-worker',
        issuedAt: now - 400 * DAY_MS,
        expiresAt: null,
        createdAt: now - 400 * DAY_MS,
        updatedAt: now - 400 * DAY_MS,
      },
    ];

    const res = analyzeDocumentReadiness(required, docs, now);
    expect(res.ready).toBe(false);
    expect(res.missingMandatoryCount).toBe(1);
    expect(res.expiredMandatoryCount).toBe(1);
    expect(res.items.find((i) => i.spec.docType === 'identity_proof')?.status).toBe(
      'valid',
    );
    expect(
      res.items.find((i) => i.spec.docType === 'income_certificate')?.status,
    ).toBe('expired');
    expect(
      res.items.find((i) => i.spec.docType === 'academic_transcript')?.status,
    ).toBe('missing');
  });

  it('enforces valid lifecycle transitions and sets renewalAt when awarded', () => {
    const lifecycle: OpportunityLifecycle = {
      id: 'lc1',
      opportunityId: 'opp1',
      intentId: 'int1',
      stage: 'ready_to_apply',
      notes: '',
      completedStepIndices: [],
      submittedAt: null,
      renewalAt: null,
      updatedAt: 1000,
    };

    expect(canTransitionLifecycle('ready_to_apply', 'in_progress')).toBe(true);
    expect(canTransitionLifecycle('ready_to_apply', 'awarded_or_active')).toBe(false);

    const progressed = transitionLifecycleStage(lifecycle, 'in_progress', 2000);
    const submitted = transitionLifecycleStage(progressed, 'submitted', 3000);
    expect(submitted.submittedAt).toBe(3000);

    const awarded = transitionLifecycleStage(submitted, 'awarded_or_active', 4000, 365);
    expect(awarded.renewalAt).toBe(4000 + 365 * DAY_MS);

    expect(() =>
      transitionLifecycleStage(lifecycle, 'awarded_or_active', 4000),
    ).toThrow();
  });
});
