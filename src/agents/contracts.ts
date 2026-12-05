import type {
  ConsentGrant,
  LocaleCode,
} from '../domain/schemas';

export type AgentId =
  | 'profile_intelligence'
  | 'opportunity_discovery'
  | 'eligibility_intelligence'
  | 'document_intelligence'
  | 'application_assistance'
  | 'opportunity_continuity'
  | 'deadline_monitoring'
  | 'application_tracking';

export interface OrchestratorBudget {
  traceId: string;
  maxHops: number;
  visitedAgents: AgentId[];
  timeoutMs: number;
  maxRetries: number;
}

export type ExecutionMode = 'deterministic_local' | 'ai_model';

export interface AgentError {
  code:
    | 'TIMEOUT'
    | 'CONSENT_REQUIRED'
    | 'VAULT_LOCKED'
    | 'LOOP_GUARD'
    | 'INVALID_INPUT'
    | 'PROVIDER_ERROR';
  message: string;
}

export interface AgentRequest<TPayload> {
  traceId: string;
  caller: 'ananta_core';
  targetAgent: AgentId;
  locale: LocaleCode;
  presentationMode: 'simple' | 'detailed';
  budget: OrchestratorBudget;
  consent?: ConsentGrant | null;
  payload: TPayload;
}

export interface AgentResponse<TResult> {
  traceId: string;
  agent: AgentId;
  ok: boolean;
  executionMode: ExecutionMode;
  durationMs: number;
  data?: TResult;
  error?: AgentError;
}

export function createOrchestratorBudget(
  overrides?: Partial<OrchestratorBudget>,
): OrchestratorBudget {
  return {
    traceId: `trace_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    maxHops: 4,
    visitedAgents: [],
    timeoutMs: 8000,
    maxRetries: 1,
    ...overrides,
  };
}
