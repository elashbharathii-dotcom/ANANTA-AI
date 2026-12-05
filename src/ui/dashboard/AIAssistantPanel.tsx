import { Bot, CheckCircle2, FolderCheck, Search, Sparkles } from 'lucide-react';

interface AIAssistantPanelProps {
  studentFirstName: string;
  onFindScholarships: () => void;
  onCheckEligibility: () => void;
  onMyApplications: () => void;
  onUploadDocuments: () => void;
  onOpenChat: () => void;
}

export function AIAssistantPanel({
  studentFirstName,
  onFindScholarships,
  onCheckEligibility,
  onMyApplications,
  onUploadDocuments,
  onOpenChat,
}: AIAssistantPanelProps) {
  const quickActions = [
    {
      id: 'find',
      label: 'Find scholarships',
      icon: Search,
      onClick: onFindScholarships,
      iconColor: 'text-[#1455E8]',
    },
    {
      id: 'eligibility',
      label: 'Check eligibility',
      icon: CheckCircle2,
      onClick: onCheckEligibility,
      iconColor: 'text-[#10B981]',
    },
    {
      id: 'applications',
      label: 'My applications',
      icon: FolderCheck,
      onClick: onMyApplications,
      iconColor: 'text-[#8B5CF6]',
    },
    {
      id: 'documents',
      label: 'Upload documents',
      icon: Sparkles,
      onClick: onUploadDocuments,
      iconColor: 'text-[#F59E0B]',
    },
  ];

  return (
    <section
      aria-labelledby="ai-assistant-panel-heading"
      className="glass-panel flex flex-col justify-between rounded-[20px] p-4"
    >
      <div>
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E8F1FF] text-[#1455E8]">
            <Bot className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <h2
            id="ai-assistant-panel-heading"
            className="text-[16px] font-bold text-[#101D3A]"
          >
            Your AI Assistant
          </h2>
        </div>

        {/* AI Robot + Greeting Bubble Card */}
        <div className="mt-3 overflow-hidden rounded-2xl border border-[#DCE8FC] bg-gradient-to-br from-[#F4F8FF] to-[#E9F2FF] p-3">
          <div className="flex items-center gap-2.5">
            <img
              src="/images/ai-assistant-robot.jpg"
              alt="Friendly ANANTA educational AI assistant"
              className="h-24 w-24 shrink-0 rounded-xl object-cover object-center"
            />
            <div className="relative rounded-2xl bg-white p-3 text-xs font-medium text-[#101D3A] shadow-sm ring-1 ring-[#E2ECFA]">
              <p className="font-bold text-[#101D3A]">
                Hello {studentFirstName}! 👋
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-[#60718F]">
                How can I help you today?
              </p>
            </div>
          </div>

          {/* 2x2 Interactive Quick Actions */}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {quickActions.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={act.onClick}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white bg-white/92 px-2.5 py-2 text-left text-[11px] font-semibold text-[#101D3A] shadow-2xs transition-colors hover:border-[#1455E8]/40 hover:bg-white"
                >
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${act.iconColor}`} aria-hidden="true" />
                  <span className="truncate">{act.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenChat}
        className="btn-gradient-primary mt-3.5 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2.5 text-[13px] font-bold transition-transform active:scale-[0.99]"
      >
        <span>Chat with ANANTA AI</span>
        <span aria-hidden="true">→</span>
      </button>
    </section>
  );
}
