import { describe, expect, it } from 'vitest';
import { LocalDeterministicGuidanceAdapter } from '../src/engine/aiAdapter';
import { buildMinimizedAiContext, scrubFreeTextPii } from '../src/engine/privacyGate';
import { createInitialRoles, createSampleIntents } from '../src/domain/seed';
import type { DocumentIndexRecord, ProfileAttribute } from '../src/domain/schemas';

describe('Privacy Minimization Gate & Local Guidance Q&A', () => {
  it('redacts PII-restricted fields, generalizes brackets, and scrubs free-text emails/IDs', () => {
    const roles = createInitialRoles();
    const intents = createSampleIntents();
    intents[0]!.title = 'Contact alice@example.com or 9876543210 for scholarship';

    const attributes: ProfileAttribute[] = [
      {
        key: 'age',
        label: 'Age',
        value: 22,
        category: 'demographics',
        source: 'user_entered',
        sensitivity: 'public_predicate',
        verifiedAt: null,
        expiresAt: null,
        updatedAt: 1000,
      },
      {
        key: 'annualHouseholdIncomeUsd',
        label: 'Income',
        value: 4200,
        category: 'financial',
        source: 'user_entered',
        sensitivity: 'pii_restricted',
        verifiedAt: null,
        expiresAt: null,
        updatedAt: 1000,
      },
    ];

    const scrubbed = scrubFreeTextPii('Email me at bob@test.org ID 123456789012');
    expect(scrubbed.hadRedaction).toBe(true);
    expect(scrubbed.cleaned).not.toContain('bob@test.org');
    expect(scrubbed.cleaned).not.toContain('123456789012');

    const ctx = buildMinimizedAiContext({ roles, attributes, intents });
    expect(ctx.safeAttributes.age).toBe(22);
    expect(ctx.safeAttributes.annualHouseholdIncomeUsd).toBeUndefined();
    expect(ctx.safeAttributes.incomeBracket).toBe('moderate_bracket');
    expect(ctx.redactedAttributeKeys).toContain('annualHouseholdIncomeUsd');
    expect(ctx.scrubbedFreeTextCount).toBe(1);
    expect(ctx.activeIntentTitles[0]).not.toContain('alice@example.com');
  });

  it('answers structured local questions about earliest expiring Vault documents', async () => {
    const adapter = new LocalDeterministicGuidanceAdapter();
    const now = Date.now();
    const docs: DocumentIndexRecord[] = [
      {
        id: 'd1',
        docType: 'income_certificate',
        title: 'FY2026 Income Certificate',
        mimeType: 'text/plain',
        byteSize: 100,
        opfsPath: 'd1.bin',
        encrypted: false,
        ivBase64: null,
        storageBackend: 'memory-fallback',
        issuedAt: now,
        expiresAt: now + 10 * 86_400_000,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'd2',
        docType: 'academic_transcript',
        title: 'Marksheet',
        mimeType: 'text/plain',
        byteSize: 100,
        opfsPath: 'd2.bin',
        encrypted: false,
        ivBase64: null,
        storageBackend: 'memory-fallback',
        issuedAt: now,
        expiresAt: now + 90 * 86_400_000,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const res = await adapter.generateGuidance({
      question: 'What document expires earliest?',
      roles: createInitialRoles(now),
      attributes: [],
      intents: createSampleIntents(now),
      documents: docs,
      assessment: null,
    });

    expect(res.answer).toContain('FY2026 Income Certificate');
  });
});
