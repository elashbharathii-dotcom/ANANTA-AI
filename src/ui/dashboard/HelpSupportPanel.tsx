import { BookOpenCheck, Bot, HelpCircle, ShieldCheck, Sparkles } from 'lucide-react';
import type { AppRouteTab } from './AppSidebar';

interface HelpSupportPanelProps {
  onNavigate: (tab: AppRouteTab) => void;
  onOpenGuidanceDrawer: () => void;
}

export function HelpSupportPanel({
  onNavigate,
  onOpenGuidanceDrawer,
}: HelpSupportPanelProps) {
  return (
    <div className="space-y-5">
      <section className="glass-panel rounded-2xl p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF1FF] text-[#1455E8]">
            <HelpCircle className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-[#101D3A]">Help &amp; Support</h2>
            <p className="mt-1 text-sm text-[#60718F]">
              Official guidance for National Scholarship Portal (NSP OTR/APAAR), State portals, local Document Vault encryption, and Gemini AI privacy controls.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-3">
          <button
            type="button"
            onClick={onOpenGuidanceDrawer}
            className="glass-panel-subtle cursor-pointer rounded-xl p-4 text-left transition-colors hover:border-[#1455E8]"
          >
            <BookOpenCheck className="h-5 w-5 text-[#1455E8]" aria-hidden="true" />
            <p className="mt-2 font-bold text-[#101D3A]">Step-by-Step Guided Assistant</p>
            <p className="mt-1 text-xs text-[#60718F]">
              Walk through scholarship checklists, required certificates, and portal instructions.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('chat')}
            className="glass-panel-subtle cursor-pointer rounded-xl p-4 text-left transition-colors hover:border-[#1455E8]"
          >
            <Bot className="h-5 w-5 text-[#10B981]" aria-hidden="true" />
            <p className="mt-2 font-bold text-[#101D3A]">Ask Gemini AI Assistant</p>
            <p className="mt-1 text-xs text-[#60718F]">
              Ask grounded questions in English or தமிழ் about schemes, dates, and OTR verification.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('privacy')}
            className="glass-panel-subtle cursor-pointer rounded-xl p-4 text-left transition-colors hover:border-[#1455E8]"
          >
            <ShieldCheck className="h-5 w-5 text-[#8B5CF6]" aria-hidden="true" />
            <p className="mt-2 font-bold text-[#101D3A]">Privacy &amp; Vault Security</p>
            <p className="mt-1 text-xs text-[#60718F]">
              Manage AES-GCM vault passphrases, encrypted backups, and zero-PII AI masking.
            </p>
          </button>
        </div>

        <div className="mt-5 rounded-xl border border-[#DCE7FB] bg-[#F3F8FF] p-4 text-xs text-[#334568]">
          <p className="flex items-center gap-1.5 font-bold text-[#101D3A]">
            <Sparkles className="h-4 w-4 text-[#1455E8]" aria-hidden="true" />
            Safety Reminder
          </p>
          <p className="mt-1">
            ANANTA AI never asks for your Aadhaar OTP, bank PIN, or portal password, and never charges a fee. Always complete final submission directly on official <code>.gov.in</code> or verified institutional portals.
          </p>
        </div>
      </section>
    </div>
  );
}
