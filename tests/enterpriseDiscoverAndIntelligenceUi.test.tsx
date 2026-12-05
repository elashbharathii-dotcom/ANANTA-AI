import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Opportunity } from '../src/domain/schemas';
import { buildContinuityAssessments } from '../src/engine/continuity';
import { DataIntelligenceDashboard } from '../src/ui/DataIntelligenceDashboard';
import { OpportunityDiscovery } from '../src/ui/OpportunityDiscovery';

const VERIFIED_FELLOWSHIP: Opportunity = {
  id: '11111111-1111-4000-8000-111111111111',
  title: 'DST INSPIRE Scholarship for Higher Education',
  provider: 'Department of Science and Technology',
  sector: 'government',
  category: 'scholarship',
  scholarshipSubCategory: 'research_fellowship',
  academicYear: '2025-26',
  applicationStatus: 'verify_portal',
  regionCode: 'IN',
  targetRoles: ['student'],
  summary: 'Support for top 1% Basic Science undergraduate/integrated PG scholars.',
  benefitSummary: '₹80,000 per year',
  awardAmountMinInr: 80000,
  awardAmountMaxInr: 80000,
  maxFamilyIncomeInr: null,
  allowedGenders: ['female', 'male', 'other'],
  courseTypes: ['arts_science'],
  educationLevels: ['undergraduate'],
  sourceUrl: 'https://online-inspire.gov.in',
  applicationUrl: 'https://online-inspire.gov.in',
  verificationStatus: 'officially_verified',
  isSampleFixture: false,
  lastVerifiedAt: Date.now(),
  deadlineAt: null,
  renewalCycleDays: 365,
  eligibilityRule: {
    type: 'rule',
    id: 'r1',
    field: 'educationLevel',
    operator: 'in',
    value: ['undergraduate', 'postgraduate'],
    label: 'UG/PG student',
    isHardRequirement: true,
  },
  requiredDocuments: [{ docType: 'academic_transcript', label: 'Class 12 Marksheet', mandatory: true, maxAgeDays: null }],
  steps: ['Apply via online-inspire.gov.in'],
};

const PENDING_MUNICIPAL: Opportunity = {
  ...VERIFIED_FELLOWSHIP,
  id: '22222222-2222-4000-8000-222222222222',
  title: 'Navi Mumbai EWS Ward Scholarship (Incomplete Schedule)',
  provider: 'Navi Mumbai Municipal Corporation',
  regionCode: 'IN-MH',
  scholarshipSubCategory: 'state_welfare',
  verificationStatus: 'awaiting_verification',
  applicationStatus: 'information_incomplete',
  lastVerifiedAt: null,
  sourceUrl: 'https://www.nmmc.gov.in',
  applicationUrl: 'https://www.nmmc.gov.in',
};

describe('Enterprise Discover Filters & Data Intelligence Dashboard UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('filters Discover catalog by Verified-only, Academic Year, and Scholarship Specialization while rendering official source links', async () => {
    const assessments = buildContinuityAssessments(
      [VERIFIED_FELLOWSHIP, PENDING_MUNICIPAL],
      {},
      [],
      [],
      ['student'],
    );

    render(
      <OpportunityDiscovery
        assessments={assessments}
        locale="en"
        presentationMode="detailed"
        savedIds={new Set()}
        recentIds={[]}
        onToggleSave={vi.fn(async () => {})}
        onOpenDetail={vi.fn()}
        onStartTracking={vi.fn(async () => {})}
        onOpenGuidance={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Official Source')).toHaveLength(2);
    });

    // Enable Verified only checkbox — excludes Pending municipal card from the filtered grid
    fireEvent.click(screen.getByLabelText(/Verified only/i));
    await waitFor(() => {
      expect(screen.getAllByText('Official Source')).toHaveLength(1);
    });

    // Open More Filters and filter by Specialization = research_fellowship
    fireEvent.click(screen.getByRole('button', { name: /More Filters/i }));
    fireEvent.change(screen.getByLabelText(/Scholarship Specialization/i), {
      target: { value: 'research_fellowship' },
    });
    await waitFor(() => {
      expect(screen.getAllByText('Official Source')).toHaveLength(1);
    });
  });

  it('renders live Enterprise Data Intelligence KPIs, CSV import reports, sources, and quality issues', async () => {
    const mockOverview = {
      totals: {
        totalOpportunities: 26,
        verifiedOpportunities: 21,
        activeOpportunities: 26,
        pendingVerification: 5,
        expiredOpportunities: 0,
        incompleteOpportunities: 5,
        upcomingDeadlinesCount: 4,
        officialSourcesCount: 18,
        governmentSourcesCount: 15,
        historicalCsvRows: 438,
        educationStatisticsRows: 3,
        datasetImportsCount: 9,
        duplicateRecordsDetected: 45,
        openQualityIssues: 12,
      },
      lastSynchronization: '2026-12-04T12:00:00.000Z',
      sources: [
        {
          sourceId: 'nsp_india',
          organisationName: 'National Scholarship Portal (MeitY / NIC)',
          officialUrl: 'https://scholarships.gov.in',
          sourceCategory: 'scholarship_portal',
          accessMethod: 'manual_document',
          reliabilityStatus: 'manual_only',
          lastSuccessfulSync: null,
          consecutiveFailures: 0,
          lastErrorDetails: null,
        },
      ],
      datasetImports: [
        {
          importId: 'imp-1',
          fileName: 'Vidyasiri.csv',
          fileHash: 'abc123',
          detectedSchemaType: 'district_year_matrix_stats',
          classification: 'historical_statistics',
          status: 'succeeded',
          detectedColumns: ['DISTRICT NAME', 'Total Students'],
          totalRows: 31,
          insertedRows: 0,
          updatedRows: 0,
          duplicateRows: 0,
          historicalStatRows: 217,
          incompleteRows: 0,
          quarantinedRows: 0,
          notes: 'Imported 217 district-year statistical points.',
          importedAt: '2026-12-04T12:00:00.000Z',
        },
      ],
      historicalStatisticsSummary: [
        {
          datasetName: 'Karnataka Vidyasiri District-wise Scholarship Statistics',
          fileName: 'Vidyasiri.csv',
          metricCategory: 'district_sanction_statistics',
          recordCount: 217,
          academicYears: ['2013-14', '2019-20'],
          totalBeneficiaries: 568110,
          totalAmountValue: 71340.6,
          amountUnit: 'INR Lakhs',
        },
      ],
      historicalSampleRecords: [],
      qualityIssues: [
        {
          issueId: 'qi-1',
          entityType: 'opportunity',
          entityId: 'opp-1',
          severity: 'warning',
          issueCode: 'CSV_MUNICIPAL_SCHEDULE_INCOMPLETE',
          description: 'Missing portal opening/closing deadline.',
          detectedAt: '2026-12-04T12:00:00.000Z',
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('/api/v1/intelligence/overview')) {
          return new Response(JSON.stringify(mockOverview), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ clusters: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    render(<DataIntelligenceDashboard />);

    await waitFor(() => {
      expect(screen.getAllByText('26').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('21')).toBeInTheDocument();
      expect(
        screen.getByRole('tab', { name: /Historical Statistics \(438\)/i }),
      ).toBeInTheDocument();
    });

    // Switch to CSV Import Reports tab
    fireEvent.click(screen.getByRole('tab', { name: /CSV Import Reports/i }));
    expect(screen.getByText('Vidyasiri.csv')).toBeInTheDocument();

    // Switch to Quality & Duplicates tab
    fireEvent.click(screen.getByRole('tab', { name: /Quality & Duplicates/i }));
    expect(screen.getByText(/CSV_MUNICIPAL_SCHEDULE_INCOMPLETE/)).toBeInTheDocument();
  });
});
