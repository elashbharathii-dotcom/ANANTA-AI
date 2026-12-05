import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentVaultPanel } from '../src/ui/DocumentVaultPanel';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

describe('Stage 7 — Glassmorphism Private Document Vault UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays Private Cloud Vault documents, expiry alerts, signed download issuance, upload history, and checklists', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/documents/vault/doc_1/signed-url')) {
        return new Response(
          JSON.stringify({
            signedUrl: '/api/v1/documents/vault/doc_1/download?token=abc',
            expiresAt: new Date(Date.now() + 120000).toISOString(),
            expiresInSeconds: 120,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/documents/vault/history')) {
        return new Response(
          JSON.stringify({
            history: [
              {
                historyId: 'hist_1',
                docId: 'doc_1',
                eventType: 'uploaded',
                docType: 'income_certificate',
                fileNameSanitized: 'income.pdf',
                byteSize: 2048,
                scanStatus: 'clean',
                storageBackend: 'supabase_storage',
                createdAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/documents/checklists')) {
        return new Response(
          JSON.stringify({
            checklists: [
              {
                opportunityId: 'opp_1',
                title: 'AICTE Pragati Scholarship (Degree)',
                provider: 'AICTE',
                readyCount: 1,
                missingMandatoryCount: 1,
                expiredCount: 0,
                items: [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/documents/vault')) {
        return new Response(
          JSON.stringify({
            expiringSoonCount: 1,
            expiredCount: 0,
            items: [
              {
                docId: 'doc_1',
                syncSubjectId: '11111111-1111-4111-8111-111111111111',
                title: 'Income Certificate FY26',
                originalFileName: 'income.pdf',
                docType: 'income_certificate',
                categoryGroup: 'income',
                mimeType: 'application/pdf',
                byteSize: 2048,
                storageBucket: 'student-private-documents',
                storageObjectPath: '11111111/doc_1_income.pdf',
                storageBackend: 'supabase_storage',
                sha256Checksum: 'deadbeef',
                malwareScanStatus: 'clean',
                malwareScanEngine: 'ananta_magic_and_eicar_scanner_v1',
                issuedAt: null,
                expiresAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
                expiryStatus: 'expiring_soon',
                daysUntilExpiry: 10,
                retentionUntil: new Date(Date.now() + 1825 * 86_400_000).toISOString(),
                extractedFields: {},
                userConfirmed: true,
                extractionVerifiedByAi: false,
                extractionSource: 'manual',
                ocrConfidence: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    render(
      <ThemeProvider>
        <DocumentVaultPanel
          documents={[]}
          vaultLocked={false}
          hasVaultKey={false}
          syncSubjectId="11111111-1111-4111-8111-111111111111"
          authToken="test_token"
          onUploadDocument={vi.fn(async () => {})}
          onReadDocument={vi.fn(async () => new Uint8Array())}
          onDeleteDocument={vi.fn(async () => {})}
          onNavigatePrivacy={vi.fn()}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Income Certificate FY26')).toBeInTheDocument();
      expect(screen.getByText('Expires in 10d')).toBeInTheDocument();
      expect(screen.getByText('Application-Specific Document Checklists')).toBeInTheDocument();
      expect(screen.getByText('Vault Upload & Access History')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Signed URL' }));
    await waitFor(() => {
      expect(screen.getByText(/Issued private signed URL for "Income Certificate FY26"/i)).toBeInTheDocument();
    });
  });
});
