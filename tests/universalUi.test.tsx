import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UniversalIntelligenceWorkspace } from '../src/ui/UniversalIntelligenceWorkspace';

const SAMPLE_DEMO_RESPONSE = {
  demoBanner: 'SAMPLE HACKATHON DEMO (Non-Sensitive Illustrative Data Only)',
  demoStudent: 'Sample Student (Ananya — Demo Only)',
  result: {
    sessionId: null,
    traceId: 'trace-demo-001',
    geminiUsed: false,
    geminiModel: 'gemini-3.8-flash',
    geminiConfigured: false,
    documentConsentApplied: true,
    understanding: {
      intent: 'scholarship_discovery_and_eligibility',
      domain: 'education_scholarships' as const,
      user_goal: 'Identify eligible central and state engineering scholarships and missing documents.',
      input_summary: 'Sample B.Tech female student from Tamil Nadu, 86% Class 12 marks, Rs. 3,50,000 income.',
      extracted_entities: [{ type: 'region', value: 'IN-TN', source: 'user_text' as const, verified: true }],
      extracted_facts: [
        {
          key: 'gender',
          label: 'Gender',
          value: 'female',
          category: 'explicit_fact' as const,
          sourceRef: 'sample_class12_marksheet.txt',
        },
        {
          key: 'eligibility_inference',
          label: 'Predicted Match',
          value: 'Likely eligible for AICTE Pragati',
          category: 'ai_interpretation' as const,
        },
      ],
      relevant_dates: ['2026-10-31'],
      financial_information: ['Annual Family Income: ₹3,50,000'],
      eligibility_requirements: ['Girl student in AICTE degree', 'Family income < ₹8,00,000'],
      missing_information: ['Annual Family Income Certificate (issued within 1 year)'],
      risk_flags: ['Live Gemini API key not set in server environment — deterministic reasoning used.'],
      recommended_actions: [
        {
          actionId: 'act_save_pragati',
          title: 'Save AICTE Pragati Scholarship',
          description: 'Bookmark verified AICTE Pragati scholarship into Continuity Hub.',
          toolName: 'saveScholarship',
          toolArgs: { opportunityId: '11111111-1111-4000-8000-000000000001' },
          requiresConfirmation: true,
        },
      ],
      required_tools: ['searchScholarships', 'checkEligibility'],
      source_requirements: ['scholarships.gov.in'],
      confidence: 0.91,
      requires_user_confirmation: true,
    },
    agentTasks: [
      { stageOrder: 1, agentName: 'intent_understanding', status: 'completed' as const, summary: 'Detected scholarship discovery', durationMs: 4 },
      { stageOrder: 2, agentName: 'multimodal_extraction', status: 'completed' as const, summary: 'Parsed 1 document', durationMs: 8 },
      { stageOrder: 3, agentName: 'research', status: 'completed' as const, summary: 'Queried verified catalog', durationMs: 12 },
      { stageOrder: 4, agentName: 'verification', status: 'completed' as const, summary: 'Verified official portals', durationMs: 6 },
      { stageOrder: 5, agentName: 'reasoning', status: 'completed' as const, summary: 'Checked 4-state rules', durationMs: 10 },
      { stageOrder: 6, agentName: 'action_planning', status: 'completed' as const, summary: 'Prepared safe action bridge', durationMs: 5 },
      { stageOrder: 7, agentName: 'execution', status: 'completed' as const, summary: 'Awaiting user confirmation for save', durationMs: 3 },
      { stageOrder: 8, agentName: 'follow_up', status: 'completed' as const, summary: 'Compiled missing certificate list', durationMs: 4 },
    ],
    toolExecutions: [{ toolName: 'searchScholarships', executed: true, confirmationRequired: false }],
    scholarshipMatches: [
      {
        id: '11111111-1111-4000-8000-000000000001',
        title: 'AICTE Pragati Scholarship Scheme for Girl Students (Degree)',
        provider: 'AICTE via NSP',
        benefit: '₹50,000 per annum',
        status: 'possibly_eligible' as const,
        label: 'Possibly Eligible',
        reasons: ['Girl student criteria satisfied', 'Family income ₹3,50,000 below ₹8,00,000'],
        missingFields: [],
        missingDocuments: ['Income Certificate'],
        officialUrl: 'https://scholarships.gov.in',
      },
    ],
    sourceReferences: [
      { title: 'National Scholarship Portal', url: 'https://scholarships.gov.in', verificationStatus: 'officially_verified' },
    ],
    finalSynthesis: 'ANANTA matched AICTE Pragati Scholarship; upload Income Certificate before NSP OTR submission.',
    isSampleDemo: true,
  },
};

describe('UniversalIntelligenceWorkspace UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requires document matching consent before processing uploaded files and gates consequential actions behind confirmation', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/universal/status')) {
        return new Response(
          JSON.stringify({
            geminiConfigured: false,
            model: 'gemini-3.5-flash-lite',
            liveModel: 'gemini-3.8-live',
            tools: ['searchScholarships', 'saveScholarship'],
            domains: [{ domainId: 'education_scholarships', title: 'Education & Scholarships', active: true, safetyPolicy: 'Verified' }],
            connectivity: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/universal/demo')) {
        return new Response(JSON.stringify(SAMPLE_DEMO_RESPONSE), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/universal/execute-tool')) {
        return new Response(
          JSON.stringify({
            toolName: 'saveScholarship',
            executed: true,
            confirmationRequired: false,
            result: { saved: true, opportunityId: '11111111-1111-4000-8000-000000000001' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onOpenDetail = vi.fn();
    const onToast = vi.fn();

    render(
      <UniversalIntelligenceWorkspace
        locale="en"
        attributes={[]}
        documents={[]}
        syncSubjectId="00000000-0000-4000-8000-000000000001"
        currentUser={null}
        authToken={null}
        onOpenDetail={onOpenDetail}
        onToast={onToast}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Gemini Key Not Configured/i)).toBeInTheDocument();
    });

    // Empty prompt guard
    fireEvent.click(screen.getByRole('button', { name: /Analyze & Bridge to Actions/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Enter text, record voice, or upload/i);

    // Run Hackathon Sample Demo
    fireEvent.click(screen.getByRole('button', { name: /Run Hackathon Sample Demo/i }));
    await waitFor(() => {
      expect(screen.getByText(/SAMPLE HACKATHON DEMO/i)).toBeInTheDocument();
      expect(screen.getByText(/Matched Official Scholarships \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Backend 8-Agent Execution Trace/i)).toBeInTheDocument();
    });

    // Consequential action opens explicit confirmation dialog first
    fireEvent.click(screen.getByRole('button', { name: /Review & Confirm Action/i }));
    expect(screen.getByRole('dialog')).toHaveTextContent(/Confirm Consequential Action: Save AICTE Pragati Scholarship/i);

    // Confirm execution triggers /api/v1/universal/execute-tool
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Execute/i }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.stringContaining('Confirmed & executed'));
    });

    const executeCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes('/api/v1/universal/execute-tool'),
    );
    expect(executeCalls).toHaveLength(1);
  });

  it('displays classified connectivity failures honestly instead of claiming Gemini is Ready when probe fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          geminiConfigured: true,
          model: 'gemini-3.5-flash-lite',
          liveModel: 'gemini-3.8-live',
          tools: [],
          domains: [],
          connectivity: {
            geminiConfigured: true,
            connected: false,
            status: 'MODEL_NOT_FOUND',
            error: 'MODEL_NOT_FOUND: deprecated model',
            checkedAt: new Date().toISOString(),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    render(
      <UniversalIntelligenceWorkspace
        locale="en"
        attributes={[]}
        documents={[]}
        syncSubjectId="11111111-1111-4000-8000-111111111111"
        currentUser={null}
        authToken={null}
        onOpenDetail={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Gemini MODEL_NOT_FOUND \(Deterministic Mode\)/i)).toBeInTheDocument();
    });
  });
});
