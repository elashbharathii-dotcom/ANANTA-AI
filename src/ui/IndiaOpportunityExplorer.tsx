import { useMemo, useState } from 'react';
import { Building2, ExternalLink, Landmark, MapPin } from 'lucide-react';
import type { OpportunityAssessment } from '../engine/continuity';
import { isSafeHttpUrl } from '../engine/continuity';
import { Button } from './primitives/Button';
import { StatusBadge } from './primitives/StatusBadge';

interface IndiaOpportunityExplorerProps {
  assessments: OpportunityAssessment[];
  selectedRegion: string;
  onSelectRegion: (regionCode: string) => void;
  onOpenDetail: (opportunityId: string) => void;
}

interface RegionCluster {
  id: string;
  label: string;
  scopeLabel: string;
  description: string;
  x: number;
  y: number;
  matchCodes: string[];
}

const INDIA_CLUSTERS: RegionCluster[] = [
  {
    id: 'IN',
    label: 'All India (Central Govt)',
    scopeLabel: 'NSP • AICTE • UGC • Private',
    description: 'Nationwide central ministries, AICTE, UGC & philanthropic foundations',
    x: 132,
    y: 120,
    matchCodes: ['IN'],
  },
  {
    id: 'IN-AS',
    label: 'North Eastern Region',
    scopeLabel: 'AS • AR • MN • ML • MZ • NL • SK • TR',
    description: 'UGC Ishan Uday special regional scholarships & central schemes',
    x: 244,
    y: 112,
    matchCodes: ['IN-AS', 'IN-AR', 'IN-MN', 'IN-ML', 'IN-MZ', 'IN-NL', 'IN-SK', 'IN-TR'],
  },
  {
    id: 'IN-MH',
    label: 'Maharashtra',
    scopeLabel: 'IN-MH + Central',
    description: 'Central schemes & regional skill / education opportunities',
    x: 96,
    y: 196,
    matchCodes: ['IN-MH'],
  },
  {
    id: 'IN-KA',
    label: 'Karnataka',
    scopeLabel: 'IN-KA + Central',
    description: 'Central schemes & technical engineering scholarships',
    x: 108,
    y: 254,
    matchCodes: ['IN-KA'],
  },
  {
    id: 'IN-KL',
    label: 'Kerala',
    scopeLabel: 'IN-KL + Central',
    description: 'Central & higher-education merit assistance',
    x: 104,
    y: 298,
    matchCodes: ['IN-KL'],
  },
  {
    id: 'IN-TN',
    label: 'Tamil Nadu',
    scopeLabel: 'IN-TN State + Central',
    description: 'Pudhumai Penn state DBT scheme + Central NSP & AICTE schemes',
    x: 138,
    y: 292,
    matchCodes: ['IN-TN'],
  },
];

export function IndiaOpportunityExplorer({
  assessments,
  selectedRegion,
  onSelectRegion,
  onOpenDetail,
}: IndiaOpportunityExplorerProps) {
  const [focusedClusterId, setFocusedClusterId] = useState<string>(
    selectedRegion !== 'all' && INDIA_CLUSTERS.some((c) => c.id === selectedRegion)
      ? selectedRegion
      : 'IN-TN',
  );

  const clusterCounts = useMemo(() => {
    const map = new Map<string, { stateSpecific: OpportunityAssessment[]; national: OpportunityAssessment[] }>();
    const national = assessments.filter((a) => a.opportunity.regionCode === 'IN');

    for (const cluster of INDIA_CLUSTERS) {
      if (cluster.id === 'IN') {
        map.set(cluster.id, { stateSpecific: national, national });
      } else {
        const stateSpecific = assessments.filter((a) =>
          cluster.matchCodes.includes(a.opportunity.regionCode),
        );
        map.set(cluster.id, { stateSpecific, national });
      }
    }
    return map;
  }, [assessments]);

  const activeCluster =
    INDIA_CLUSTERS.find((c) => c.id === focusedClusterId) ?? INDIA_CLUSTERS[0]!;
  const activeData = clusterCounts.get(activeCluster.id) ?? {
    stateSpecific: [],
    national: [],
  };

  const displayOpportunities =
    activeCluster.id === 'IN'
      ? activeData.national
      : [...activeData.stateSpecific, ...activeData.national];

  return (
    <section
      aria-labelledby="india-explorer-heading"
      className="glass-panel rounded-[var(--radius-lg)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-accent)]">
            India Opportunity Explorer
          </p>
          <h2
            id="india-explorer-heading"
            className="mt-1 text-xl font-semibold tracking-tight text-[var(--color-fg)]"
          >
            Central &amp; State Scholarship Coverage Across India
          </h2>
          <p className="mt-1 max-w-[66ch] text-sm text-[var(--color-fg-muted)]">
            Select a state or region pin to explore live verified state scholarships alongside nationwide NSP, AICTE, and UGC opportunities.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => onSelectRegion(activeCluster.id)}
        >
          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
          Filter Discovery to {activeCluster.label}
        </Button>
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-12">
        {/* Stylized SVG India Coverage Map using existing semantic theme tokens */}
        <div className="glass-panel-subtle relative flex flex-col items-center justify-center rounded-[var(--radius-md)] p-4 lg:col-span-5">
          <svg
            viewBox="0 0 310 340"
            role="img"
            aria-label="Interactive India scholarship coverage map"
            className="h-auto w-full max-w-[290px]"
          >
            {/* Clean Geometric Silhouette of India */}
            <path
              d="M126 18 L156 26 L168 54 L196 76 L216 92 L252 84 L282 104 L268 134 L244 132 L224 148 L204 168 L174 202 L152 248 L138 298 L122 320 L106 310 L92 266 L76 218 L54 176 L34 150 L48 124 L76 110 L90 76 L104 42 Z"
              fill="var(--color-primary-subtle)"
              stroke="var(--color-primary)"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            {/* Connection Arcs from Central Hub to Regional Pins */}
            {INDIA_CLUSTERS.filter((c) => c.id !== 'IN').map((c) => (
              <line
                key={`line-${c.id}`}
                x1={132}
                y1={120}
                x2={c.x}
                y2={c.y}
                stroke="var(--color-border-strong)"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
            ))}
            {/* Interactive Region Pins */}
            {INDIA_CLUSTERS.map((cluster) => {
              const isSelected = activeCluster.id === cluster.id;
              const counts = clusterCounts.get(cluster.id);
              const total =
                cluster.id === 'IN'
                  ? (counts?.national.length ?? 0)
                  : (counts?.stateSpecific.length ?? 0) + (counts?.national.length ?? 0);
              return (
                <g
                  key={cluster.id}
                  onClick={() => setFocusedClusterId(cluster.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <circle
                    cx={cluster.x}
                    cy={cluster.y}
                    r={isSelected ? 15 : 11}
                    fill={isSelected ? 'var(--color-primary)' : 'var(--color-surface)'}
                    stroke={isSelected ? 'var(--color-on-primary)' : 'var(--color-accent)'}
                    strokeWidth="2.5"
                  />
                  <text
                    x={cluster.x}
                    y={cluster.y + 4}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fill={isSelected ? 'var(--color-on-primary)' : 'var(--color-fg)'}
                  >
                    {total}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {INDIA_CLUSTERS.map((cluster) => (
              <button
                key={cluster.id}
                type="button"
                aria-pressed={activeCluster.id === cluster.id}
                onClick={() => setFocusedClusterId(cluster.id)}
                className={`cursor-pointer rounded-[var(--radius-pill)] border px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeCluster.id === cluster.id
                    ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]'
                    : 'border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-fg)] hover:border-[var(--color-border-strong)]'
                }`}
              >
                {cluster.label}
              </button>
            ))}
          </div>
        </div>

        {/* Selected Region Live Records Panel */}
        <div className="flex flex-col justify-between space-y-4 lg:col-span-7">
          <div className="glass-panel-subtle rounded-[var(--radius-md)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--color-fg)]">
                  {activeCluster.label}
                </h3>
                <p className="text-xs text-[var(--color-fg-muted)]">
                  {activeCluster.scopeLabel} — {activeCluster.description}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {activeCluster.id !== 'IN' && (
                  <StatusBadge tone="accent">
                    {activeData.stateSpecific.length} State / Regional
                  </StatusBadge>
                )}
                <StatusBadge tone="neutral">
                  {activeData.national.length} Central / Pan-India
                </StatusBadge>
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {displayOpportunities.slice(0, 4).map((item) => {
              const opp = item.opportunity;
              const isState = opp.regionCode !== 'IN';
              return (
                <div
                  key={opp.id}
                  className="glass-panel-subtle flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] p-3.5 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={isState ? 'accent' : 'neutral'}>
                        {isState ? (
                          <Building2 className="mr-1 inline h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Landmark className="mr-1 inline h-3 w-3" aria-hidden="true" />
                        )}
                        {opp.regionCode}
                      </StatusBadge>
                      <button
                        type="button"
                        onClick={() => onOpenDetail(opp.id)}
                        className="cursor-pointer text-left font-semibold text-[var(--color-fg)] hover:text-[var(--color-primary)] hover:underline"
                      >
                        {opp.title}
                      </button>
                    </div>
                    <p className="text-[var(--color-fg-muted)]">
                      {opp.provider} • {opp.benefitAmountText ?? opp.benefitSummary}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => onOpenDetail(opp.id)}
                    >
                      Inspect
                    </Button>
                    {isSafeHttpUrl(opp.applicationUrl ?? opp.sourceUrl) && (
                      <a
                        href={opp.applicationUrl ?? opp.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open official portal for ${opp.title}`}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--color-border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-subtle)]"
                      >
                        Portal
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
