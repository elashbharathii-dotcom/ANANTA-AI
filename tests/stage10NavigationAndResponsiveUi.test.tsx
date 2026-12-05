import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AppSidebar, type AppRouteTab } from '../src/ui/dashboard/AppSidebar';

const ALL_SIDEBAR_LABELS: Array<{ label: RegExp; tab: AppRouteTab }> = [
  { label: /^Dashboard$/i, tab: 'dashboard' },
  { label: /^Discover$/i, tab: 'discover' },
  { label: /AI Assistant/i, tab: 'chat' },
  { label: /^Document Vault$/i, tab: 'vault' },
  { label: /^Application Tracker$/i, tab: 'tracker' },
  { label: /^Continuity Hub$/i, tab: 'hub' },
  { label: /^Notifications/i, tab: 'notifications' },
  { label: /^Profile$/i, tab: 'roles' },
  { label: /^Settings$/i, tab: 'privacy' },
  { label: /^Help & Support$/i, tab: 'help' },
];

describe('Stage 10 UI — Complete Dashboard Sidebar Navigation & Mobile Responsive Drawer', () => {
  it('renders all 10 navigation tabs, dispatches route switches, and supports responsive mobile drawer close', () => {
    const onNavigate = vi.fn();
    const onCloseMobile = vi.fn();

    render(
      <AppSidebar
        activeTab="dashboard"
        unreadNotifications={4}
        seeded={true}
        backendStatus="connected"
        mobileOpen={true}
        onCloseMobile={onCloseMobile}
        onNavigate={onNavigate}
      />,
    );

    // Unread notification pill displays count
    expect(screen.getAllByText('4').length).toBeGreaterThanOrEqual(1);

    // Verify mobile drawer renders close button cleanly
    const closeBtn = screen.getByRole('button', { name: /Close navigation menu/i });
    expect(closeBtn).toBeInTheDocument();

    // Verify every primary route button exists and navigates properly
    const navs = screen.getAllByRole('navigation', { name: /Main menu/i });
    const mobileNav = navs[navs.length - 1]!;
    for (const item of ALL_SIDEBAR_LABELS) {
      const btn = within(mobileNav).getByRole('button', { name: item.label });
      fireEvent.click(btn);
      expect(onNavigate).toHaveBeenCalledWith(item.tab);
    }
    expect(onCloseMobile).toHaveBeenCalled();
  });
});
