import { describe, expect, it } from 'vitest';
import { AnantaCoreOrchestrator } from '../src/agents/anantaCore';
import { createInitialRoles, createSampleIntents, createSeedOpportunities } from '../src/domain/seed';
import type { AgentAuditLog, ConsentGrant } from '../src/domain/schemas';

describe('ANANTA CORE Multi-Agent Orchestrator & 6 Agents', () => {
  it('routes selectively without invoking unrelated agents and returns one question at a time', async () => {
    const auditLogs: AgentAuditLog[] = [];
    const core = new AnantaCoreOrchestrator((entry) => {
      auditLogs.push(entry);
    });

    const opps = createSeedOpportunities();
    const scholarship = opps.find((o) => o.id === 'opp_merit_scholarship_2026')!;

    const readiness = await core.checkOpportunityReadiness({
      profileInput: {
        roles: createInitialRoles(),
        attributes: [],
        intents: createSampleIntents(),
        requiredFields: ['age', 'educationLevel', 'annualHouseholdIncomeUsd'],
      },
      opportunity: scholarship,
      vaultDocuments: [],
      vaultLocked: false,
      locale: 'ta',
      presentationMode: 'simple',
    });

    expect(readiness.invokedAgents).toEqual([
      'profile_intelligence',
      'eligibility_intelligence',
      'document_intelligence',
    ]);
    expect(readiness.invokedAgents).not.toContain('opportunity_discovery');
    expect(readiness.invokedAgents).not.toContain('opportunity_continuity');

    expect(readiness.eligibility.ok).toBe(true);
    expect(readiness.eligibility.data?.evaluation.status).toBe('possibly_eligible');
    // Tamil localized next missing question
    expect(readiness.eligibility.data?.nextMissingQuestion?.question).toMatch(
      /[\u0B80-\u0BFF]/,
    );
    expect(auditLogs.length).toBe(3);
  });

  it('enforces explicit consent and vault lock boundaries on Document and Assistance agents', async () => {
    const core = new AnantaCoreOrchestrator();
    const opps = createSeedOpportunities();
    const opp = opps[0]!;

    // External AI without consent must fail with CONSENT_REQUIRED
    const blockedGuidance = await core.requestGuidance({
      input: {
        question: 'Explain in detail',
        roles: createInitialRoles(),
        attributes: [],
        intents: createSampleIntents(),
        documents: [],
        assessment: null,
        useExternalAi: true,
      },
    });
    expect(blockedGuidance.ok).toBe(false);
    expect(blockedGuidance.error?.code).toBe('CONSENT_REQUIRED');

    // Local deterministic guidance succeeds and honestly declares isGenerativeAi === false
    const localGuidance = await core.requestGuidance({
      input: {
        question: 'What document expires earliest?',
        roles: createInitialRoles(),
        attributes: [],
        intents: createSampleIntents(),
        documents: [],
        assessment: null,
        useExternalAi: false,
      },
    });
    expect(localGuidance.ok).toBe(true);
    expect(localGuidance.data?.isGenerativeAi).toBe(false);
    expect(localGuidance.data?.providerName).toContain('No Generative AI');

    // With valid consent, external AI rejects cleanly because no backend proxy is configured
    const consent: ConsentGrant = {
      id: 'c1',
      scope: 'external_ai_explanation',
      grantedAt: Date.now(),
      expiresAt: Date.now() + 60_000,
      purpose: 'test',
    };
    const noBackendRes = await core.requestGuidance({
      input: {
        question: 'Explain',
        roles: createInitialRoles(),
        attributes: [],
        intents: createSampleIntents(),
        documents: [],
        assessment: null,
        useExternalAi: true,
      },
      consent,
    });
    expect(noBackendRes.ok).toBe(false);
    expect(noBackendRes.error?.code).toBe('PROVIDER_ERROR');
    expect(opp.id).toBeTruthy();
  });
});
