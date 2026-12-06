import { BadgeCheck, IndianRupee, MapPin } from 'lucide-react';

interface StudentProfileCardProps {
  name: string;
  verified: boolean;
  degreeCourse: string;
  completionPercent: number;
  locationLabel: string;
  incomeLabel: string;
  onEditProfile: () => void;
}

export function StudentProfileCard({
  name,
  verified,
  degreeCourse,
  completionPercent,
  locationLabel,
  incomeLabel,
  onEditProfile,
}: StudentProfileCardProps) {
  const clampedPct = Math.min(100, Math.max(0, Math.round(completionPercent)));
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'ST';

  return (
    <section
      aria-label="Student profile summary"
      className="glass-panel flex h-full flex-col justify-between rounded-[20px] p-5"
    >
      <div>
        <div className="flex items-center gap-3.5">
          <div
            aria-label={name}
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#1455E8] to-[#38BDF8] text-base font-extrabold text-white ring-2 ring-[#DCEAFF]"
          >
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="truncate text-[16px] font-bold text-[#101D3A]">
                {name}
              </p>
              {verified && (
                <BadgeCheck
                  className="h-4.5 w-4.5 shrink-0 fill-[#1455E8] text-white"
                  aria-label="Verified Student Account"
                />
              )}
            </div>
            <p className="truncate text-xs font-medium text-[#60718F]">
              {degreeCourse}
            </p>
            <div className="mt-1.5 inline-flex items-center rounded-full bg-[#E6F9F2] px-2.5 py-0.5 text-[11px] font-bold text-[#047857]">
              Profile Complete {clampedPct}%
            </div>
          </div>
        </div>

        {/* Clean Progress Bar */}
        <div
          className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#E1ECFC]"
          role="progressbar"
          aria-valuenow={clampedPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Student profile completion percentage"
        >
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#10B981] to-[#34D399] transition-all duration-300"
            style={{ width: `${Math.max(8, clampedPct)}%` }}
          />
        </div>

        {/* Location & Income Rows */}
        <div className="mt-4 space-y-2 text-xs text-[#334568]">
          <div className="flex items-center gap-2">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#60718F]" aria-hidden="true" />
            <span className="truncate font-medium">{locationLabel}</span>
          </div>
          <div className="flex items-center gap-2">
            <IndianRupee className="h-3.5 w-3.5 shrink-0 text-[#60718F]" aria-hidden="true" />
            <span className="truncate font-medium">
              Family Income: <strong className="text-[#101D3A]">{incomeLabel}</strong>
            </span>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onEditProfile}
        className="mt-4 flex w-full cursor-pointer items-center justify-center gap-1 border-t border-[var(--color-border)] pt-3 text-xs font-bold text-[#1455E8] transition-colors hover:text-[#103B9B]"
      >
        Edit Profile →
      </button>
    </section>
  );
}
