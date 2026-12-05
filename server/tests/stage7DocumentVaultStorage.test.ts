import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServerApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { checkDatabaseHealth, createDatabase, runMigrations, type SqlDatabase } from '../src/db/database.js';
import { seedVerifiedScholarships } from '../src/seed/verifiedScholarships.js';

function createMockPrivateStorageSupabase(): {
  client: SupabaseClient;
  buckets: Map<string, { public: boolean }>;
  storedBlobs: Map<string, Buffer>;
} {
  const buckets = new Map<string, { public: boolean }>();
  const storedBlobs = new Map<string, Buffer>();

  const client = {
    storage: {
      getBucket: async (id: string) => ({
        data: buckets.has(id) ? { id, name: id, public: buckets.get(id)!.public } : null,
        error: buckets.has(id) ? null : { message: 'Not found' },
      }),
      createBucket: async (id: string, opts: { public: boolean }) => {
        buckets.set(id, { public: opts.public });
        return { data: { name: id }, error: null };
      },
      updateBucket: async (id: string, opts: { public: boolean }) => {
        buckets.set(id, { public: opts.public });
        return { data: { name: id }, error: null };
      },
      from: (_bucket: string) => ({
        upload: async (objectPath: string, data: Buffer) => {
          storedBlobs.set(objectPath, data);
          return { data: { path: objectPath }, error: null };
        },
        createSignedUrl: async (objectPath: string, expiresIn: number) => ({
          data: {
            signedUrl: `https://mock-private.supabase.co/storage/v1/object/sign/student-private-documents/${encodeURIComponent(
              objectPath,
            )}?token=signed_${expiresIn}`,
          },
          error: null,
        }),
        remove: async (paths: string[]) => {
          paths.forEach((p) => storedBlobs.delete(p));
          return { data: [], error: null };
        },
      }),
    },
  } as unknown as SupabaseClient;

  return { client, buckets, storedBlobs };
}

describe('Stage 7 — Secure Private Student Document Vault, Malware Scan, Signed URLs & Isolation', () => {
  let db: SqlDatabase;
  let app: Awaited<ReturnType<typeof createServerApp>>;
  let supaApp: Awaited<ReturnType<typeof createServerApp>>;
  let mockStorage: ReturnType<typeof createMockPrivateStorageSupabase>;

  beforeAll(async () => {
    db = await createDatabase();
    await runMigrations(db);
    await seedVerifiedScholarships(db);
    const env = loadEnv({
      AUTH_SECRET: 'test_stage7_vault_secret_32chars_ok',
      ADMIN_API_TOKEN: 'test_stage7_admin_secret_32chars',
      GEMINI_API_KEY: '',
    });
    mockStorage = createMockPrivateStorageSupabase();

    app = await createServerApp({ db, env, supabaseAuthClient: null, logger: false });
    supaApp = await createServerApp({
      db,
      env,
      supabaseClient: mockStorage.client,
      supabaseAuthClient: null,
      logger: false,
    });
  });

  afterAll(async () => {
    await app?.close();
    await supaApp?.close();
    await db?.close();
  });

  it('applies Migration 024 cleanly and enforces private Supabase bucket creation (never public)', async () => {
    const health = await checkDatabaseHealth(db);
    expect(health.migrationsApplied).toBeGreaterThanOrEqual(24);

    const reg = await supaApp.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'supa.vault.student@ananta.test',
        password: 'StrongPassword#2026',
        displayName: 'Vault Cloud Student',
      },
    });
    const auth = reg.json() as { token: string };

    const validTextCert = Buffer.from(
      'Government of Tamil Nadu\nAnnual Family Income Certificate\nAnnual Income Rs. 240000\nYear 2026\n',
      'utf8',
    );
    const upRes = await supaApp.inject({
      method: 'POST',
      url: '/api/v1/documents/vault/upload',
      headers: { authorization: `Bearer ${auth.token}` },
      payload: {
        title: 'Income Certificate FY2026',
        docType: 'income_certificate',
        fileName: 'income_fy26.txt',
        mimeType: 'text/plain',
        base64Content: validTextCert.toString('base64'),
        expiresAtIso: new Date(Date.now() + 15 * 86_400_000).toISOString(),
        consentGranted: true,
        extractWithGemini: true,
      },
    });
    expect(upRes.statusCode).toBe(201);
    const upBody = upRes.json() as {
      document: {
        docId: string;
        storageBackend: string;
        storageBucket: string;
        categoryGroup: string;
        expiryStatus: string;
        userConfirmed: boolean;
        extractionVerifiedByAi: boolean;
      };
      requiresUserConfirmation: boolean;
    };

    expect(upBody.document.storageBackend).toBe('supabase_storage');
    expect(upBody.document.storageBucket).toBe('student-private-documents');
    expect(mockStorage.buckets.get('student-private-documents')?.public).toBe(false);
    expect(mockStorage.storedBlobs.size).toBe(1);
    expect(upBody.document.categoryGroup).toBe('income');
    expect(upBody.document.expiryStatus).toBe('expiring_soon');
    expect(upBody.document.extractionVerifiedByAi).toBe(false);
    expect(upBody.document.userConfirmed).toBe(false);
    expect(upBody.requiresUserConfirmation).toBe(true);
    expect(upRes.json().extractedCandidateFields.annualIncomeInr).toBe(240000);

    // Confirm AI extraction explicitly
    const confirmRes = await supaApp.inject({
      method: 'POST',
      url: `/api/v1/documents/vault/${upBody.document.docId}/confirm`,
      headers: { authorization: `Bearer ${auth.token}` },
      payload: {
        docType: 'income_certificate',
        confirmedFields: { annualIncomeInr: 240000 },
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    expect(confirmRes.json().document.userConfirmed).toBe(true);
    expect(confirmRes.json().document.extractionVerifiedByAi).toBe(false);

    // Issue short-lived signed download URL
    const signRes = await supaApp.inject({
      method: 'POST',
      url: `/api/v1/documents/vault/${upBody.document.docId}/signed-url`,
      headers: { authorization: `Bearer ${auth.token}` },
      payload: { expiresInSeconds: 120 },
    });
    expect(signRes.statusCode).toBe(200);
    expect(signRes.json().signedUrl).toContain('token=signed_120');

    // Delete removes object from private Supabase storage bucket
    const delRes = await supaApp.inject({
      method: 'DELETE',
      url: `/api/v1/documents/vault/${upBody.document.docId}`,
      headers: { authorization: `Bearer ${auth.token}` },
    });
    expect(delRes.statusCode).toBe(200);
    expect(mockStorage.storedBlobs.size).toBe(0);
  });

  it('validates malware/magic bytes, enforces minor guardian safeguards, isolates multi-account access, and handles replacement & checklists', async () => {
    const regA = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'student.vault.a@ananta.test',
        password: 'StrongPassword#2026',
        displayName: 'Vault Student A',
      },
    });
    const authA = regA.json() as { token: string; user: { syncSubjectId: string } };

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'student.vault.b@ananta.test',
        password: 'StrongPassword#2026',
        displayName: 'Vault Student B',
      },
    });
    const authB = regB.json() as { token: string; user: { syncSubjectId: string } };

    // 1. Malware / EICAR signature strictly blocked
    const eicarBuf = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*', 'utf8');
    const malwareRes = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/vault/upload',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        title: 'Malicious File Test',
        docType: 'other',
        fileName: 'bad.txt',
        mimeType: 'text/plain',
        base64Content: eicarBuf.toString('base64'),
        consentGranted: true,
      },
    });
    expect(malwareRes.statusCode).toBe(422);
    expect(malwareRes.json().error).toBe('UNSAFE_DOCUMENT_BLOCKED');

    // Spoofed executable pretending to be PDF blocked
    const mzExe = Buffer.from('MZ\x90\x00not a pdf', 'utf8');
    const exeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/vault/upload',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        title: 'Spoofed EXE',
        docType: 'identity_proof',
        fileName: 'fake.pdf',
        mimeType: 'application/pdf',
        base64Content: mzExe.toString('base64'),
        consentGranted: true,
      },
    });
    expect(exeRes.statusCode).toBe(422);

    // 2. Upload valid PDF for Student A & download via signed token URL
    const validPdfA = Buffer.from('%PDF-1.4\nStudent A Valid Caste Certificate Community SC\n%%EOF', 'utf8');
    const upA = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/vault/upload',
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        title: 'Community Certificate SC',
        docType: 'caste_certificate',
        fileName: 'community_sc.pdf',
        mimeType: 'application/pdf',
        base64Content: validPdfA.toString('base64'),
        consentGranted: true,
      },
    });
    expect(upA.statusCode).toBe(201);
    const docIdA = upA.json().document.docId as string;

    // Issue local signed download token & verify download bytes
    const signA = await app.inject({
      method: 'POST',
      url: `/api/v1/documents/vault/${docIdA}/signed-url`,
      headers: { authorization: `Bearer ${authA.token}` },
      payload: { expiresInSeconds: 120 },
    });
    expect(signA.statusCode).toBe(200);
    const signedUrlA = signA.json().signedUrl as string;

    const dlA = await app.inject({
      method: 'GET',
      url: signedUrlA,
      headers: { authorization: `Bearer ${authA.token}` },
    });
    expect(dlA.statusCode).toBe(200);
    expect(dlA.headers['x-content-type-options']).toBe('nosniff');
    expect(dlA.rawPayload.toString('utf8')).toContain('Student A Valid Caste Certificate');

    // 3. Strict cross-student isolation: Student B cannot list, sign, download, replace, or delete Student A's docs
    const crossList = await app.inject({
      method: 'GET',
      url: `/api/v1/documents/vault?syncSubjectId=${authA.user.syncSubjectId}`,
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(crossList.statusCode).toBe(403);

    const crossDownload = await app.inject({
      method: 'GET',
      url: signedUrlA,
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(crossDownload.statusCode).toBe(403);

    const crossDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/documents/vault/${docIdA}`,
      headers: { authorization: `Bearer ${authB.token}` },
    });
    expect(crossDelete.statusCode).toBe(404);

    // 4. Document Replacement + Checklist + Upload History
    const replacementPdf = Buffer.from('%PDF-1.4\nStudent A Renewed Community Certificate SC\n%%EOF', 'utf8');
    const repRes = await app.inject({
      method: 'POST',
      url: `/api/v1/documents/vault/${docIdA}/replace`,
      headers: { authorization: `Bearer ${authA.token}` },
      payload: {
        title: 'Community Certificate SC (Renewed)',
        docType: 'caste_certificate',
        fileName: 'community_renewed.pdf',
        mimeType: 'application/pdf',
        base64Content: replacementPdf.toString('base64'),
        consentGranted: true,
      },
    });
    expect(repRes.statusCode).toBe(201);

    const histRes = await app.inject({
      method: 'GET',
      url: '/api/v1/documents/vault/history',
      headers: { authorization: `Bearer ${authA.token}` },
    });
    expect(histRes.statusCode).toBe(200);
    const events = (histRes.json().history as Array<{ eventType: string }>).map((h) => h.eventType);
    expect(events).toContain('malware_blocked');
    expect(events).toContain('uploaded');
    expect(events).toContain('downloaded');
    expect(events).toContain('replaced');

    const chkRes = await app.inject({
      method: 'GET',
      url: '/api/v1/documents/checklists',
      headers: { authorization: `Bearer ${authA.token}` },
    });
    expect(chkRes.statusCode).toBe(200);
    expect(chkRes.json().checklists.length).toBeGreaterThan(0);

    // 5. Age-appropriate safeguard: Underage student (< 18) without guardian consent blocked (403)
    const regMinor = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'minor.vault@ananta.test',
        password: 'StrongPassword#2026',
        displayName: 'Minor Vault Scholar',
      },
    });
    const authMinor = regMinor.json() as { token: string };

    await app.inject({
      method: 'POST',
      url: '/api/v1/student/onboarding',
      headers: { authorization: `Bearer ${authMinor.token}` },
      payload: {
        step: 1,
        fullName: 'Minor Vault Scholar',
        dateOfBirth: '2012-06-15',
        guardianConsentGranted: false,
      },
    });

    const minorBlocked = await app.inject({
      method: 'POST',
      url: '/api/v1/documents/vault/upload',
      headers: { authorization: `Bearer ${authMinor.token}` },
      payload: {
        title: 'School Marksheet',
        docType: 'academic_transcript',
        fileName: 'marks.pdf',
        mimeType: 'application/pdf',
        base64Content: validPdfA.toString('base64'),
        consentGranted: true,
      },
    });
    expect(minorBlocked.statusCode).toBe(403);
    expect(minorBlocked.json().error).toBe('GUARDIAN_CONSENT_REQUIRED');
  });
});
