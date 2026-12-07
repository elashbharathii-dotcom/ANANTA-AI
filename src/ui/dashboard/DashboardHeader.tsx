import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Bot,
  ChevronDown,
  Languages,
  LogOut,
  Menu,
  Search,
  Shield,
  Sparkles,
  User,
} from 'lucide-react';
import type { AuthUser, LocaleCode } from '../../domain/schemas';
import type { AppRouteTab } from './AppSidebar';

interface DashboardHeaderProps {
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onSearchSubmit: (val: string) => void;
  geminiActive: boolean;
  geminiModel?: string;
  unreadCount: number;
  currentUser: AuthUser | null;
  studentName: string;
  locale: LocaleCode;
  presentationMode: 'simple' | 'detailed';
  onToggleLocale: () => void;
  onTogglePresentationMode: () => void;
  onOpenMobileMenu: () => void;
  onNavigate: (tab: AppRouteTab) => void;
  onOpenAuthModal: () => void;
  onOpenGuidanceDrawer: () => void;
  onSignOut: () => void;
}

export function DashboardHeader({
  searchQuery,
  onSearchChange,
  onSearchSubmit,
  geminiActive,
  geminiModel,
  unreadCount,
  currentUser,
  studentName,
  locale,
  presentationMode,
  onToggleLocale,
  onTogglePresentationMode,
  onOpenMobileMenu,
  onNavigate,
  onOpenAuthModal,
  onOpenGuidanceDrawer,
  onSignOut,
}: DashboardHeaderProps) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key === 'Escape' && menuOpen) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onClickOutside);
    return () => window.removeEventListener('mousedown', onClickOutside);
  }, [menuOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--color-border)] bg-white/78 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Left: Mobile Drawer Button + Global Search Bar */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--color-border)] bg-white text-[#101D3A] shadow-xs lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSearchSubmit(searchQuery);
            }}
            className="relative w-full max-w-[560px]"
          >
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#4E5E7A]"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              aria-label="Global scholarship and scheme search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search scholarships, schemes or ask anything..."
              className="h-10 w-full rounded-full border border-[var(--color-border)] bg-white/90 pl-10 pr-20 text-[13px] text-[#101D3A] shadow-[0_2px_10px_rgba(20,85,232,0.04)] placeholder:text-[#4E5E7A] focus:border-[#1455E8] focus:bg-white focus:outline-none"
            />
            <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-[#DCE6F7] bg-[#F3F7FE] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#4E5E7A] sm:inline-block">
              Ctrl + K
            </kbd>
          </form>
        </div>

        {/* Right: Gemini Status + Quick Actions + Notification Bell + Profile Dropdown */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          {/* Gemini AI Status Pill */}
          <button
            type="button"
            onClick={() => onNavigate('chat')}
            title={geminiModel ? `Active model: ${geminiModel}` : 'Open AI Assistant'}
            className="hidden cursor-pointer items-center gap-2 rounded-full border border-[var(--color-border)] bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-[#101D3A] shadow-xs transition-colors hover:border-[#1455E8]/40 md:inline-flex"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                geminiActive ? 'bg-[#10B981]' : 'bg-[#3B82F6]'
              }`}
            />
            <span>{geminiActive ? 'Gemini AI Active' : 'Grounded AI Active'}</span>
          </button>

          {/* Language Switcher (Preserving existing Tamil toggle accessibility) */}
          <button
            type="button"
            aria-label="Switch language between English and Tamil"
            onClick={onToggleLocale}
            className="hidden h-9 cursor-pointer items-center gap-1 rounded-full border border-[var(--color-border)] bg-white/90 px-3 text-xs font-semibold text-[#334568] shadow-xs transition-colors hover:border-[#1455E8] hover:text-[#1455E8] sm:inline-flex"
          >
            <Languages className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{locale === 'en' ? 'தமிழ்' : 'EN'}</span>
          </button>

          {/* Notification Bell with Badge */}
          <button
            type="button"
            aria-label="Notifications"
            onClick={() => onNavigate('notifications')}
            className="relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-[var(--color-border)] bg-white/90 text-[#101D3A] shadow-xs transition-colors hover:border-[#1455E8] hover:text-[#1455E8]"
          >
            <Bell className="h-4.5 w-4.5" aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold text-white">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {/* Guided Assistant Quick Pill */}
          <button
            type="button"
            onClick={onOpenGuidanceDrawer}
            className="hidden h-9 cursor-pointer items-center gap-1.5 rounded-full border border-[#C7DCF9] bg-[#EAF1FF] px-3 text-xs font-semibold text-[#1455E8] transition-colors hover:bg-[#DCE9FF] xl:inline-flex"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Guided Assistant</span>
          </button>

          {/* Profile Avatar & Dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--color-border)] bg-white/90 py-1 pl-1 pr-2 shadow-xs transition-colors hover:border-[#1455E8]"
            >
              <div
                aria-label={currentUser ? currentUser.displayName : studentName}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#1455E8] to-[#38BDF8] text-[11px] font-bold text-white"
              >
                {((currentUser ? currentUser.displayName : studentName)
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0]?.toUpperCase() ?? '')
                  .join('')) || 'ST'}
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-[#4E5E7A]" aria-hidden="true" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="glass-strip absolute right-0 mt-2 w-60 rounded-2xl p-2 shadow-xl"
              >
                <div className="border-b border-[var(--color-border)] px-3 py-2">
                  <p className="truncate text-sm font-bold text-[#101D3A]">
                    {currentUser ? currentUser.displayName : studentName}
                  </p>
                  <p className="truncate text-[11px] text-[#4E5E7A]">
                    {currentUser ? currentUser.email : 'Local Vault Session'}
                  </p>
                </div>

                <div className="mt-1 space-y-0.5 text-xs">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate('roles');
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-medium text-[#101D3A] hover:bg-[#EAF1FF]"
                  >
                    <User className="h-3.5 w-3.5 text-[#1455E8]" aria-hidden="true" />
                    Student Profile &amp; Onboarding
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onTogglePresentationMode();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-medium text-[#101D3A] hover:bg-[#EAF1FF]"
                  >
                    <Bot className="h-3.5 w-3.5 text-[#1455E8]" aria-hidden="true" />
                    Mode: {presentationMode === 'simple' ? 'Simple Mode' : 'Detailed Mode'}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate('universal');
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-medium text-[#101D3A] hover:bg-[#EAF1FF]"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#8B5CF6]" aria-hidden="true" />
                    Universal Intelligence
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onNavigate('admin');
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-medium text-[#101D3A] hover:bg-[#EAF1FF]"
                  >
                    <Shield className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
                    Admin Operations
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleLocale();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-medium text-[#101D3A] hover:bg-[#EAF1FF] sm:hidden"
                  >
                    <Languages className="h-3.5 w-3.5 text-[#1455E8]" aria-hidden="true" />
                    {locale === 'en' ? 'Switch to தமிழ்' : 'Switch to English'}
                  </button>

                  <div className="my-1 border-t border-[var(--color-border)]" />

                  {currentUser ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSignOut();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenAuthModal();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 font-semibold text-[#1455E8] hover:bg-[#EAF1FF]"
                    >
                      <User className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign In / Google OAuth
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
