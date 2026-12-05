import { CheckCircle2, Clock, GraduationCap, Users } from 'lucide-react';

interface StatisticsOverviewProps {
  totalScholarships: number;
  verifiedCount: number;
  matchedCount: number;
  deadlinesCount: number;
  officialSourcesCount: number;
}

function TrendSparkline({
  color,
  idSuffix,
  trendText,
}: {
  color: string;
  idSuffix: string;
  trendText?: string;
}) {
  return (
    <div className="flex shrink-0 flex-col items-end justify-end">
      <svg viewBox="0 0 68 28" className="h-7 w-16" aria-hidden="true" fill="none">
        <defs>
          <linearGradient id={`spark_${idSuffix}`} x1="0" y1="0" x2="0" y2="28" gradientUnits="userSpaceOnUse">
            <stop stopColor={color} stopOpacity="0.24" />
            <stop offset="1" stopColor={color} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <path
          d="M2 24C10 22 14 14 22 15C30 16 34 8 43 11C51 14 57 4 66 5V27H2V24Z"
          fill={`url(#spark_${idSuffix})`}
        />
        <path
          d="M2 24C10 22 14 14 22 15C30 16 34 8 43 11C51 14 57 4 66 5"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      {trendText && (
        <span className="text-[10px] font-bold" style={{ color }}>
          {trendText}
        </span>
      )}
    </div>
  );
}

export function StatisticsOverview({
  totalScholarships,
  verifiedCount,
  matchedCount,
  deadlinesCount,
  officialSourcesCount,
}: StatisticsOverviewProps) {
  const cards = [
    {
      id: 'total',
      value: `${totalScholarships}+`,
      label: 'Total Scholarships',
      icon: GraduationCap,
      iconBg: 'bg-[#E6F0FF]',
      iconColor: 'text-[#1455E8]',
      sparkColor: '#10B981',
      trend: `${officialSourcesCount} Sources`,
    },
    {
      id: 'verified',
      value: `${verifiedCount} Verified`,
      label: 'Official Sources',
      icon: CheckCircle2,
      iconBg: 'bg-[#E5F9F2]',
      iconColor: 'text-[#10B981]',
      sparkColor: '#10B981',
      trend: verifiedCount > 0 ? `${Math.round((verifiedCount / Math.max(totalScholarships, 1)) * 100)}%` : undefined,
    },
    {
      id: 'matched',
      value: `${matchedCount}`,
      label: 'Profile Matches',
      icon: Users,
      iconBg: 'bg-[#F2ECFF]',
      iconColor: 'text-[#8B5CF6]',
      sparkColor: '#8B5CF6',
      trend: 'Live Rules',
    },
    {
      id: 'deadlines',
      value: `${deadlinesCount}`,
      label: 'Deadlines Soon',
      icon: Clock,
      iconBg: 'bg-[#FFF3E0]',
      iconColor: 'text-[#F59E0B]',
      sparkColor: '#F59E0B',
      trend: deadlinesCount > 0 ? 'Urgent' : 'Active',
    },
  ];

  return (
    <section
      aria-label="Platform database statistics"
      className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.id}
            className="glass-panel flex items-center justify-between gap-3 rounded-[18px] px-4 py-3.5 transition-shadow hover:shadow-[var(--shadow-drawer)]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${card.iconBg} ${card.iconColor}`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-[19px] font-extrabold leading-tight tracking-tight text-[#101D3A] tabular-nums">
                  {card.value}
                </p>
                <p className="truncate text-xs font-medium text-[#60718F]">
                  {card.label}
                </p>
              </div>
            </div>

            <TrendSparkline
              color={card.sparkColor}
              idSuffix={card.id}
              trendText={card.trend}
            />
          </div>
        );
      })}
    </section>
  );
}
