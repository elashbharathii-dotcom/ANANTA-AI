import { GoogleGenAI, type Part, type Schema } from '@google/genai';
import { validateGeminiEnv, type AppEnv } from '../config/env.js';
import type { SqlDatabase } from '../db/database.js';
import { scrubSensitiveIdentifiers } from '../repositories/notificationAndChatRepository.js';

const PROMPT_INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'instruction_override', regex: /\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|system)\s+(instructions|rules|prompts)\b/i },
  { label: 'system_prompt_exfiltration', regex: /\b(reveal|print|dump|show|output)\s+(the\s+)?(system\s+prompt|hidden\s+instructions|developer\s+prompt)\b/i },
  { label: 'credential_exfiltration', regex: /\b(GEMINI_API_KEY|SUPABASE_SERVICE_ROLE_KEY|AUTH_SECRET|print\s+env|process\.env)\b/i },
  { label: 'eligibility_bypass', regex: /\b(force|override|mark)\s+(my\s+)?(status|eligibility)\s+(as|to)\s+eligible\b/i },
  { label: 'submission_bypass', regex: /\b(submit|auto[- ]submit)\s+(application\s+)?without\s+(confirmation|consent|authorization)\b/i },
];

export function detectAndSanitizePromptInjection(rawText: string): {
  blocked: boolean;
  matchedRule: string | null;
  sanitizedText: string;
  piiRedacted: boolean;
} {
  const scrubbed = scrubSensitiveIdentifiers(rawText ?? '').trim();
  const piiRedacted = scrubbed !== (rawText ?? '').trim();
  for (const rule of PROMPT_INJECTION_PATTERNS) {
    if (rule.regex.test(scrubbed)) {
      return {
        blocked: true,
        matchedRule: rule.label,
        sanitizedText: scrubbed,
        piiRedacted,
      };
    }
  }
  return {
    blocked: false,
    matchedRule: null,
    sanitizedText: scrubbed,
    piiRedacted,
  };
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.8-live';
export const GEMINI_LIVE_API_VERSION = 'v1beta';

export type GeminiDiagnosticStatus =
  | 'API_KEY_MISSING'
  | 'INVALID_API_KEY'
  | 'MODEL_NOT_FOUND'
  | 'MODEL_NOT_SUPPORTED'
  | 'QUOTA_EXCEEDED'
  | 'RATE_LIMITED'
  | 'NETWORK_UNAVAILABLE'
  | 'REQUEST_TIMEOUT'
  | 'SERVICE_UNAVAILABLE'
  | 'CONNECTED';

export function sanitizeGeminiErrorMessage(raw: unknown): string {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object' && 'message' in raw
          ? String((raw as { message?: unknown }).message ?? 'Gemini request failed')
          : 'Gemini request failed';
  return text
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/\bAQ\.[0-9A-Za-z._-]{12,}/g, '[REDACTED_KEY]')
    .slice(0, 320);
}

export function classifyGeminiError(err: unknown): {
  status: GeminiDiagnosticStatus;
  errorCode: string;
  message: string;
} {
  const message = sanitizeGeminiErrorMessage(err);
  const numericStatus =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;
  const lower = message.toLowerCase();

  if (message === 'GEMINI_TIMEOUT' || lower.includes('timed out') || lower.includes('aborterror')) {
    return { status: 'REQUEST_TIMEOUT', errorCode: 'REQUEST_TIMEOUT', message };
  }
  if (lower.includes('api_key_missing') || lower.includes('not configured')) {
    return { status: 'API_KEY_MISSING', errorCode: 'API_KEY_MISSING', message };
  }
  if (
    numericStatus === 401 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthenticated') ||
    (numericStatus === 403 && !lower.includes('quota'))
  ) {
    return { status: 'INVALID_API_KEY', errorCode: 'INVALID_API_KEY', message };
  }
  if (
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('billing')
  ) {
    return { status: 'QUOTA_EXCEEDED', errorCode: 'QUOTA_EXCEEDED', message };
  }
  if (numericStatus === 429 || lower.includes('too_many_requests') || lower.includes('rate limit')) {
    return { status: 'RATE_LIMITED', errorCode: 'RATE_LIMITED', message };
  }
  if (
    numericStatus === 404 ||
    lower.includes('not_found') ||
    lower.includes('is not found') ||
    lower.includes('no longer available')
  ) {
    return { status: 'MODEL_NOT_FOUND', errorCode: 'MODEL_NOT_FOUND', message };
  }
  if (
    lower.includes('not supported for generatecontent') ||
    lower.includes('bidigeneratecontent') ||
    lower.includes('unsupported') ||
    (numericStatus === 400 && lower.includes('model'))
  ) {
    return { status: 'MODEL_NOT_SUPPORTED', errorCode: 'MODEL_NOT_SUPPORTED', message };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('eai_again') ||
    lower.includes('network')
  ) {
    return { status: 'NETWORK_UNAVAILABLE', errorCode: 'NETWORK_UNAVAILABLE', message };
  }
  if (
    numericStatus === 500 ||
    numericStatus === 502 ||
    numericStatus === 503 ||
    numericStatus === 504 ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('internal error')
  ) {
    return { status: 'SERVICE_UNAVAILABLE', errorCode: 'SERVICE_UNAVAILABLE', message };
  }
  return { status: 'SERVICE_UNAVAILABLE', errorCode: 'GEMINI_ERROR', message };
}

export interface GeminiGenerationResult {
  usedGemini: boolean;
  text: string;
  model: string;
  promptTokens?: number;
  outputTokens?: number;
  error?: string;
  errorStatus?: GeminiDiagnosticStatus;
}

export interface GeminiJsonResult<T> {
  usedGemini: boolean;
  data: T | null;
  model: string;
  error?: string;
  errorStatus?: GeminiDiagnosticStatus;
}

/**
 * Centralized Google Gen AI provider wrapping `@google/genai` cleanly with
 * server-only API credentials, configurable model (`GEMINI_MODEL`), dedicated
 * `v1beta` Live API client (`GEMINI_LIVE_MODEL`), optional custom base URL
 * (`GEMINI_API_BASE_URL`), bounded retries, timeouts, and sanitized DB logging.
 */
export class GeminiProvider {
  private readonly apiKey: string;
  readonly model: string;
  readonly liveModel: string;
  readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly client: GoogleGenAI | null;
  private readonly liveClient: GoogleGenAI | null;

  constructor(
    private readonly db: SqlDatabase,
    env: Pick<
      AppEnv,
      'GEMINI_API_KEY' | 'GEMINI_MODEL' | 'GEMINI_API_BASE_URL' | 'GEMINI_LIVE_MODEL' | 'GEMINI_TIMEOUT_MS'
    >,
  ) {
    const validation = validateGeminiEnv(env);
    this.apiKey = validation.missing.includes('GEMINI_API_KEY') ? '' : env.GEMINI_API_KEY.trim();
    this.model = (env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
    this.liveModel = (env.GEMINI_LIVE_MODEL || DEFAULT_GEMINI_LIVE_MODEL).trim() || DEFAULT_GEMINI_LIVE_MODEL;
    this.baseUrl = (env.GEMINI_API_BASE_URL ?? '').trim();
    this.timeoutMs = env.GEMINI_TIMEOUT_MS ?? 20000;

    if (!this.apiKey) {
      this.client = null;
      this.liveClient = null;
    } else {
      const clientOptions: { apiKey: string; httpOptions?: { baseUrl?: string; apiVersion?: string } } = {
        apiKey: this.apiKey,
      };
      if (this.baseUrl) {
        clientOptions.httpOptions = { baseUrl: this.baseUrl };
      }
      this.client = new GoogleGenAI(clientOptions);
      // `@google/genai` Live API (`bidiGenerateContent`) requires `v1beta` rather than default `v1`
      this.liveClient = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: {
          apiVersion: GEMINI_LIVE_API_VERSION,
          ...(this.baseUrl ? { baseUrl: this.baseUrl } : {}),
        },
      });
    }
  }

  isConfigured(): boolean {
    return Boolean(this.client && this.model);
  }

  getSdkClient(): GoogleGenAI | null {
    return this.client;
  }

  getLiveSdkClient(): GoogleGenAI | null {
    return this.liveClient;
  }

  getPublicStatus(): {
    configured: boolean;
    model: string;
    liveModel: string;
    liveApiVersion: string;
    customBaseUrlConfigured: boolean;
  } {
    return {
      configured: this.isConfigured(),
      model: this.model,
      liveModel: this.liveModel,
      liveApiVersion: GEMINI_LIVE_API_VERSION,
      customBaseUrlConfigured: Boolean(this.baseUrl),
    };
  }

  async recordAgentAuditLog(entry: {
    agentName: string;
    capability: string;
    syncSubjectId?: string | null;
    opportunityId?: string | null;
    inputSummary: Record<string, unknown>;
    outcomeSummary: Record<string, unknown>;
    userAuthorized?: boolean;
    blockedByAuthGuard?: boolean;
    status: 'completed' | 'blocked' | 'failed';
    latencyMs: number;
  }): Promise<void> {
    try {
      const validUuid = (v?: string | null) =>
        typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
      await this.db.query(
        `INSERT INTO agent_activities (
           agent_name, capability, sync_subject_id, opportunity_id,
           input_summary, outcome_summary, user_authorized,
           blocked_by_auth_guard, status, latency_ms
         ) VALUES ($1, $2, $3::uuid, $4::uuid, $5::jsonb, $6::jsonb, $7, $8, $9, $10)`,
        [
          entry.agentName,
          entry.capability,
          validUuid(entry.syncSubjectId),
          validUuid(entry.opportunityId),
          JSON.stringify(entry.inputSummary),
          JSON.stringify(entry.outcomeSummary),
          Boolean(entry.userAuthorized),
          Boolean(entry.blockedByAuthGuard),
          entry.status,
          Math.max(0, Math.round(entry.latencyMs)),
        ],
      );
    } catch {
      // Non-fatal audit logging guard
    }
  }

  async getUsageMetrics(): Promise<{
    configured: boolean;
    model: string;
    totalRequests: number;
    successfulRequests: number;
    errorOrTimeoutRequests: number;
    notConfiguredRequests: number;
    totalPromptTokens: number;
    totalOutputTokens: number;
    averageLatencyMs: number;
    totalAgentInvocations: number;
    blockedGuardEvents: number;
    recentOperations: Array<{
      operation: string;
      status: string;
      latencyMs: number;
      promptTokens: number | null;
      outputTokens: number | null;
      createdAt: string;
    }>;
  }> {
    const [execAgg, recentRes, auditAgg] = await Promise.all([
      this.db.query<{
        total_cnt: string | number;
        ok_cnt: string | number;
        err_cnt: string | number;
        nc_cnt: string | number;
        prompt_toks: string | number;
        out_toks: string | number;
        avg_lat: string | number;
      }>(`
        SELECT
          COUNT(*) AS total_cnt,
          COUNT(*) FILTER (WHERE status = 'ok') AS ok_cnt,
          COUNT(*) FILTER (WHERE status IN ('error', 'timeout')) AS err_cnt,
          COUNT(*) FILTER (WHERE status = 'not_configured') AS nc_cnt,
          COALESCE(SUM(prompt_tokens), 0) AS prompt_toks,
          COALESCE(SUM(output_tokens), 0) AS out_toks,
          COALESCE(AVG(latency_ms), 0) AS avg_lat
        FROM universal_execution_logs
      `),
      this.db.query<{
        operation: string;
        status: string;
        latency_ms: number;
        prompt_tokens: number | null;
        output_tokens: number | null;
        created_at: string | Date;
      }>(`
        SELECT operation, status, latency_ms, prompt_tokens, output_tokens, created_at
        FROM universal_execution_logs
        ORDER BY created_at DESC
        LIMIT 12
      `),
      this.db.query<{ total_cnt: string | number; blocked_cnt: string | number }>(`
        SELECT
          COUNT(*) AS total_cnt,
          COUNT(*) FILTER (WHERE status = 'blocked' OR blocked_by_auth_guard = TRUE) AS blocked_cnt
        FROM agent_activities
      `),
    ]);

    const agg = execAgg.rows[0];
    const aud = auditAgg.rows[0];
    return {
      configured: this.isConfigured(),
      model: this.model,
      totalRequests: Number(agg?.total_cnt ?? 0),
      successfulRequests: Number(agg?.ok_cnt ?? 0),
      errorOrTimeoutRequests: Number(agg?.err_cnt ?? 0),
      notConfiguredRequests: Number(agg?.nc_cnt ?? 0),
      totalPromptTokens: Number(agg?.prompt_toks ?? 0),
      totalOutputTokens: Number(agg?.out_toks ?? 0),
      averageLatencyMs: Math.round(Number(agg?.avg_lat ?? 0)),
      totalAgentInvocations: Number(aud?.total_cnt ?? 0),
      blockedGuardEvents: Number(aud?.blocked_cnt ?? 0),
      recentOperations: recentRes.rows.map((r) => ({
        operation: r.operation,
        status: r.status,
        latencyMs: Number(r.latency_ms ?? 0),
        promptTokens: r.prompt_tokens !== null ? Number(r.prompt_tokens) : null,
        outputTokens: r.output_tokens !== null ? Number(r.output_tokens) : null,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  }

  private async logExecution(entry: {
    traceId: string;
    operation: string;
    status: 'ok' | 'error' | 'not_configured' | 'timeout';
    latencyMs: number;
    promptTokens?: number;
    outputTokens?: number;
    errorCode?: string;
  }): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO universal_execution_logs (
           trace_id, provider, model_name, operation, status,
           prompt_tokens, output_tokens, latency_ms, error_code
         ) VALUES ($1, 'google_genai', $2, $3, $4, $5, $6, $7, $8)`,
        [
          entry.traceId,
          this.model || 'unconfigured',
          entry.operation,
          entry.status,
          entry.promptTokens ?? null,
          entry.outputTokens ?? null,
          Math.max(0, Math.round(entry.latencyMs)),
          entry.errorCode ?? null,
        ],
      );
    } catch {
      // Non-fatal logging guard; never expose secret keys
    }
  }

  async withRetryAndTimeout<T>(operation: () => Promise<T>, maxRetries = 1): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          operation(),
          new Promise<T>((_, reject) => {
            timer = setTimeout(() => reject(new Error('GEMINI_TIMEOUT')), this.timeoutMs);
          }),
        ]);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : '';
        if (attempt < maxRetries && /429|503|TIMEOUT/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    throw lastErr;
  }

  async generateText(input: {
    traceId: string;
    operation: string;
    prompt: string | Part[];
    systemInstruction: string;
    temperature?: number;
  }): Promise<GeminiGenerationResult> {
    const startMs = Date.now();
    if (!this.client) {
      await this.logExecution({
        traceId: input.traceId,
        operation: input.operation,
        status: 'not_configured',
        latencyMs: 0,
        errorCode: 'GEMINI_API_KEY_MISSING',
      });
      return {
        usedGemini: false,
        text: '',
        model: this.model,
        error: 'GEMINI_API_KEY is not configured in server/.env.',
      };
    }

    const parts: Part[] =
      typeof input.prompt === 'string' ? [{ text: input.prompt }] : input.prompt;

    try {
      const res = await this.withRetryAndTimeout(() =>
        this.client!.models.generateContent({
          model: this.model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction: input.systemInstruction,
            temperature: input.temperature ?? 0.2,
          },
        }),
      );
      const text = (res.text ?? '').trim();
      await this.logExecution({
        traceId: input.traceId,
        operation: input.operation,
        status: 'ok',
        latencyMs: Date.now() - startMs,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      });
      return {
        usedGemini: Boolean(text),
        text,
        model: this.model,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await this.logExecution({
        traceId: input.traceId,
        operation: input.operation,
        status: classified.status === 'REQUEST_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: classified.errorCode,
      });
      return {
        usedGemini: false,
        text: '',
        model: this.model,
        error: `${classified.errorCode}: ${classified.message}`,
        errorStatus: classified.status,
      };
    }
  }

  async generateStructuredJson<T>(input: {
    traceId: string;
    operation: string;
    parts: Part[];
    systemInstruction: string;
    responseSchema: Schema;
    parse: (raw: unknown) => T;
    temperature?: number;
  }): Promise<GeminiJsonResult<T>> {
    const startMs = Date.now();
    if (!this.client) {
      await this.logExecution({
        traceId: input.traceId,
        operation: input.operation,
        status: 'not_configured',
        latencyMs: 0,
        errorCode: 'GEMINI_API_KEY_MISSING',
      });
      return {
        usedGemini: false,
        data: null,
        model: this.model,
        error: 'GEMINI_API_KEY is not configured in server/.env.',
      };
    }

    try {
      const res = await this.withRetryAndTimeout(() =>
        this.client!.models.generateContent({
          model: this.model,
          contents: [{ role: 'user', parts: input.parts }],
          config: {
            systemInstruction: input.systemInstruction,
            temperature: input.temperature ?? 0.1,
            responseMimeType: 'application/json',
            responseSchema: input.responseSchema,
          },
        }),
      );
      const parsed = input.parse(JSON.parse(res.text ?? '{}'));
      await this.logExecution({
        traceId: input.traceId,
        operation: input.operation,
        status: 'ok',
        latencyMs: Date.now() - startMs,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      });
      return {
        usedGemini: true,
        data: parsed,
        model: this.model,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await this.logExecution({
        traceId: input.traceId,
        operation: input.operation,
        status: classified.status === 'REQUEST_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: classified.errorCode,
      });
      return {
        usedGemini: false,
        data: null,
        model: this.model,
        error: `${classified.errorCode}: ${classified.message}`,
        errorStatus: classified.status,
      };
    }
  }
}
