import { ArrowRight, Sparkles } from 'lucide-react';

interface HeroBannerProps {
  onStartChat: () => void;
  onExploreScholarships: () => void;
}

export function HeroBanner({
  onStartChat,
  onExploreScholarships,
}: HeroBannerProps) {
  return (
    <section
      aria-labelledby="dashboard-hero-heading"
      className="relative flex min-h-[256px] items-center overflow-hidden rounded-[22px] border border-[var(--color-border)] bg-gradient-to-r from-[#C8DFFD] via-[#D9EAFF] to-[#E6F0FF] shadow-[var(--shadow-drawer)]"
    >
      {/* Right-aligned sunlit Indian college student photograph matching reference composition */}
      <img
        src="/images/hero-student-campus.jpg"
        alt="Smiling Indian female college student holding books in front of sunlit university architecture"
        className="absolute inset-y-0 right-0 h-full w-full object-cover object-[78%_20%] sm:w-[70%] lg:w-[66%]"
      />

      {/* Soft sky-blue directional blend ONLY on the left edge so photo subject & campus stay crisp */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-r from-[#C8DFFD] via-[#D7E8FF]/92 via-42% to-transparent to-72%"
      />

      {/* Left Content Block */}
      <div className="relative z-10 max-w-[600px] px-6 py-7 sm:px-8 sm:py-8">
        <h2
          id="dashboard-hero-heading"
          className="text-[26px] font-extrabold leading-tight tracking-tight text-[#101D3A] sm:text-[32px]"
        >
          Welcome to ANANTA AI
        </h2>

        <p className="mt-1.5 text-[15px] font-semibold text-[#1E335C] sm:text-[17px]">
          Your Intelligent Scholarship &amp; Opportunity Companion
        </p>

        <p className="mt-2 text-xs font-medium tracking-wide text-[#4B6189] sm:text-[13px]">
          Discover • Check Eligibility • Apply • Achieve Your Dreams
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onStartChat}
            className="btn-gradient-primary inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full px-5 py-2 text-[13px] font-semibold transition-transform active:scale-[0.99]"
          >
            <span>Start Chat with AI</span>
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onExploreScholarships}
            className="inline-flex min-h-[42px] cursor-pointer items-center justify-center rounded-full border border-[#BED3F3] bg-white/92 px-5 py-2 text-[13px] font-semibold text-[#101D3A] shadow-xs backdrop-blur-md transition-colors hover:bg-white"
          >
            Explore Scholarships
          </button>
        </div>
      </div>
    </section>
  );
}
