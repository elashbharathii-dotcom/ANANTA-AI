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

function resolveCardVisual(assessment: OpportunityAssessment, index: number): {
  imageSrc: string;
  badgeLabel: string;
  badgeTone: 'green' | 'blue' | 'purple' | 'teal';
} {
  const opp = assessment.opportunity;
  const isClosingSoon = assessment.statusLabel === 'Closing soon';
  if (opp.category === 'agricultural_scheme' || /kisan|agri/i.test(opp.title)) {
    return {
      imageSrc: '/images/exp-agriculture.jpg',
      badgeLabel: isClosingSoon ? 'Closing Soon' : 'Open',
      badgeTone: 'teal',
    };
  }
  if (/pragati|girl|woman|women|pudhumai/i.test(opp.title)) {
    return {
      imageSrc: '/images/card-girl-student.jpg',
      badgeLabel: 'Open',
      badgeTone: 'blue',
    };
  }
  if (/ugc|net|phd|doctoral|fellowship|postgraduate|graduate/i.test(opp.title)) {
    return {
      imageSrc: '/images/card-graduation.jpg',
      badgeLabel: 'Open',
      badgeTone: 'purple',
    };
  }
  const fallbacks = [
    '/images/card-heritage-university.jpg',
    '/images/exp-education.jpg',
    '/images/card-graduation.jpg',
    '/images/hero-campus.jpg',
  ];
  return {
    imageSrc: fallbacks[index % fallbacks.length]!,
    badgeLabel: isClosingSoon ? 'Closing Soon' : 'Open',
    badgeTone: index === 0 ? 'green' : 'blue',
  };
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
          {featured.map((item, idx) => {
            const visual = resolveCardVisual(item, idx);
            return (
              <ScholarshipCard
                key={item.opportunity.id}
                opportunity={item.opportunity}
                imageSrc={visual.imageSrc}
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
