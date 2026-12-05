import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchVerifiedCatalogFromBackend,
  queryRemoteDiscovery,
} from '../src/agents/remoteCatalogClient';
import { createSeedOpportunities } from '../src/domain/seed';

describe('Frontend Remote Catalog & Discovery Client', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scrubs Aadhaar/phone/email PII before querying /api/v1/discovery/query', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        traceId: 'core_test_1',
        executionMode: 'deterministic_local',
        data: { results: [] },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await queryRemoteDiscovery({
      query: 'scholarship for student email raj@example.com phone 9876543210 aadhaar 1234 5678 9012',
      category: 'scholarship',
      regionCode: 'IN-TN',
      targetRoles: ['student'],
      deadlineFilter: 'all',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const callInit = fetchMock.mock.calls[0]?.[1] as { body: string };
    const sent = JSON.parse(callInit.body) as { scrubbedQuery: string };
    expect(sent.scrubbedQuery).not.toContain('raj@example.com');
    expect(sent.scrubbedQuery).not.toContain('9876543210');
    expect(sent.scrubbedQuery).not.toContain('1234 5678 9012');
    expect(sent.scrubbedQuery).toContain('scholarship');
  });

  it('rejects sample_fixture items from backend responses and handles offline gracefully', async () => {
    const sample = createSeedOpportunities()[0]!;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [sample] }),
      }),
    );

    const res = await fetchVerifiedCatalogFromBackend();
    expect(res.available).toBe(true);
    expect(res.items).toHaveLength(0);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network offline')));
    const offline = await fetchVerifiedCatalogFromBackend();
    expect(offline.available).toBe(false);
    expect(offline.items).toHaveLength(0);
  });
});
