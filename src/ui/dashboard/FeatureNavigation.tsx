import {
  Bell,
  BookOpenCheck,
  FileSearch,
  Search,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';

interface FeatureNavigationProps {
  onSmartDiscovery: () => void;
  onEligibilityCheck: () => void;
  onDocumentAnalysis: () => void;
  onApplicationGuide: () => void;
  onDeadlineAlerts: () => void;
  onTrackProgress: () => void;
}

export function FeatureNavigation({
  onSmartDiscovery,
  onEligibilityCheck,
  onDocumentAnalysis,
  onApplicationGuide,
  onDeadlineAlerts,
  onTrackProgress,
}: FeatureNavigationProps) {
  const features = [
    {
      id: 'discovery',
      title: 'Smart Discovery',
      desc: 'Find perfect schemes',
      icon: Search,
      bg: 'bg-[#EAF1FF]',
      color: 'text-[#1455E8]',
      onClick: onSmartDiscovery,
    },
    {
      id: 'eligibility',
      title: 'Eligibility Check',
      desc: 'Know your chances',
      icon: ShieldCheck,
      bg: 'bg-[#E6F9F2]',
      color: 'text-[#10B981]',
      onClick: onEligibilityCheck,
    },
    {
      id: 'documents',
      title: 'Document Analysis',
      desc: 'Get insights',
      icon: FileSearch,
      bg: 'bg-[#F2ECFF]',
      color: 'text-[#8B5CF6]',
      onClick: onDocumentAnalysis,
    },
    {
      id: 'guide',
      title: 'Application Guide',
      desc: 'Step-by-step help',
      icon: BookOpenCheck,
      bg: 'bg-[#FFF3E0]',
      color: 'text-[#F59E0B]',
      onClick: onApplicationGuide,
    },
    {
      id: 'alerts',
      title: 'Deadline Alerts',
      desc: 'Never miss a date',
      icon: Bell,
      bg: 'bg-[#FFF3E0]',
      color: 'text-[#F59E0B]',
      onClick: onDeadlineAlerts,
    },
    {
      id: 'progress',
      title: 'Track Progress',
      desc: 'Stay updated',
      icon: TrendingUp,
      bg: 'bg-[#E6F9F2]',
      color: 'text-[#10B981]',
      onClick: onTrackProgress,
    },
  ];

  return (
    <section
      aria-label="Core platform capabilities"
      className="glass-panel rounded-[20px] px-2 py-3.5"
    >
      <div className="grid grid-cols-2 gap-y-3 sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-[var(--color-border)] lg:gap-y-0">
        {features.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="group flex cursor-pointer flex-col items-center justify-center rounded-xl px-2 py-1.5 text-center transition-colors hover:bg-[#F3F8FF]"
            >
              <div
                className={`mb-2 flex h-10 w-10 items-center justify-center rounded-xl ${item.bg} ${item.color} transition-transform group-hover:scale-105`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="text-[12px] font-bold text-[#101D3A]">
                {item.title}
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-[#60718F]">
                {item.desc}
              </p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
