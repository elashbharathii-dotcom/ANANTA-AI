import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../src/App';
import { ThemeProvider } from '../src/ui/primitives/ThemeContext';

describe('ANANTA AI Discovery & Continuity Shell', () => {
  it('renders Opportunity Discovery, supports Tamil language switch, opens Detail Page, and closes GuidanceDrawer with Escape', async () => {
    render(
      <ThemeProvider>
        <App />
      </ThemeProvider>,
    );

    expect(screen.getByText('ANANTA AI')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Welcome to ANANTA AI/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Top Scholarship Opportunities/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Your AI Assistant/i })).toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByText(/Local-First Vault Ready/i)).toBeInTheDocument();
      },
      { timeout: 4000 },
    );

    // Navigate to full Discover catalog view from sidebar / CTA
    fireEvent.click(screen.getAllByRole('button', { name: /^Discover$/i })[0]!);

    await waitFor(
      () => {
        expect(
          screen.getByRole('heading', { name: /Browse by Opportunity Type/i }),
        ).toBeInTheDocument();
      },
      { timeout: 4000 },
    );

    // Open Detail Page for first opportunity
    const viewButtons = await screen.findAllByRole('button', {
      name: /View Full Details/i,
    });
    fireEvent.click(viewButtons[0]!);

    await waitFor(
      () => {
        expect(
          screen.getByRole('button', { name: /Back to Opportunity Discovery/i }),
        ).toBeInTheDocument();
      },
      { timeout: 4000 },
    );

    // Switch to Tamil language and verify translated label
    fireEvent.click(
      screen.getByRole('button', {
        name: /Switch language between English and Tamil/i,
      }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /வாய்ப்பு தேடலுக்குத் திரும்பு/i }),
      ).toBeInTheDocument();
    });

    // Switch back to English
    fireEvent.click(
      screen.getByRole('button', {
        name: /Switch language between English and Tamil/i,
      }),
    );

    // Open Guided Assistant drawer and close with Escape
    fireEvent.click(screen.getByRole('button', { name: /Guided Assistant/i }));
    expect(
      await screen.findByRole('dialog', { name: /Application Assistance/i }),
    ).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: /Application Assistance/i }),
      ).not.toBeInTheDocument();
    });
  }, 15000);
});
