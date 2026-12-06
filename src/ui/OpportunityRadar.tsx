import { useDeferredValue, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  HelpCircle,
  Info,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { isSafeHttpUrl, type OpportunityAssessment } from '../engine/continuity';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface OpportunityRadarProps {
  assessments: OpportunityAssessment[];
  onStartTracking: (opportunityId: string) => Promise<void>;
  onOpenGuidance: (assessment: OpportunityAssessment) => void;
}

export function OpportunityRadar({
  assessments,
  onStartTracking,
  onOpenGuidance,
}: OpportunityRadarProps) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [roleFilterOnly, setRoleFilterOnly] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const hasSampleFixtures = assessments.some((a) => a.opportunity.isSampleFixture);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return assessments.filter((a) => {
      if (roleFilterOnly && !a.roleMatched) return false;
      if (!q) return true;
      return (
        a.opportunity.title.toLowerCase().includes(q) ||
        a.opportunity.summary.toLowerCase().includes(q) ||
        a.opportunity.category.toLowerCase().includes(q) ||
        a.opportunity.provider.toLowerCase().includes(q)
      );
    });
  }, [assessments, deferredQuery, roleFilterOnly]);

  return (
    <div className="space-y-5">
      {hasSampleFixtures && (
        <div
          role="note"
          className="flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] p-4 text-sm text-[var(--color-fg)]"
        >
          <Info
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-primary)]"
            aria-hidden="true"
          />
          <div>
            <p className="font-medium">Illustrative Seed Catalog (Sample Fixtures)</p>
            <p className="mt-0.5 text-xs text-[var(--color-fg-muted)]">
              Opportunities marked <strong>Sample Fixture</strong> demonstrate
              local eligibility rules and continuity tracking. Always verify
              live terms, amounts, and deadlines on the linked official portal.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4">
        <div className="min-w-64 flex-1">
          <label
            htmlFor="radar-search-input"
            className="mb-1.5 block text-xs font-medium text-[var(--color-fg-muted)]"
          >
            Search opportunities
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-fg-muted)]"
              aria-hidden="true"
            />
            <input
              id="radar-search-input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Scholarships, grants, subsidies, pensions, jobs..."
              className="min-h-[44px] sm:min-h-[38px] w-full rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] bg-[var(--color-bg)] py-2 pl-9 pr-3 text-sm text-[var(--color-fg)] placeholder:text-[var(--color-fg-muted)]"
            />
          </div>
        </div>

        <label className="inline-flex min-h-[44px] sm:min-h-[38px] cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] px-3 py-1.5 text-sm text-[var(--color-fg)]">
          <input
            type="checkbox"
            checked={roleFilterOnly}
            onChange={(e) => setRoleFilterOnly(e.target.checked)}
            className="h-4 w-4 accent-[var(--color-primary)]"
          />
          Prioritize active roles only
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] p-8 text-center">
          <p className="text-sm font-medium text-[var(--color-fg)]">
            No opportunities match your current search or role filter.
          </p>
          <p className="mt-1 text-xs text-[var(--color-fg-muted)]">
            Clear the search text or disable role-only filtering to view all
            opportunities.
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setQuery('');
                setRoleFilterOnly(false);
              }}
            >
              Reset Filters
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const { opportunity, eligibility, documents, daysUntilDeadline } = item;
            const isExpanded = expandedId === opportunity.id;
            const safeUrl = isSafeHttpUrl(opportunity.sourceUrl);

            return (
              <article
                key={opportunity.id}
                className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5"
              >
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-[var(--radius-xs)] border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-fg-muted)]">
                        {opportunity.sector} • {opportunity.category} •{' '}
                        {opportunity.regionCode}
                      </span>
                      <StatusBadge
                        tone={
                          eligibility.status === 'eligible'
                            ? 'success'
                            : eligibility.status === 'possibly_eligible'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {eligibility.status === 'eligible'
                          ? `Eligible (${eligibility.metCount}/${eligibility.totalCount})`
                          : eligibility.status === 'possibly_eligible'
                            ? `Needs ${eligibility.missingFields.length} detail(s)`
                            : 'Not Eligible'}
                      </StatusBadge>
                      <StatusBadge
                        tone={documents.ready ? 'accent' : 'neutral'}
                        icon={
                          <FileCheck2
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        }
                      >
                        {documents.ready
                          ? 'Docs Ready'
                          : `${documents.missingMandatoryCount + documents.expiredMandatoryCount} Doc Gap(s)`}
                      </StatusBadge>
                      {opportunity.isSampleFixture && (
                        <StatusBadge tone="neutral">Sample Fixture</StatusBadge>
                      )}
                      {daysUntilDeadline !== null && (
                        <span className="tabular-nums text-xs text-[var(--color-fg-muted)]">
                          Deadline:{' '}
                          {daysUntilDeadline >= 0
                            ? `${daysUntilDeadline} days`
                            : 'Closed'}
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-semibold text-[var(--color-fg)]">
                      {opportunity.title}
                    </h3>
                    <p className="max-w-[68ch] text-sm text-[var(--color-fg-muted)]">
                      {opportunity.summary}
                    </p>
                    <p className="text-xs font-medium text-[var(--color-primary)]">
                      Benefit: {opportunity.benefitSummary}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedId(isExpanded ? null : opportunity.id)
                      }
                    >
                      {isExpanded ? 'Hide Breakdown' : 'Eligibility & Docs'}
                    </Button>
                    {item.lifecycle ? (
                      <StatusBadge tone="success">Tracked</StatusBadge>
                    ) : eligibility.status === 'not_eligible' ? (
                      <Button variant="ghost" size="sm" disabled>
                        Ineligible
                      </Button>
                    ) : (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void onStartTracking(opportunity.id)}
                      >
                        Track in Continuity
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onOpenGuidance(item)}
                    >
                      <Sparkles
                        className="h-3.5 w-3.5 text-[var(--color-primary)]"
                        aria-hidden="true"
                      />
                      Guide Me
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 grid gap-4 border-t border-[var(--color-border)] pt-4 md:grid-cols-2">
                    <div>
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-fg-muted)]">
                        Deterministic Eligibility Breakdown
                      </h4>
                      <ul className="space-y-1.5 text-sm">
                        {eligibility.criteria.map((c) => (
                          <li key={c.id} className="flex items-start gap-2">
                            {c.outcome === 'met' ? (
                              <CheckCircle2
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-success-fg)]"
                                aria-hidden="true"
                              />
                            ) : c.outcome === 'missing' ? (
                              <HelpCircle
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-warning-fg)]"
                                aria-hidden="true"
                              />
                            ) : (
                              <XCircle
                                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-danger-fg)]"
                                aria-hidden="true"
                              />
                            )}
                            <span className="text-[var(--color-fg)]">
                              {c.label}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div>
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--color-fg-muted)]">
                        Document Readiness (Local Vault)
                      </h4>
                      <ul className="space-y-1.5 text-sm">
                        {documents.items.map((doc) => (
                          <li
                            key={doc.spec.docType}
                            className="flex items-start justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-bg)] px-3 py-2"
                          >
                            <div>
                              <p className="font-medium text-[var(--color-fg)]">
                                {doc.spec.label}
                                {!doc.spec.mandatory && ' (Optional)'}
                              </p>
                              <p className="text-xs text-[var(--color-fg-muted)]">
                                {doc.reason}
                              </p>
                            </div>
                            <StatusBadge
                              tone={
                                doc.status === 'valid'
                                  ? 'success'
                                  : doc.status === 'expired'
                                    ? 'warning'
                                    : 'danger'
                              }
                            >
                              {doc.status}
                            </StatusBadge>
                          </li>
                        ))}
                      </ul>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-fg-muted)]">
                        <span>
                          {opportunity.verificationStatus === 'officially_verified' &&
                          opportunity.lastVerifiedAt !== null
                            ? `Verified: ${new Date(opportunity.lastVerifiedAt).toLocaleDateString()}`
                            : opportunity.isSampleFixture
                              ? 'Sample fixture (offline fallback)'
                              : 'Verification pending'}
                        </span>
                        {safeUrl && (
                          <a
                            href={opportunity.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="wrap-anywhere inline-flex items-center gap-1 font-medium text-[var(--color-primary)] hover:underline"
                          >
                            Official Portal
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
