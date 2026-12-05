import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudentOnboardingWizard } from '../src/ui/StudentOnboardingWizard';

describe('Stage 3 — 6-Step StudentOnboardingWizard & Profile Dashboard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates Step 1 inputs, navigates through Steps 1–6, persists progress, and renders recommendations dashboard', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/student/profile')) {
        return new Response(JSON.stringify({ profile: null }), { status: 200 });
      }
      if (url.includes('/api/v1/student/onboarding')) {
        return new Response(
          JSON.stringify({ saved: true, profileCompletionPercent: 100, onboardingCompleted: true }),
          { status: 200 },
        );
      }
      if (url.includes('/api/v1/student/recommendations')) {
        return new Response(
          JSON.stringify({
            onboardingRequired: false,
            onboardingCompleted: true,
            onboardingStep: 6,
            profileCompletionPercent: 100,
            eligibleCount: 1,
            possiblyEligibleCount: 0,
            recommendations: [
              {
                opportunityId: '11111111-1111-4111-8111-111111111111',
                title: 'AICTE Pragati Scholarship for Girls',
                provider: 'AICTE',
                category: 'scholarship',
                sector: 'government',
                benefitSummary: '₹50,000 per annum tuition & contingency assistance',
                officialApplicationUrl: 'https://scholarships.gov.in',
                eligibilityStatus: 'eligible',
                eligibilityLabel: 'Eligible',
                eligibilityReasons: ['Engineering UG match', 'Income <= ₹8L verified'],
                missingProfileFields: [],
                missingDocumentTypes: [],
                score: 0.96,
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const onSaveAttribute = vi.fn().mockResolvedValue(undefined);
    const onCompleted = vi.fn();

    render(
      <StudentOnboardingWizard
        syncSubjectId="33333333-3333-4333-8333-333333333333"
        authToken="test_bearer_token"
        attributes={[]}
        onSaveAttribute={onSaveAttribute}
        onOnboardingCompleted={onCompleted}
      />,
    );

    // Validation blocks empty Step 1
    fireEvent.click(screen.getByRole('button', { name: /Save Step 1 & Continue/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/full name/i);
    });

    // Fill Step 1 Basic Details
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Priya Sharma' } });
    fireEvent.change(screen.getByLabelText(/Date of Birth/i), { target: { value: '2005-06-15' } });
    fireEvent.change(screen.getByLabelText(/Domicile State/i), { target: { value: 'IN-TN' } });
    fireEvent.change(screen.getByLabelText(/District/i), { target: { value: 'Chennai' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Step 1 & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText(/Step 2 — Education/i)).toBeInTheDocument();
    });

    // Step 2 Education
    fireEvent.change(screen.getByLabelText(/Current Education Level/i), {
      target: { value: 'undergraduate' },
    });
    fireEvent.change(screen.getByLabelText(/School, College or University Name/i), {
      target: { value: 'Anna University' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Step 2 & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText(/Step 3 — Family & Financial Eligibility/i)).toBeInTheDocument();
    });

    // Step 3 Family & Income + Consent
    fireEvent.change(screen.getByLabelText(/Applicable Family Income Bracket/i), {
      target: { value: '1_to_2_5_lakh' },
    });
    fireEvent.click(
      screen.getByLabelText(/I explicitly consent to process and securely store/i),
    );
    fireEvent.click(screen.getByRole('button', { name: /Save Step 3 & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText(/Step 4 — Student Goals/i)).toBeInTheDocument();
    });

    // Step 4 Goals
    fireEvent.click(screen.getByRole('button', { name: /Engineering/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Step 4 & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText(/Step 5 — Document Readiness/i)).toBeInTheDocument();
    });

    // Step 5 Documents
    fireEvent.click(screen.getByRole('button', { name: /Save Step 5 & Continue/i }));

    await waitFor(() => {
      expect(screen.getByText(/Step 6 — Consent & Age-Appropriate Safeguards/i)).toBeInTheDocument();
    });

    // Step 6 Complete Onboarding
    fireEvent.click(screen.getByRole('button', { name: /Complete Onboarding & Show Matches/i }));

    await waitFor(() => {
      expect(screen.getByText('Student Profile Dashboard')).toBeInTheDocument();
      expect(screen.getByText('AICTE Pragati Scholarship for Girls')).toBeInTheDocument();
    });

    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalled();
  });
});
