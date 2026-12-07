import { useRef } from 'react';
import {
  Bell,
  CheckSquare,
  Compass,
  HelpCircle,
  Home,
  Infinity as InfinityIcon,
  Rocket,
  Settings,
  Shield,
  Sparkles,
  User,
  FolderLock,
  X,
} from 'lucide-react';
import { useAccessibleModal } from '../hooks/useAccessibleModal';

export type AppRouteTab =
  | 'dashboard'
  | 'discover'
  | 'chat'
  | 'vault'
  | 'tracker'
  | 'hub'
  | 'notifications'
  | 'roles'
  | 'privacy'
  | 'help'
  | 'intelligence'
  | 'universal'
  | 'admin';

interface AppSidebarProps {
  activeTab: AppRouteTab;
  unreadNotifications: number;
  seeded: boolean;
  backendStatus: 'checking' | 'connected' | 'unavailable';
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate: (tab: AppRouteTab) => void;
}

const SIDEBAR_ITEMS: Array<{
  id: AppRouteTab;
  label: string;
  icon: typeof Home;
  badge?: 'new' | 'notifications';
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: Home },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'chat', label: 'AI Assistant', icon: Sparkles, badge: 'new' },
  { id: 'vault', label: 'Document Vault', icon: FolderLock },
  { id: 'tracker', label: 'Application Tracker', icon: CheckSquare },
  { id: 'hub', label: 'Continuity Hub', icon: InfinityIcon },
  { id: 'notifications', label: 'Notifications', icon: Bell, badge: 'notifications' },
  { id: 'roles', label: 'Profile', icon: User },
  { id: 'privacy', label: 'Settings', icon: Settings },
  { id: 'help', label: 'Help & Support', icon: HelpCircle },
];

function BrandLogoMark() {
  return (
    <div className="flex flex-col items-center text-center">
      <div className="flex h-12 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#EAF2FF] to-[#F5F9FF] shadow-xs ring-1 ring-[#D4E3FB]">
        <svg
          viewBox="0 0 64 54"
          className="h-10 w-11"
          aria-hidden="true"
          fill="none"
        >
          <path
            d="M32 4L10 13.5L32 23L54 13.5L32 4Z"
            fill="url(#anantaGradTop)"
          />
          <path
            d="M49 16V24.5C49 26.5 41.4 30 32 30C22.6 30 15 26.5 15 24.5V16"
            stroke="#103B9B"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M32 34C24 29 14 28 6 31V44C14 41 24 42 32 48C40 42 50 41 58 44V31C50 28 40 29 32 34Z"
            fill="url(#anantaGradBook)"
          />
          <defs>
            <linearGradient id="anantaGradTop" x1="10" y1="4" x2="54" y2="23" gradientUnits="userSpaceOnUse">
              <stop stopColor="#1455E8" />
              <stop offset="1" stopColor="#38BDF8" />
            </linearGradient>
            <linearGradient id="anantaGradBook" x1="6" y1="29" x2="58" y2="48" gradientUnits="userSpaceOnUse">
              <stop stopColor="#103B9B" />
              <stop offset="0.5" stopColor="#1455E8" />
              <stop offset="1" stopColor="#3B82F6" />
            </linearGradient>
          </defs>
        </svg>
      </div>
      <p className="mt-2 text-lg font-extrabold tracking-tight text-[#101D3A]">
        ANANTA AI
      </p>
      <p className="text-[11px] font-medium tracking-wide text-[#4E5E7A]">
        Dream • Discover • Achieve
      </p>
    </div>
  );
}

export function AppSidebar({
  activeTab,
  unreadNotifications,
  seeded,
  backendStatus,
  mobileOpen,
  onCloseMobile,
  onNavigate,
}: AppSidebarProps) {
  const mobileDrawerRef = useRef<HTMLElement | null>(null);
  useAccessibleModal({
    open: mobileOpen,
    onClose: onCloseMobile,
    containerRef: mobileDrawerRef,
  });
  const renderNavBody = (isMobileDrawer = false) => (
    <div className="flex h-full flex-col justify-between px-3.5 py-4">
      <div>
        {isMobileDrawer && (
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="rounded-lg p-1.5 text-[#4E5E7A] hover:bg-[#EAF1FF] hover:text-[#101D3A]"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="pb-4">
          <BrandLogoMark />
        </div>

        <nav className="mt-1 space-y-1" aria-label="Main menu">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              activeTab === item.id ||
              (item.id === 'chat' && activeTab === 'universal') ||
              (item.id === 'discover' && activeTab === 'intelligence');
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onNavigate(item.id);
                  if (isMobileDrawer) onCloseMobile();
                }}
                className={`group flex min-h-[39px] w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-all duration-150 ${
                  active
                    ? 'sidebar-active-pill font-semibold'
                    : 'text-[#334568] hover:bg-[#EAF1FF]/85 hover:text-[#1455E8]'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-white' : 'text-[#4E5E7A] group-hover:text-[#1455E8]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>

                {item.badge === 'new' && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      active
                        ? 'bg-white/25 text-white'
                        : 'bg-[#E1EDFF] text-[#1455E8]'
                    }`}
                  >
                    New
                  </span>
                )}

                {item.badge === 'notifications' && unreadNotifications > 0 && (
                  <span
                    className={`flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold ${
                      active
                        ? 'bg-white text-[#1455E8]'
                        : 'bg-[#EF4444] text-white'
                    }`}
                  >
                    {unreadNotifications > 99 ? '99+' : unreadNotifications}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Promotional Card & Compact System Telemetry */}
      <div className="mt-4 space-y-2.5 pt-2">
        <div className="overflow-hidden rounded-2xl border border-[#C7DCF9] bg-gradient-to-b from-[#EDF4FF] to-[#E1ECFF] shadow-xs">
          <div className="px-3.5 pt-3 text-center">
            <div className="mx-auto mb-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#1455E8] shadow-xs">
              <Rocket className="h-4 w-4" aria-hidden="true" />
            </div>
            <p className="text-xs font-bold text-[#101D3A]">Your Future Awaits!</p>
            <p className="mt-0.5 text-[10px] leading-snug text-[#4E5E7A]">
              Let ANANTA AI guide you to the right opportunities.
            </p>
            <button
              type="button"
              onClick={() => {
                onNavigate('discover');
                if (isMobileDrawer) onCloseMobile();
              }}
              className="btn-gradient-primary mt-2.5 inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1 text-[11px] font-semibold"
            >
              Explore Now →
            </button>
          </div>
          <div className="mt-2.5 flex h-[54px] w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#E6F0FF] via-[#F2F7FF] to-[#E6F0FF] px-3 text-[10px] font-bold tracking-wide text-[#1455E8]">
            Verified Central &amp; State Portals
          </div>
        </div>

        <div className="flex items-center justify-between px-1.5 text-[10px] text-[#4E5E7A]">
          <span className="flex items-center gap-1.5 font-medium">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                backendStatus === 'connected'
                  ? 'bg-[#10B981]'
                  : backendStatus === 'checking'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-rose-500'
              }`}
            />
            {seeded ? 'Local-First Vault Ready' : 'Initializing Vault…'}
            <span className="sr-only sm:not-sr-only text-[9px] text-[#4E5E7A]">
              ({backendStatus === 'connected' ? 'API Live' : backendStatus === 'checking' ? 'API…' : 'API Offline'})
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              onNavigate('admin');
              if (isMobileDrawer) onCloseMobile();
            }}
            className="inline-flex cursor-pointer items-center gap-1 font-semibold hover:text-[#1455E8]"
            title="Admin Operations & Data Intelligence"
          >
            <Shield className="h-3 w-3" aria-hidden="true" />
            Admin
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Fixed 250px Desktop Sidebar matching 1680px reference */}
      <aside
        aria-label="Primary navigation"
        className="hidden w-[250px] shrink-0 flex-col border-r border-[var(--color-border)] bg-white/82 backdrop-blur-xl lg:sticky lg:top-0 lg:flex lg:h-dvh lg:overflow-y-auto"
      >
        {renderNavBody(false)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation drawer"
        >
          <button
            type="button"
            aria-label="Close mobile navigation drawer"
            tabIndex={-1}
            className="fixed inset-0 bg-[var(--color-scrim)] backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside
            ref={mobileDrawerRef}
            className="relative z-10 flex h-full w-[264px] max-w-[85vw] flex-col overflow-y-auto border-r border-[var(--color-border)] bg-white/95 backdrop-blur-xl shadow-xl"
          >
            {renderNavBody(true)}
          </aside>
        </div>
      )}
    </>
  );
}
