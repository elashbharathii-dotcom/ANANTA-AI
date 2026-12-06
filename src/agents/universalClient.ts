import { apiUrl, isHtmlContentType, safeParseJsonResponse } from '../config/api';
import { scrubFreeTextPii } from '../engine/privacyGate';

export interface UploadedUniversalFilePayload {
  name: string;
  mimeType: string;
  base64: string;
  byteSize: number;
}

export interface UniversalStageItem {
  stageOrder: number;
  agentName: string;
  status: 'pending' | 'running' | 'completed' | 'blocked' | 'failed';
  label?: string;
  summary: string;
  durationMs?: number;
}

export interface UniversalProcessResult {
  sessionId: string | null;
  traceId: string;
  geminiUsed: boolean;
  geminiModel: string;
  geminiConfigured: boolean;
  documentConsentApplied: boolean;
  understanding: {
    intent: string;
    domain: string;
    user_goal: string;
    input_summary: string;
    extracted_entities: Array<{ type: string; value: string; source: string; verified: boolean }>;
    extracted_facts: Array<{
      key: string;
      label: string;
      value: string;
      category: 'explicit_fact' | 'ai_interpretation' | 'unverified_information';
      sourceRef?: string;
    }>;
    relevant_dates: string[];
    financial_information: string[];
    eligibility_requirements: string[];
    missing_information: string[];
    risk_flags: string[];
    recommended_actions: Array<{
      actionId: string;
      title: string;
      description: string;
      toolName?: string;
      toolArgs?: Record<string, unknown>;
      requiresConfirmation: boolean;
      externalUrl?: string;
    }>;
    required_tools: string[];
    source_requirements: string[];
    confidence: number;
    requires_user_confirmation: boolean;
  };
  agentTasks: UniversalStageItem[];
  toolExecutions: Array<{ toolName: string; executed: boolean; confirmationRequired: boolean }>;
  scholarshipMatches: Array<{
    id: string;
    title: string;
    provider: string;
    benefit: string;
    status: 'eligible' | 'possibly_eligible' | 'more_information_required' | 'not_eligible';
    label: string;
    reasons: string[];
    missingFields: string[];
    missingDocuments: string[];
    officialUrl: string;
  }>;
  sourceReferences: Array<{ title: string; url: string; verificationStatus: string }>;
  finalSynthesis: string;
  isSampleDemo: boolean;
}

export interface UniversalStatusResponse {
  available: boolean;
  geminiConfigured: boolean;
  model: string;
  liveModel: string;
  tools: string[];
  domains: Array<{ domainId: string; title: string; active: boolean; safetyPolicy: string }>;
  connectivity?: {
    geminiConfigured: boolean;
    connected: boolean;
    status?: string;
    liveSupported?: boolean;
    error: string | null;
    checkedAt: string;
  } | null;
}

export async function fileToUniversalPayload(file: File): Promise<UploadedUniversalFilePayload> {
  if (file.size <= 0 || file.size > 10 * 1024 * 1024) {
    throw new Error(`"${file.name}" must be between 1 byte and 10 MB.`);
  }
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 8192;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return {
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    base64: btoa(binary),
    byteSize: file.size,
  };
}

export async function fetchUniversalStatus(probe = false): Promise<UniversalStatusResponse> {
  try {
    const res = await fetch(apiUrl(`/api/v1/universal/status${probe ? '?probe=true' : ''}`), {
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) {
      return { available: false, geminiConfigured: false, model: '', liveModel: '', tools: [], domains: [], connectivity: null };
    }
    const json = await safeParseJsonResponse<Omit<UniversalStatusResponse, 'available'>>(res);
    return { available: true, ...json };
  } catch {
    return { available: false, geminiConfigured: false, model: '', liveModel: '', tools: [], domains: [], connectivity: null };
  }
}

export async function runUniversalStream(input: {
  text: string;
  voiceTranscript?: string;
  audio?: UploadedUniversalFilePayload;
  files: UploadedUniversalFilePayload[];
  language: 'en' | 'ta';
  documentConsentGranted: boolean;
  aiConsentGranted: boolean;
  persistSession: boolean;
  scrubbedProfile?: Record<string, unknown>;
  syncSubjectId?: string;
  authToken?: string | null;
  onStageEvent?: (evt: {
    stageOrder: number;
    agentName: string;
    status: 'running' | 'completed' | 'blocked';
    label: string;
    detail: string;
  }) => void;
  onToolEvent?: (evt: { toolName: string; status: string }) => void;
}): Promise<UniversalProcessResult> {
  const { cleaned } = scrubFreeTextPii(input.text);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (input.authToken) headers.authorization = `Bearer ${input.authToken}`;
  if (input.syncSubjectId) headers['x-sync-subject-id'] = input.syncSubjectId;

  const res = await fetch(apiUrl('/api/v1/universal/process/stream'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      text: cleaned,
      voiceTranscript: input.voiceTranscript ? scrubFreeTextPii(input.voiceTranscript).cleaned : undefined,
      audio: input.audio,
      files: input.files,
      language: input.language,
      documentConsentGranted: input.documentConsentGranted,
      aiConsentGranted: input.aiConsentGranted,
      persistSession: input.persistSession,
      scrubbedProfile: input.scrubbedProfile,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`Universal intelligence server returned HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: UniversalProcessResult | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      const eventLine = frame.split('\n').find((l) => l.startsWith('event:'));
      const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
      if (!eventLine || !dataLine) continue;
      const evtName = eventLine.slice(6).trim();
      const parsed = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
      if (evtName === 'stage') {
        input.onStageEvent?.(
          parsed as {
            stageOrder: number;
            agentName: string;
            status: 'running' | 'completed' | 'blocked';
            label: string;
            detail: string;
          },
        );
      } else if (evtName === 'tool') {
        input.onToolEvent?.(parsed as { toolName: string; status: string });
      } else if (evtName === 'final') {
        finalPayload = parsed as unknown as UniversalProcessResult;
      } else if (evtName === 'error') {
        throw new Error(String(parsed.message ?? 'Universal processing failed'));
      }
    }
  }

  if (!finalPayload) {
    throw new Error('Incomplete response from Universal Intelligence stream.');
  }
  return finalPayload;
}

export async function runUniversalHackathonDemo(input: {
  syncSubjectId?: string;
  authToken?: string | null;
}): Promise<{ demoBanner: string; demoStudent: string; result: UniversalProcessResult }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (input.authToken) headers.authorization = `Bearer ${input.authToken}`;
  if (input.syncSubjectId) headers['x-sync-subject-id'] = input.syncSubjectId;
  const res = await fetch(apiUrl('/api/v1/universal/demo'), { method: 'POST', headers, body: '{}' });
  if (!res.ok) throw new Error('Hackathon sample demonstration request failed.');
  return safeParseJsonResponse<{
    demoBanner: string;
    demoStudent: string;
    result: UniversalProcessResult;
  }>(res);
}

export async function executeUniversalToolAction(input: {
  sessionId?: string | null;
  toolName: string;
  args: Record<string, unknown>;
  userConfirmed: boolean;
  syncSubjectId?: string;
  authToken?: string | null;
}): Promise<{
  toolName: string;
  executed: boolean;
  confirmationRequired: boolean;
  result: Record<string, unknown>;
}> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (input.authToken) headers.authorization = `Bearer ${input.authToken}`;
  if (input.syncSubjectId) headers['x-sync-subject-id'] = input.syncSubjectId;

  const res = await fetch(apiUrl('/api/v1/universal/execute-tool'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId: input.sessionId ?? undefined,
      toolName: input.toolName,
      args: input.args,
      userConfirmed: input.userConfirmed,
    }),
  });
  if (!res.ok) throw new Error(`Tool "${input.toolName}" returned HTTP ${res.status}`);
  return safeParseJsonResponse<{
    toolName: string;
    executed: boolean;
    confirmationRequired: boolean;
    result: Record<string, unknown>;
  }>(res);
}
