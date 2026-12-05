import type { IntegrationMode } from '../domain/contracts.js';

export interface SubmissionExecutionInput {
  opportunityId: string;
  schemeCode: string;
  portalName: string;
  destinationUrl: string;
  integrationMode: IntegrationMode;
  idempotencyKey: string;
  termsAllowAutomation: boolean;
  explicitFinalConfirmation: boolean;
  acceptedDeclarations: boolean;
  // Minimized validated payload only (no raw vault files/passwords)
  mappedFields: Record<string, string | number | boolean | string[]>;
}

export interface SubmissionExecutionResult {
  submitted: boolean;
  portalStatus: 'submitted' | 'awaiting_final_confirmation' | 'submission_failed';
  applicationId: string | null;
  receiptReference: string | null;
  requiresHumanGate?: 'captcha_or_otp' | 'manual_portal_submission' | null;
  destinationUrl: string;
  message: string;
  errorCode?: string;
}

export interface OfficialApiAdapter {
  readonly adapterId: string;
  readonly schemeCodePattern?: RegExp;
  submit(input: SubmissionExecutionInput): Promise<{
    accepted: boolean;
    applicationId?: string;
    receiptReference?: string;
    errorCode?: string;
    message?: string;
  }>;
}

/**
 * Sandbox/Mock adapter strictly for automated testing of Type A Official API submission,
 * receipt persistence, and failure rollback. Never represents a live government NSP integration.
 */
export class MockAuthorizedScholarshipApi implements OfficialApiAdapter {
  readonly adapterId = 'mock_authorized_scholarship_api';
  private readonly acceptedKeys = new Set<string>();

  constructor(private readonly simulateFailure = false) {}

  async submit(input: SubmissionExecutionInput) {
    if (this.simulateFailure) {
      return {
        accepted: false,
        errorCode: 'PORTAL_UPSTREAM_503',
        message: 'Simulated upstream official API 503 error — application NOT submitted.',
      };
    }
    this.acceptedKeys.add(input.idempotencyKey);
    const suffix = input.idempotencyKey.slice(0, 8).toUpperCase();
    return {
      accepted: true,
      applicationId: `SANDBOX-APP-${suffix}`,
      receiptReference: `MOCK-RCPT-${suffix}`,
      message: 'Accepted by sandbox mock official API adapter.',
    };
  }
}

export async function executePortalAdapter(
  input: SubmissionExecutionInput,
  officialApiAdapters: readonly OfficialApiAdapter[] = [],
): Promise<SubmissionExecutionResult> {
  if (!input.explicitFinalConfirmation || !input.acceptedDeclarations) {
    return {
      submitted: false,
      portalStatus: 'awaiting_final_confirmation',
      applicationId: null,
      receiptReference: null,
      destinationUrl: input.destinationUrl,
      message:
        'Explicit final user confirmation and manual acceptance of legal declarations are required before submission.',
      errorCode: 'FINAL_CONFIRMATION_REQUIRED',
    };
  }

  // Category A: Official API
  if (input.integrationMode === 'official_api') {
    const adapter = officialApiAdapters.find(
      (a) => !a.schemeCodePattern || a.schemeCodePattern.test(input.schemeCode),
    );
    if (!adapter) {
      return {
        submitted: false,
        portalStatus: 'submission_failed',
        applicationId: null,
        receiptReference: null,
        destinationUrl: input.destinationUrl,
        message:
          'No authorised Official API adapter is connected for this portal yet. Please use Guided Official Portal mode.',
        errorCode: 'OFFICIAL_API_NOT_CONFIGURED',
      };
    }

    try {
      const apiRes = await adapter.submit(input);
      if (!apiRes.accepted || !apiRes.receiptReference || !apiRes.applicationId) {
        return {
          submitted: false,
          portalStatus: 'submission_failed',
          applicationId: null,
          receiptReference: null,
          destinationUrl: input.destinationUrl,
          message:
            apiRes.message ?? 'Official portal API rejected submission without receipt confirmation.',
          errorCode: apiRes.errorCode ?? 'API_SUBMISSION_REJECTED',
        };
      }

      return {
        submitted: true,
        portalStatus: 'submitted',
        applicationId: apiRes.applicationId,
        receiptReference: apiRes.receiptReference,
        requiresHumanGate: null,
        destinationUrl: input.destinationUrl,
        message: `Application submitted via ${adapter.adapterId} with receipt ${apiRes.receiptReference}.`,
      };
    } catch (err) {
      return {
        submitted: false,
        portalStatus: 'submission_failed',
        applicationId: null,
        receiptReference: null,
        destinationUrl: input.destinationUrl,
        message: err instanceof Error ? err.message : 'Official API transport failure.',
        errorCode: 'API_TRANSPORT_ERROR',
      };
    }
  }

  // Category B: Authorised Portal Automation (strictly blocked unless portal terms permit, never bypasses CAPTCHA/OTP)
  if (input.integrationMode === 'authorised_portal') {
    if (!input.termsAllowAutomation) {
      return {
        submitted: false,
        portalStatus: 'awaiting_final_confirmation',
        applicationId: null,
        receiptReference: null,
        requiresHumanGate: 'manual_portal_submission',
        destinationUrl: input.destinationUrl,
        message:
          'Portal terms do not authorise automated browser submission. Falling back to guided official portal submission.',
        errorCode: 'AUTOMATION_NOT_PERMITTED',
      };
    }
    return {
      submitted: false,
      portalStatus: 'awaiting_final_confirmation',
      applicationId: null,
      receiptReference: null,
      requiresHumanGate: 'captcha_or_otp',
      destinationUrl: input.destinationUrl,
      message:
        'Human verification required: ANANTA AI never bypasses CAPTCHA, OTP, or biometric login. Complete verification on the official portal and record your receipt.',
    };
  }

  // Category C: Unsupported Portal (Guided preparation + user-confirmed official portal handoff)
  return {
    submitted: false,
    portalStatus: 'awaiting_final_confirmation',
    applicationId: null,
    receiptReference: null,
    requiresHumanGate: 'manual_portal_submission',
    destinationUrl: input.destinationUrl,
    message:
      'Prepared application ready for guided submission on the official portal. Submit directly on the official portal and record your receipt reference.',
  };
}
