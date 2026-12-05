import { ArrowRight } from 'lucide-react';

interface PromotionalCardProps {
  onClick: () => void;
}

export function PromotionalCard({ onClick }: PromotionalCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="promo-gradient-card group flex w-full cursor-pointer items-center justify-between gap-3 rounded-[20px] px-5 py-4 text-left transition-transform hover:-translate-y-0.5"
    >
      <div className="flex items-center gap-3.5">
        {/* Crisp 3D-Styled Golden Trophy Illustration */}
        <svg viewBox="0 0 56 56" className="h-12 w-12 shrink-0 drop-shadow-md" aria-hidden="true" fill="none">
          <path d="M16 14H10C8 14 7 15.5 7 18C7 23.5 11.5 27 17 27" stroke="#FCD34D" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M40 14H46C48 14 49 15.5 49 18C49 23.5 44.5 27 39 27" stroke="#FCD34D" strokeWidth="3.5" strokeLinecap="round" />
          <path
            d="M16 10H40V22C40 28.6 34.6 34 28 34C21.4 34 16 28.6 16 22V10Z"
            fill="url(#trophyGold)"
          />
          <rect x="24" y="34" width="8" height="8" rx="1" fill="#F59E0B" />
          <rect x="17" y="42" width="22" height="6" rx="2.5" fill="url(#trophyBase)" />
          <path d="M22 14V22C22 25 23.5 28 25.5 29.5" stroke="#FEF3C7" strokeWidth="2.2" strokeLinecap="round" opacity="0.7" />
          <defs>
            <linearGradient id="trophyGold" x1="16" y1="10" x2="40" y2="34" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FDE68A" />
              <stop offset="0.45" stopColor="#FBBF24" />
              <stop offset="1" stopColor="#D97706" />
            </linearGradient>
            <linearGradient id="trophyBase" x1="17" y1="42" x2="39" y2="48" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FBBF24" />
              <stop offset="1" stopColor="#B45309" />
            </linearGradient>
          </defs>
        </svg>

        <p className="text-[15px] font-bold leading-snug text-white">
          Together towards a brighter future
        </p>
      </div>

      <ArrowRight
        className="h-5 w-5 shrink-0 text-white transition-transform group-hover:translate-x-1"
        aria-hidden="true"
      />
    </button>
  );
}
