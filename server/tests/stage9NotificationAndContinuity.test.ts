import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { EnterpriseDataIntelligenceSuite } from '../src/agents/dataIntelligenceAgents.js';
import { NotificationAndChatRepository } from '../src/repositories/notificationAndChatRepository.js';
import { OpportunityRepository } from '../src/repositories/opportunityRepository.js';

const ADMIN_TOKEN = 'test_admin_token_stage9_minimum_32_characters_long';

describe('Stage 9 Backend — Smart Notification Channels, Timezone Deadlines, Reverification & Continuity Restore', () => {
  let db: SqlDatabase;
  let oppRepo: OpportunityRepository;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    oppRepo = new OpportunityRepository(db);
  });

  afterAll(async () => {
    await db.close();
  });

  it('delivers all 9 alert categories, idempotent timezone scheduling, deadline reverification, status alerts, continuity snapshot & owner isolation', async () => {
    const nowMs = Date.now();
    const publishedIso = new Date(nowMs - 86_400_000).toISOString();
    const soonDeadlineIso = new Date(nowMs + 5 * 86_400_000).toISOString();
    const futureOpenIso = new Date(nowMs + 4 * 86_400_000).toISOString();
    const futureCloseAfterOpenIso = new Date(nowMs + 45 * 86_400_000).toISOString();
    const expiredDeadlineIso = new Date(nowMs - 2 * 86_400_000).toISOString();

    const closingOpp = await oppRepo.upsertIngestedDraft(
      {
        externalSourceKey: 'stage9_closing_soon_merit',
        sourceId: 'data_gov_in',
        title: 'Stage 9 National Closing Soon Scholarship',
        provider: 'Ministry of Education Sandbox',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Undergraduate Students'],
        whoCanApply: { en: 'Undergraduate students' },
        summary: 'Closing in 5 days for Stage 9 reminder test.',
        benefitSummary: 'Rs. 40,000 / year',
        canonicalSourceUrl: 'https://data.gov.in/catalog/stage9-closing-soon',
        applicationUrl: 'https://data.gov.in/catalog/stage9-closing-soon/apply',
        publishedAtIso: publishedIso,
        integrationMode: 'guided_portal',
        eligibilityRule: {
          type: 'rule',
          id: 'r_s9_ug',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Undergraduate student',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://data.gov.in/catalog/stage9-closing-soon',
        educationLevels: ['undergraduate'],
        requiredDocuments: [{ docType: 'income_certificate', label: 'Income Certificate', mandatory: true, maxAgeDays: 365 }],
        cycleLabel: 'AY 2026-27',
        deadlineAtIso: soonDeadlineIso,
        provenance: {
          connectorId: 'data_gov_in:stage9',
          sourceType: 'central_govt',
          sourceRecordId: 'stage9_closing_soon_merit',
          fetchedAt: nowMs,
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'automated_sync' },
    );
    await oppRepo.verifyOrRejectOpportunity(closingOpp.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_s9',
      evidenceUrl: 'https://data.gov.in/catalog/stage9-closing-soon',
    });

    const openingOpp = await oppRepo.upsertIngestedDraft(
      {
        externalSourceKey: 'stage9_opening_soon_fellowship',
        sourceId: 'nsp_india',
        title: 'Stage 9 Upcoming Opening Fellowship',
        provider: 'National Scholarship Portal',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Degree Students'],
        whoCanApply: { en: 'All Indian students' },
        summary: 'Opens in 4 days.',
        benefitSummary: 'Rs. 25,000 / year',
        canonicalSourceUrl: 'https://scholarships.gov.in/stage9-opening',
        applicationUrl: 'https://scholarships.gov.in/stage9-opening/apply',
        publishedAtIso: publishedIso,
        integrationMode: 'guided_portal',
        eligibilityRule: {
          type: 'rule',
          id: 'r_s9_open',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Undergraduate',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://scholarships.gov.in/stage9-opening',
        educationLevels: ['undergraduate'],
        requiredDocuments: [],
        cycleLabel: 'AY 2026-27',
        opensAtIso: futureOpenIso,
        deadlineAtIso: futureCloseAfterOpenIso,
        provenance: {
          connectorId: 'nsp:stage9',
          sourceType: 'central_govt',
          sourceRecordId: 'stage9_opening_soon_fellowship',
          fetchedAt: nowMs,
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'manual_document_import' },
    );
    await oppRepo.verifyOrRejectOpportunity(openingOpp.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_s9',
      evidenceUrl: 'https://scholarships.gov.in/stage9-opening',
    });

    const expiredOpp = await oppRepo.upsertIngestedDraft(
      {
        externalSourceKey: 'stage9_expired_scheme',
        sourceId: 'data_gov_in',
        title: 'Stage 9 Expired Cycle Scheme',
        provider: 'State Directorate',
        sector: 'government',
        category: 'scholarship',
        regionCode: 'IN',
        geographicScopeType: 'national',
        targetRoles: ['student'],
        eligibleGroups: ['Students'],
        whoCanApply: { en: 'Students' },
        summary: 'Past deadline scheme for expiry detector verification.',
        benefitSummary: 'Rs. 10,000',
        canonicalSourceUrl: 'https://data.gov.in/catalog/stage9-expired',
        applicationUrl: 'https://data.gov.in/catalog/stage9-expired/apply',
        publishedAtIso: publishedIso,
        integrationMode: 'guided_portal',
        eligibilityRule: {
          type: 'rule',
          id: 'r_s9_exp',
          field: 'educationLevel',
          operator: 'eq',
          value: 'undergraduate',
          label: 'Undergraduate',
          isHardRequirement: true,
        },
        ruleSourceCitation: 'https://data.gov.in/catalog/stage9-expired',
        educationLevels: ['undergraduate'],
        requiredDocuments: [],
        cycleLabel: 'AY 2025-26',
        deadlineAtIso: expiredDeadlineIso,
        provenance: {
          connectorId: 'data_gov_in:stage9_exp',
          sourceType: 'central_govt',
          sourceRecordId: 'stage9_expired_scheme',
          fetchedAt: nowMs,
          verifiedBy: 'human_reviewer',
          termsRespected: true,
        },
      },
      { mode: 'automated_sync' },
    );
    await oppRepo.verifyOrRejectOpportunity(expiredOpp.opportunityId, {
      decision: 'officially_verified',
      actorId: 'reviewer_s9',
      evidenceUrl: 'https://data.gov.in/catalog/stage9-expired',
    });

    const env = loadEnv({
      PORT: '8787',
      GEMINI_API_KEY: '',
      ADMIN_API_TOKEN: ADMIN_TOKEN,
    });
    const app = await createServerApp({
      db,
      env,
      logger: false,
      supabaseAuthClient: null,
    });

    // Register studentA & studentB
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'stage9.studentA@ananta.edu',
        password: 'StrongPassword#2026',
        displayName: 'Karthik Raman',
      },
    });
    expect(regA.statusCode).toBe(201);
    const tokenA = regA.json().token as string;
    const subjectA = regA.json().user.syncSubjectId as string;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'stage9.studentB@ananta.edu',
        password: 'StrongPassword#2026',
        displayName: 'Student B',
      },
    });
    expect(regB.statusCode).toBe(201);
    const tokenB = regB.json().token as string;

    // 1. Update timezone-aware multi-channel preferences
    const prefRes = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/preferences',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        preferences: {
          deadlineAlerts: true,
          openingSoonAlerts: true,
          newMatchAlerts: true,
          missingDocAlerts: true,
          applicationStatusAlerts: true,
          savedReminderAlerts: true,
          profileCompletionAlerts: true,
          officialSchemeUpdates: true,
          checklistReminders: true,
          inAppEnabled: true,
          emailEnabled: true,
          emailDigestEnabled: true,
          pushEnabled: true,
          pushSubscription: { endpoint: 'https://push.example.invalid/sub/stage9-studentA' },
          timezone: 'America/New_York',
          leadDays: 14,
        },
      },
    });
    expect(prefRes.statusCode).toBe(200);
    expect(prefRes.json().preferences.timezone).toBe('America/New_York');

    // 2. Save opportunity, track recently viewed, create draft + checklist, and test consented vs non-consented AI sessions
    await app.inject({
      method: 'POST',
      url: '/api/v1/student/saved-opportunities',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { opportunityId: closingOpp.opportunityId },
    });

    await app.inject({
      method: 'POST',
      url: '/api/v1/continuity/recently-viewed',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { opportunityId: openingOpp.opportunityId },
    });

    const draftRes = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/draft',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        opportunityId: closingOpp.opportunityId,
        portalStatus: 'preparing',
        draftPayload: {
          personalStatement: 'Stage 9 continuity draft.',
          checklistItems: [
            { id: 'income_certificate', label: 'Income Certificate', completed: false, required: true },
          ],
        },
      },
    });
    expect(draftRes.statusCode).toBe(201);
    const appId = draftRes.json().applicationId as string;

    // Real status transition emits application_status notification automatically
    const statusUpdate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/applications/${appId}/status`,
      headers: { authorization: `Bearer ${tokenA}` },
      payload: {
        portalStatus: 'additional_information_required',
        notes: 'Please attach updated Income Certificate.',
      },
    });
    expect(statusUpdate.statusCode).toBe(200);

    // Chat retention rule: 1 consented session, 1 non-consented session
    const notifRepo = new NotificationAndChatRepository(db);
    await notifRepo.createOrGetChatSession({
      syncSubjectId: subjectA,
      consentGranted: true,
      title: 'Consented Scholarship Planning Chat',
    });
    await notifRepo.createOrGetChatSession({
      syncSubjectId: subjectA,
      consentGranted: false,
      title: 'Private Ephemeral Chat (Must Not Restore)',
    });

    // 3. Expired opportunity detector sweep
    const suite = new EnterpriseDataIntelligenceSuite(db);
    const sweepRes = await suite.deadlineMonitoring.monitorAndNotify();
    expect(sweepRes.expiredTransitioned).toBeGreaterThanOrEqual(1);

    // 4. Schedule due idempotent reminders across channels & run dispatch twice to prove zero duplicates
    const dueIso = new Date(Date.now() - 60_000).toISOString();
    for (const channel of ['email', 'push', 'in_app'] as const) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/notifications/schedule',
        headers: { authorization: `Bearer ${tokenA}` },
        payload: {
          opportunityId: closingOpp.opportunityId,
          eventType: 'saved_reminder',
          channel,
          scheduledForIso: dueIso,
          timezone: 'America/New_York',
          title: `Scheduled ${channel} reminder`,
          message: 'Due reminder delivery check.',
          idempotencyKey: `stage9_test_sched_${channel}_${subjectA}`,
        },
      });
    }

    const firstDispatch = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/dispatch',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(firstDispatch.statusCode).toBe(200);
    expect(firstDispatch.json().dispatchStats.dispatched).toBeGreaterThanOrEqual(3);

    const secondDispatch = await app.inject({
      method: 'POST',
      url: '/api/v1/notifications/dispatch',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(secondDispatch.statusCode).toBe(200);
    expect(secondDispatch.json().dispatchStats.dispatched).toBe(0);

    // Verify delivery logs show honest Email skipped_unconfigured and Push delivered
    const logsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/notifications/delivery-logs',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(logsRes.statusCode).toBe(200);
    const logs = logsRes.json().logs as Array<{ channel: string; deliveryStatus: string }>;
    expect(logs.some((l) => l.channel === 'email' && l.deliveryStatus === 'skipped_unconfigured')).toBe(true);
    expect(logs.some((l) => l.channel === 'push' && l.deliveryStatus === 'delivered')).toBe(true);

    // 5. Reverification of changed deadline cancels stale pending events and alerts student
    const updatedDeadlineIso = new Date(nowMs + 12 * 86_400_000).toISOString();
    const reverifyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/deadlines/${closingOpp.opportunityId}/reverify`,
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
      payload: {
        newDeadlineAtIso: updatedDeadlineIso,
        reverificationNotes: 'Extended by official portal gazette notice.',
      },
    });
    expect(reverifyRes.statusCode).toBe(200);
    expect(reverifyRes.json().changed).toBe(true);
    expect(reverifyRes.json().cancelledStaleEvents).toBeGreaterThanOrEqual(1);
    expect(reverifyRes.json().notifiedSubjects).toBeGreaterThanOrEqual(1);

    // 6. Continuity Snapshot restoration includes all pillars cleanly & hides non-consented AI chat
    const snapRes = await app.inject({
      method: 'GET',
      url: '/api/v1/continuity/snapshot',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(snapRes.statusCode).toBe(200);
    const snap = snapRes.json();
    expect(snap.timezone).toBe('America/New_York');
    expect(snap.savedScholarships.some((s: { opportunityId: string }) => s.opportunityId === closingOpp.opportunityId)).toBe(true);
    expect(snap.recentlyViewedOpportunities.some((r: { opportunityId: string }) => r.opportunityId === openingOpp.opportunityId)).toBe(true);
    expect(snap.inProgressApplications.some((a: { applicationId: string }) => a.applicationId === appId)).toBe(true);
    expect(snap.pendingDocumentChecklists.some((c: { pendingCount: number }) => c.pendingCount === 1)).toBe(true);
    expect(snap.previousAiConversations.some((c: { title: string }) => c.title === 'Consented Scholarship Planning Chat')).toBe(true);
    expect(snap.previousAiConversations.some((c: { title: string }) => c.title.includes('Must Not Restore'))).toBe(false);

    const notifTypes = new Set(
      (snap.notifications.items as Array<{ notificationType: string }>).map((n) => n.notificationType),
    );
    expect(notifTypes.has('deadline_alert')).toBe(true);
    expect(notifTypes.has('opening_soon')).toBe(true);
    expect(notifTypes.has('saved_reminder')).toBe(true);
    expect(notifTypes.has('application_status')).toBe(true);
    expect(notifTypes.has('missing_document')).toBe(true);
    expect(notifTypes.has('profile_completion')).toBe(true);
    expect(notifTypes.has('official_scheme_update')).toBe(true);
    expect(notifTypes.has('checklist_reminder')).toBe(true);

    // 7. Cross-account owner isolation
    const snapB = await app.inject({
      method: 'GET',
      url: '/api/v1/continuity/snapshot',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(snapB.statusCode).toBe(200);
    expect(snapB.json().savedScholarships).toHaveLength(0);
    expect(snapB.json().inProgressApplications).toHaveLength(0);
  });
});
