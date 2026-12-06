import { Star } from 'lucide-react';
import type { Opportunity } from '../../domain/schemas';
import type { OpportunityAssessment } from '../../engine/continuity';
import { ScholarshipCard } from './ScholarshipCard';

interface ScholarshipSectionProps {
  assessments: OpportunityAssessment[];
  onViewAll: () => void;
  onOpenDetail: (opportunityId: string) => void;
}

function selectFeaturedOpportunities(assessments: OpportunityAssessment[]): OpportunityAssessment[] {
  const realVerified = assessments.filter(
    (a) =>
      !a.opportunity.isSampleFixture &&
      a.opportunity.verificationStatus === 'officially_verified',
  );

  if (realVerified.length === 0) return [];

  const picked: OpportunityAssessment[] = [];
  const usedIds = new Set<string>();

  const tryPick = (predicate: (o: Opportunity) => boolean) => {
    const match = realVerified.find((a) => !usedIds.has(a.opportunity.id) && predicate(a.opportunity));
    if (match) {
      picked.push(match);
      usedIds.add(match.opportunity.id);
    }
  };

  // Prioritize the 4 canonical pillars matching reference visual diversity when present in live DB
  tryPick((o) => /central sector|csss/i.test(o.title));
  tryPick((o) => /aicte pragati/i.test(o.title));
  tryPick((o) => /ugc[- ]?net|pmrf|fellowship/i.test(o.title));
  tryPick((o) => o.category === 'agricultural_scheme' || /pm-?kisan/i.test(o.title));

  for (const item of realVerified) {
    if (picked.length >= 4) break;
    if (!usedIds.has(item.opportunity.id)) {
      picked.push(item);
      usedIds.add(item.opportunity.id);
    }
  }

  return picked.slice(0, 4);
}

function resolveCardBadge(assessment: OpportunityAssessment): {
  badgeLabel: string;
  badgeTone: 'green' | 'blue' | 'purple' | 'teal' | 'amber';
} {
  const opp = assessment.opportunity;
  if (opp.verificationStatus === 'expired' || opp.applicationStatus === 'expired' || opp.applicationStatus === 'closed') {
    return { badgeLabel: 'Closed / Expired', badgeTone: 'amber' };
  }
  if (opp.verificationStatus !== 'officially_verified') {
    return { badgeLabel: 'Verification pending', badgeTone: 'amber' };
  }
  if (assessment.statusLabel === 'Closing soon' || opp.applicationStatus === 'closing_soon') {
    return { badgeLabel: 'Closing Soon', badgeTone: 'teal' };
  }
  if (opp.isRolling || opp.applicationStatus === 'rolling') {
    return { badgeLabel: 'Rolling Cycle', badgeTone: 'blue' };
  }
  if (opp.applicationStatus === 'open' || (opp.deadlineAt !== null && opp.deadlineAt > Date.now())) {
    return { badgeLabel: 'Open', badgeTone: 'green' };
  }
  if (opp.applicationStatus === 'upcoming') {
    return { badgeLabel: 'Upcoming', badgeTone: 'purple' };
  }
  return { badgeLabel: 'Verify Official Portal', badgeTone: 'blue' };
}

export function ScholarshipSection({
  assessments,
  onViewAll,
  onOpenDetail,
}: ScholarshipSectionProps) {
  const featured = selectFeaturedOpportunities(assessments);

  return (
    <section
      aria-labelledby="top-scholarships-heading"
      className="glass-panel rounded-[20px] p-5"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2
          id="top-scholarships-heading"
          className="flex items-center gap-2 text-[17px] font-bold tracking-tight text-[#101D3A]"
        >
          <Star className="h-5 w-5 fill-[#F59E0B] text-[#F59E0B]" aria-hidden="true" />
          Top Scholarship Opportunities
        </h2>

        <button
          type="button"
          onClick={onViewAll}
          className="cursor-pointer text-xs font-bold text-[#1455E8] transition-colors hover:text-[#103B9B]"
        >
          View All →
        </button>
      </div>

      {featured.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--color-border-strong)] bg-[#F7FAFF] p-8 text-center">
          <p className="text-sm font-semibold text-[#101D3A]">
            No verified scholarships loaded yet
          </p>
          <p className="mt-1 text-xs text-[#60718F]">
            Ensure the ANANTA AI backend is running to load verified scholarships and government schemes.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
          {featured.map((item) => {
            const visual = resolveCardBadge(item);
            return (
              <ScholarshipCard
                key={item.opportunity.id}
                opportunity={item.opportunity}
                badgeLabel={visual.badgeLabel}
                badgeTone={visual.badgeTone}
                onViewDetails={onOpenDetail}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
