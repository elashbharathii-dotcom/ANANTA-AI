import type { OpportunitySource } from '../domain/contracts.js';
import { assertSafeAllowlistedHttpsUrl } from '../security/ssrfGuard.js';

export interface ComplianceDecision {
  allowed: boolean;
  reason?: string;
}

interface BucketState {
  tokens: number;
  lastRefillMs: number;
}

const rateBuckets = new Map<string, BucketState>();

export function resetRateLimitBuckets(): void {
  rateBuckets.clear();
}

export function consumeSourceRateToken(sourceId: string, rateLimitRpm: number, nowMs = Date.now()): boolean {
  const capacity = Math.max(1, rateLimitRpm);
  const existing = rateBuckets.get(sourceId) ?? { tokens: capacity, lastRefillMs: nowMs };
  const elapsedMinutes = Math.max(0, (nowMs - existing.lastRefillMs) / 60_000);
  const refilled = Math.min(capacity, existing.tokens + elapsedMinutes * capacity);
  if (refilled < 1) {
    rateBuckets.set(sourceId, { tokens: refilled, lastRefillMs: nowMs });
    return false;
  }
  rateBuckets.set(sourceId, { tokens: refilled - 1, lastRefillMs: nowMs });
  return true;
}

/**
 * Compliance & Terms Gate enforced before any automated fetch or manual draft import.
 */
export function evaluateSourceCompliance(
  source: OpportunitySource,
  options: {
    mode: 'automated_sync' | 'manual_document_import';
    targetUrl?: string;
  },
): ComplianceDecision {
  if (source.sourceReliabilityStatus === 'blocked_or_deprecated') {
    return {
      allowed: false,
      reason: `Source "${source.sourceId}" is blocked_or_deprecated.`,
    };
  }

  if (source.sourceReliabilityStatus === 'paused_terms_review') {
    return {
      allowed: false,
      reason: `Source "${source.sourceId}" is paused pending API Setu / MoU / terms clearance.`,
    };
  }

  if (options.mode === 'automated_sync') {
    if (source.accessMethod === 'manual_document') {
      return {
        allowed: false,
        reason: `Source "${source.sourceId}" is manual_document only; automated portal scraping is prohibited.`,
      };
    }
    if (source.sourceReliabilityStatus !== 'trusted_active') {
      return {
        allowed: false,
        reason: `Source "${source.sourceId}" reliability status is "${source.sourceReliabilityStatus}", expected "trusted_active".`,
      };
    }
  }

  if (options.targetUrl) {
    try {
      assertSafeAllowlistedHttpsUrl(options.targetUrl, source.allowedDomains);
    } catch (err) {
      return {
        allowed: false,
        reason: err instanceof Error ? err.message : 'URL blocked by compliance & SSRF guard',
      };
    }
  }

  return { allowed: true };
}
