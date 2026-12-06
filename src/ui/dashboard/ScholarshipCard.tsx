import { Calendar, Coins } from 'lucide-react';
import type { Opportunity } from '../../domain/schemas';
import { OfficialOrganizationVisual } from '../primitives/OfficialOrganizationVisual';

interface ScholarshipCardProps {
  opportunity: Opportunity;
  badgeLabel: string;
  badgeTone: 'green' | 'blue' | 'purple' | 'teal' | 'amber';
  onViewDetails: (id: string) => void;
}

const BADGE_CLASSES: Record<ScholarshipCardProps['badgeTone'], string> = {
  green: 'bg-[#047857] text-white',
  blue: 'bg-[#1455E8] text-white',
  purple: 'bg-[#6D28D9] text-white',
  teal: 'bg-[#0F766E] text-white',
  amber: 'bg-[#B45309] text-white',
};

function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function ScholarshipCard({
  opportunity,
  badgeLabel,
  badgeTone,
  onViewDetails,
}: ScholarshipCardProps) {
  const amountText = opportunity.benefitAmountText || opportunity.benefitSummary;
  const deadlineLabel = opportunity.deadlineAt
    ? `Apply by: ${formatShortDate(opportunity.deadlineAt)}`
    : opportunity.applicationStatus === 'rolling' || opportunity.isRolling
      ? 'Open Year-Round (Official Portal)'
      : 'Verify Deadline on Official Portal';

  return (
    <article
      className="glass-panel group relative flex h-full flex-col overflow-hidden rounded-[18px] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-drawer)]"
    >
      {/* Official Organization Crest / Verified Scheme Visual */}
      <div className="relative w-full overflow-hidden border-b border-[var(--color-border)]">
        <OfficialOrganizationVisual opportunity={opportunity} heightClass="h-[126px]" />
        <span
          className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold shadow-sm ${BADGE_CLASSES[badgeTone]}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />
          {badgeLabel}
        </span>
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col justify-between p-3.5">
        <div>
          <h3 className="line-clamp-2 text-[14px] font-bold leading-snug text-[#101D3A]">
            {opportunity.title}
          </h3>
          <p className="mt-1 line-clamp-1 text-[11px] font-medium text-[#4E5E7A]">
            {opportunity.provider}
          </p>

          <div className="mt-2.5 space-y-1.5 text-xs">
            <p className="flex items-start gap-1.5 font-bold text-[#101D3A]">
              <Coins className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309]" aria-hidden="true" />
              <span className="line-clamp-1">{amountText}</span>
            </p>
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#4E5E7A]">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-[#4E5E7A]" aria-hidden="true" />
              <span className="truncate">{deadlineLabel}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onViewDetails(opportunity.id)}
          className="mt-3 flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-[#DCE7FB] bg-[#F3F8FF] py-2 text-xs font-bold text-[#1455E8] transition-colors after:absolute after:inset-0 group-hover:bg-[#E4EEFF]"
        >
          View Details →
        </button>
      </div>
    </article>
  );
}
