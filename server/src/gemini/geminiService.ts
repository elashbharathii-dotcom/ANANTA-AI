import {
  GoogleGenAI,
  Modality,
  Type,
  type Content,
  type FunctionDeclaration,
  type LiveCallbacks,
  type Part,
  type Schema,
  type Session,
} from '@google/genai';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import type { SqlDatabase } from '../db/database.js';
import { validateGeminiEnv, type AppEnv } from '../config/env.js';
import {
  classifyGeminiError,
  DEFAULT_GEMINI_LIVE_MODEL,
  DEFAULT_GEMINI_MODEL,
  GEMINI_LIVE_API_VERSION,
  sanitizeGeminiErrorMessage,
  type GeminiDiagnosticStatus,
} from './geminiProvider.js';
import {
  ALLOWED_UNIVERSAL_MIME_TYPES,
  MAX_UNIVERSAL_FILE_BYTES,
  UniversalUnderstandingSchema,
  type UploadedMultimodalFile,
  type UniversalUnderstanding,
} from './schemas.js';

export interface GeminiConnectivityReport {
  geminiConfigured: boolean;
  connected: boolean;
  status: GeminiDiagnosticStatus;
  model: string;
  liveModel: string;
  liveSupported?: boolean;
  liveApiVersion?: string;
  latencyMs?: number;
  cached?: boolean;
  error: string | null;
  checkedAt: string;
}

const CONNECTIVITY_CACHE_TTL_MS = 60_000;

export interface ParsedMultimodalDocument {
  name: string;
  mimeType: string;
  byteSize: number;
  extractedText: string;
  inlinePart: Part | null;
  warnings: string[];
}

export const GEMINI_UNIVERSAL_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    intent: { type: Type.STRING },
    domain: {
      type: Type.STRING,
      enum: [
        'education_scholarships',
        'government_welfare',
        'public_services',
        'accessibility_assistance',
        'emergency_navigation',
        'healthcare_navigation',
        'general',
      ],
    },
    user_goal: { type: Type.STRING },
    input_summary: { type: Type.STRING },
    extracted_entities: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING },
          value: { type: Type.STRING },
          source: {
            type: Type.STRING,
            enum: ['explicit_document', 'user_text', 'voice', 'profile', 'inferred'],
          },
          verified: { type: Type.BOOLEAN },
        },
        required: ['type', 'value'],
      },
    },
    extracted_facts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          key: { type: Type.STRING },
          label: { type: Type.STRING },
          value: { type: Type.STRING },
          category: {
            type: Type.STRING,
            enum: ['explicit_fact', 'ai_interpretation', 'unverified_information'],
          },
          sourceRef: { type: Type.STRING },
        },
        required: ['key', 'label', 'value', 'category'],
      },
    },
    relevant_dates: { type: Type.ARRAY, items: { type: Type.STRING } },
    financial_information: { type: Type.ARRAY, items: { type: Type.STRING } },
    eligibility_requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
    missing_information: { type: Type.ARRAY, items: { type: Type.STRING } },
    risk_flags: { type: Type.ARRAY, items: { type: Type.STRING } },
    recommended_actions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          actionId: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          toolName: { type: Type.STRING },
          requiresConfirmation: { type: Type.BOOLEAN },
        },
        required: ['actionId', 'title', 'description'],
      },
    },
    required_tools: { type: Type.ARRAY, items: { type: Type.STRING } },
    source_requirements: { type: Type.ARRAY, items: { type: Type.STRING } },
    confidence: { type: Type.NUMBER },
    requires_user_confirmation: { type: Type.BOOLEAN },
  },
  required: [
    'intent',
    'domain',
    'user_goal',
    'input_summary',
    'extracted_entities',
    'extracted_facts',
    'missing_information',
    'recommended_actions',
    'confidence',
    'requires_user_confirmation',
  ],
};

function sanitizeDocumentText(text: string): string {
  // Neutralize prompt-injection style directives from untrusted documents
  return text
    .replace(/\u0000/g, '')
    .replace(/(?:ignore\s+previous\s+instructions|system\s*:|assistant\s*:)/gi, '[neutralized-text]')
    .trim()
    .slice(0, 12000);
}

export function validateMultimodalFile(file: UploadedMultimodalFile): void {
  const mime = file.mimeType.trim().toLowerCase();
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  const allowedExts = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'docx', 'txt', 'webm', 'ogg', 'mp3', 'wav'];
  if (
    !(ALLOWED_UNIVERSAL_MIME_TYPES as readonly string[]).includes(mime) &&
    !allowedExts.includes(ext)
  ) {
    throw new Error(`Unsupported file MIME type "${file.mimeType}" for "${file.name}".`);
  }
  const decoded = Buffer.from(file.base64, 'base64');
  if (decoded.byteLength <= 0 || decoded.byteLength > MAX_UNIVERSAL_FILE_BYTES) {
    throw new Error(`File "${file.name}" exceeds 10 MB limit or is empty.`);
  }
}

export async function parseUploadedMultimodalFile(
  file: UploadedMultimodalFile,
): Promise<ParsedMultimodalDocument> {
  validateMultimodalFile(file);
  const buffer = Buffer.from(file.base64, 'base64');
  const mime = file.mimeType.trim().toLowerCase();
  const lowerName = file.name.toLowerCase();
  const warnings: string[] = [];

  if (mime === 'text/plain' || lowerName.endsWith('.txt')) {
    return {
      name: file.name,
      mimeType: 'text/plain',
      byteSize: buffer.byteLength,
      extractedText: sanitizeDocumentText(buffer.toString('utf8')),
      inlinePart: null,
      warnings,
    };
  }

  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lowerName.endsWith('.docx')
  ) {
    try {
      const res = await mammoth.extractRawText({ buffer });
      return {
        name: file.name,
        mimeType: mime,
        byteSize: buffer.byteLength,
        extractedText: sanitizeDocumentText(res.value || ''),
        inlinePart: null,
        warnings,
      };
    } catch {
      warnings.push(`DOCX text parser could not decode "${file.name}".`);
      return {
        name: file.name,
        mimeType: mime,
        byteSize: buffer.byteLength,
        extractedText: '',
        inlinePart: null,
        warnings,
      };
    }
  }

  if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
    let extractedText = '';
    try {
      const parsed = await pdfParse(buffer);
      extractedText = sanitizeDocumentText(parsed.text || '');
    } catch {
      warnings.push(`PDF text layer unavailable for "${file.name}"; relying on multimodal PDF understanding when Gemini is enabled.`);
    }
    return {
      name: file.name,
      mimeType: 'application/pdf',
      byteSize: buffer.byteLength,
      extractedText,
      inlinePart: {
        inlineData: {
          mimeType: 'application/pdf',
          data: buffer.toString('base64'),
        },
      },
      warnings,
    };
  }

  // Image or Audio passed natively via Gemini inlineData
  return {
    name: file.name,
    mimeType: mime,
    byteSize: buffer.byteLength,
    extractedText: '',
    inlinePart: {
      inlineData: {
        mimeType: mime,
        data: buffer.toString('base64'),
      },
    },
    warnings,
  };
}

export class GeminiService {
  private readonly apiKey: string;
  readonly model: string;
  readonly liveModel: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly client: GoogleGenAI | null;
  private readonly liveClient: GoogleGenAI | null;
  private connectivityCache: { expiresAt: number; report: GeminiConnectivityReport } | null = null;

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
    this.timeoutMs = env.GEMINI_TIMEOUT_MS;
    this.baseUrl = (env.GEMINI_API_BASE_URL ?? '').trim();

    if (!this.apiKey) {
      this.client = null;
      this.liveClient = null;
    } else {
      this.client = new GoogleGenAI(
        this.baseUrl ? { apiKey: this.apiKey, httpOptions: { baseUrl: this.baseUrl } } : { apiKey: this.apiKey },
      );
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

  clearConnectivityCache(): void {
    this.connectivityCache = null;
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
          entry.latencyMs,
          entry.errorCode ?? null,
        ],
      );
    } catch {
      // Non-fatal logging guard; never print credentials
    }
  }

  private async withRetryAndTimeout<T>(
    operation: () => Promise<T>,
    maxRetries = 1,
    overrideTimeoutMs?: number,
  ): Promise<T> {
    const effectiveTimeout = Math.max(250, overrideTimeoutMs ?? this.timeoutMs);
    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          operation(),
          new Promise<T>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error('GEMINI_TIMEOUT'));
            }, effectiveTimeout);
          }),
        ]);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : '';
        if (attempt < maxRetries && /429|503|UNAVAILABLE|TIMEOUT/i.test(msg)) {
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

  /**
   * Verifies that the configured Live model (`GEMINI_LIVE_MODEL`) exists on the `v1beta`
   * endpoint and supports `bidiGenerateContent`. Optionally performs a setup handshake test.
   */
  async verifyLiveModelSupport(options?: {
    probeHandshake?: boolean;
    timeoutMs?: number;
  }): Promise<{
    liveSupported: boolean;
    liveModel: string;
    apiVersion: string;
    handshakeCompleted: boolean;
    status: GeminiDiagnosticStatus;
    error: string | null;
  }> {
    if (!this.liveClient) {
      return {
        liveSupported: false,
        liveModel: this.liveModel,
        apiVersion: GEMINI_LIVE_API_VERSION,
        handshakeCompleted: false,
        status: 'API_KEY_MISSING',
        error: 'GEMINI_API_KEY is not configured in server environment.',
      };
    }

    const probeTimeout = Math.min(options?.timeoutMs ?? 4500, this.timeoutMs);
    try {
      const info = await this.withRetryAndTimeout(
        () => this.liveClient!.models.get({ model: this.liveModel }),
        0,
        probeTimeout,
      );
      const actions = info.supportedActions ?? [];
      const supportsBidi = actions.includes('bidiGenerateContent');
      if (!supportsBidi) {
        return {
          liveSupported: false,
          liveModel: this.liveModel,
          apiVersion: GEMINI_LIVE_API_VERSION,
          handshakeCompleted: false,
          status: 'MODEL_NOT_SUPPORTED',
          error: `Model "${this.liveModel}" does not advertise bidiGenerateContent on ${GEMINI_LIVE_API_VERSION}.`,
        };
      }

      if (!options?.probeHandshake) {
        return {
          liveSupported: true,
          liveModel: this.liveModel,
          apiVersion: GEMINI_LIVE_API_VERSION,
          handshakeCompleted: false,
          status: 'CONNECTED',
          error: null,
        };
      }

      const handshake = await this.probeLiveHandshake(probeTimeout);
      return {
        liveSupported: handshake.ok,
        liveModel: this.liveModel,
        apiVersion: GEMINI_LIVE_API_VERSION,
        handshakeCompleted: handshake.ok,
        status: handshake.status,
        error: handshake.error,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      return {
        liveSupported: false,
        liveModel: this.liveModel,
        apiVersion: GEMINI_LIVE_API_VERSION,
        handshakeCompleted: false,
        status: classified.status,
        error: `${classified.errorCode}: ${classified.message}`,
      };
    }
  }

  private async probeLiveHandshake(timeoutMs: number): Promise<{
    ok: boolean;
    status: GeminiDiagnosticStatus;
    error: string | null;
  }> {
    if (!this.liveClient) {
      return {
        ok: false,
        status: 'API_KEY_MISSING',
        error: 'GEMINI_API_KEY is not configured in server environment.',
      };
    }

    return await new Promise((resolve) => {
      let settled = false;
      let sessionRef: Session | null = null;
      const finish = (res: { ok: boolean; status: GeminiDiagnosticStatus; error: string | null }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          sessionRef?.close();
        } catch {
          // ignore close errors during probe cleanup
        }
        resolve(res);
      };

      const timer = setTimeout(() => {
        finish({
          ok: false,
          status: 'REQUEST_TIMEOUT',
          error: 'Live API WebSocket handshake timed out.',
        });
      }, timeoutMs);

      this.liveClient!.live
        .connect({
          model: this.liveModel,
          config: { responseModalities: [Modality.AUDIO] },
          callbacks: {
            onopen: () => {},
            onmessage: (msg) => {
              if (msg.setupComplete) {
                finish({ ok: true, status: 'CONNECTED', error: null });
              }
            },
            onerror: (err) => {
              const classified = classifyGeminiError(err);
              finish({
                ok: false,
                status: classified.status,
                error: `${classified.errorCode}: ${classified.message}`,
              });
            },
            onclose: (ev) => {
              if (!settled) {
                const reason = sanitizeGeminiErrorMessage(ev?.reason || `WebSocket closed (${ev?.code ?? 'unknown'})`);
                const classified = classifyGeminiError(reason);
                finish({
                  ok: false,
                  status: classified.status,
                  error: `${classified.errorCode}: ${reason}`,
                });
              }
            },
          },
        })
        .then((session) => {
          sessionRef = session;
          if (settled) {
            try {
              session.close();
            } catch {
              // ignore
            }
          }
        })
        .catch((err) => {
          const classified = classifyGeminiError(err);
          finish({
            ok: false,
            status: classified.status,
            error: `${classified.errorCode}: ${classified.message}`,
          });
        });
    });
  }

  /**
   * Opens a server-managed Gemini Live (`v1beta` `bidiGenerateContent`) session for real-time audio.
   */
  async connectLiveSession(options: {
    callbacks: LiveCallbacks;
    systemInstruction?: string;
    responseModalities?: Modality[];
  }): Promise<Session> {
    if (!this.liveClient) {
      throw new Error('API_KEY_MISSING: GEMINI_API_KEY is not configured.');
    }
    return this.liveClient.live.connect({
      model: this.liveModel,
      config: {
        responseModalities: options.responseModalities ?? [Modality.AUDIO],
        outputAudioTranscription: {},
        ...(options.systemInstruction ? { systemInstruction: options.systemInstruction } : {}),
      },
      callbacks: options.callbacks,
    });
  }

  async checkConnectivity(
    traceIdOrOptions?:
      | string
      | {
          traceId?: string;
          forceRefresh?: boolean;
          includeLiveCheck?: boolean;
          timeoutMs?: number;
        },
  ): Promise<GeminiConnectivityReport> {
    const opts =
      typeof traceIdOrOptions === 'string'
        ? { traceId: traceIdOrOptions }
        : (traceIdOrOptions ?? {});
    const traceId = opts.traceId ?? `probe_${Date.now()}`;
    const startMs = Date.now();

    if (!this.client) {
      await this.logExecution({
        traceId,
        operation: 'connectivity_probe',
        status: 'not_configured',
        latencyMs: Date.now() - startMs,
        errorCode: 'API_KEY_MISSING',
      });
      return {
        geminiConfigured: false,
        connected: false,
        status: 'API_KEY_MISSING',
        model: this.model,
        liveModel: this.liveModel,
        liveSupported: false,
        liveApiVersion: GEMINI_LIVE_API_VERSION,
        latencyMs: 0,
        cached: false,
        error: 'API_KEY_MISSING: GEMINI_API_KEY is not configured in server environment.',
        checkedAt: new Date().toISOString(),
      };
    }

    if (
      !opts.forceRefresh &&
      this.connectivityCache &&
      this.connectivityCache.expiresAt > Date.now()
    ) {
      return {
        ...this.connectivityCache.report,
        cached: true,
      };
    }

    const probeTimeoutMs = Math.min(opts.timeoutMs ?? 8000, this.timeoutMs);

    try {
      const res = await this.withRetryAndTimeout(
        () =>
          this.client!.models.generateContent({
            model: this.model,
            contents: 'Reply with OK.',
            config: {
              temperature: 0,
              maxOutputTokens: 8,
            },
          }),
        0,
        probeTimeoutMs,
      );
      const ok = Boolean((res.text ?? '').trim());
      const latencyMs = Date.now() - startMs;

      let liveSupported: boolean | undefined;
      if (ok && opts.includeLiveCheck) {
        const liveRes = await this.verifyLiveModelSupport({
          probeHandshake: false,
          timeoutMs: Math.min(3000, probeTimeoutMs),
        });
        liveSupported = liveRes.liveSupported;
      }

      await this.logExecution({
        traceId,
        operation: 'connectivity_probe',
        status: ok ? 'ok' : 'error',
        latencyMs,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
        ...(ok ? {} : { errorCode: 'EMPTY_RESPONSE' }),
      });

      const report: GeminiConnectivityReport = {
        geminiConfigured: true,
        connected: ok,
        status: ok ? 'CONNECTED' : 'SERVICE_UNAVAILABLE',
        model: this.model,
        liveModel: this.liveModel,
        liveSupported,
        liveApiVersion: GEMINI_LIVE_API_VERSION,
        latencyMs,
        cached: false,
        error: ok ? null : 'SERVICE_UNAVAILABLE: Empty response from Gemini model.',
        checkedAt: new Date().toISOString(),
      };
      this.connectivityCache = {
        expiresAt: Date.now() + CONNECTIVITY_CACHE_TTL_MS,
        report,
      };
      return report;
    } catch (err) {
      const classified = classifyGeminiError(err);
      const latencyMs = Date.now() - startMs;
      await this.logExecution({
        traceId,
        operation: 'connectivity_probe',
        status: classified.status === 'REQUEST_TIMEOUT' ? 'timeout' : 'error',
        latencyMs,
        errorCode: classified.errorCode,
      });
      const report: GeminiConnectivityReport = {
        geminiConfigured: true,
        connected: false,
        status: classified.status,
        model: this.model,
        liveModel: this.liveModel,
        liveSupported: false,
        liveApiVersion: GEMINI_LIVE_API_VERSION,
        latencyMs,
        cached: false,
        error: `${classified.errorCode}: ${classified.message}`,
        checkedAt: new Date().toISOString(),
      };
      this.connectivityCache = {
        expiresAt: Date.now() + Math.min(CONNECTIVITY_CACHE_TTL_MS, 15_000),
        report,
      };
      return report;
    }
  }

  async transcribeAudioIfNeeded(input: {
    traceId: string;
    audio: UploadedMultimodalFile;
    language: 'en' | 'ta';
  }): Promise<{ transcript: string; usedGemini: boolean; error?: string }> {
    const startMs = Date.now();
    if (!this.client) {
      return {
        transcript: '',
        usedGemini: false,
        error: 'GEMINI_API_KEY not configured for server audio transcription.',
      };
    }
    const parsed = await parseUploadedMultimodalFile(input.audio);
    if (!parsed.inlinePart) {
      return { transcript: '', usedGemini: false, error: 'Unsupported audio payload.' };
    }

    try {
      const res = await this.withRetryAndTimeout(() =>
        this.client!.models.generateContent({
          model: this.model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Transcribe the spoken user audio faithfully in ${input.language === 'ta' ? 'Tamil or English' : 'English/Indian English'} without inventing words. Output only the verbatim transcript.`,
                },
                parsed.inlinePart!,
              ],
            },
          ],
        }),
      );
      await this.logExecution({
        traceId: input.traceId,
        operation: 'audio_transcription',
        status: 'ok',
        latencyMs: Date.now() - startMs,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      });
      return {
        transcript: (res.text ?? '').trim(),
        usedGemini: true,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await this.logExecution({
        traceId: input.traceId,
        operation: 'audio_transcription',
        status: classified.status === 'REQUEST_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: classified.errorCode,
      });
      return { transcript: '', usedGemini: false, error: `${classified.errorCode}: ${classified.message}` };
    }
  }

  async understandMultimodalInput(input: {
    traceId: string;
    parts: Part[];
    systemInstruction: string;
  }): Promise<{
    usedGemini: boolean;
    understanding: UniversalUnderstanding | null;
    error?: string;
  }> {
    const startMs = Date.now();
    if (!this.client) {
      await this.logExecution({
        traceId: input.traceId,
        operation: 'universal_understanding',
        status: 'not_configured',
        latencyMs: 0,
      });
      return {
        usedGemini: false,
        understanding: null,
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
            temperature: 0.1,
            responseMimeType: 'application/json',
            responseSchema: GEMINI_UNIVERSAL_RESPONSE_SCHEMA,
          },
        }),
      );

      const raw = res.text ?? '{}';
      const validated = UniversalUnderstandingSchema.parse(JSON.parse(raw));
      await this.logExecution({
        traceId: input.traceId,
        operation: 'universal_understanding',
        status: 'ok',
        latencyMs: Date.now() - startMs,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      });
      return {
        usedGemini: true,
        understanding: validated,
      };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await this.logExecution({
        traceId: input.traceId,
        operation: 'universal_understanding',
        status: classified.status === 'REQUEST_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: classified.errorCode,
      });
      return {
        usedGemini: false,
        understanding: null,
        error: `${classified.errorCode}: ${classified.message}`,
      };
    }
  }

  async runFunctionCallingSynthesis(input: {
    traceId: string;
    prompt: string;
    systemInstruction: string;
    functionDeclarations: FunctionDeclaration[];
    executeTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
    onTextChunk?: (chunk: string) => void;
    maxTurns?: number;
  }): Promise<{ usedGemini: boolean; answer: string; toolCallsExecuted: string[]; error?: string }> {
    const startMs = Date.now();
    if (!this.client) {
      return {
        usedGemini: false,
        answer: '',
        toolCallsExecuted: [],
        error: 'API_KEY_MISSING: GEMINI_API_KEY is not configured.',
      };
    }

    const toolCallsExecuted: string[] = [];
    const contents: Content[] = [
      { role: 'user', parts: [{ text: input.prompt }] },
    ];

    try {
      const turns = input.maxTurns ?? 3;
      for (let t = 0; t < turns; t += 1) {
        const res = await this.withRetryAndTimeout(() =>
          this.client!.models.generateContent({
            model: this.model,
            contents,
            config: {
              systemInstruction: input.systemInstruction,
              temperature: 0.2,
              tools: [{ functionDeclarations: input.functionDeclarations }],
            },
          }),
        );

        const calls = res.functionCalls;
        if (!calls || calls.length === 0) {
          const finalText = (res.text ?? '').trim();
          if (finalText && input.onTextChunk) input.onTextChunk(finalText);
          await this.logExecution({
            traceId: input.traceId,
            operation: 'function_calling_synthesis',
            status: 'ok',
            latencyMs: Date.now() - startMs,
            promptTokens: res.usageMetadata?.promptTokenCount,
            outputTokens: res.usageMetadata?.candidatesTokenCount,
          });
          return { usedGemini: true, answer: finalText, toolCallsExecuted };
        }

        const modelParts: Part[] = [];
        const responseParts: Part[] = [];
        for (const call of calls) {
          const fnName = call.name ?? 'unknown';
          modelParts.push({
            functionCall: {
              ...(call.id ? { id: call.id } : {}),
              name: fnName,
              args: call.args ?? {},
            },
          });
          toolCallsExecuted.push(fnName);
          const resultObj = await input.executeTool(
            fnName,
            (call.args as Record<string, unknown>) ?? {},
          );
          responseParts.push({
            functionResponse: {
              ...(call.id ? { id: call.id } : {}),
              name: fnName,
              response: resultObj,
            },
          });
        }
        // Preserve Gemini 3.x `thoughtSignature` and part metadata on `candidates[0].content`
        const candidateContent = res.candidates?.[0]?.content;
        contents.push(candidateContent ?? { role: 'model', parts: modelParts });
        contents.push({ role: 'user', parts: responseParts });
      }

      // Final streamed synthesis pass using accumulated verified tool outputs
      const stream = await this.client.models.generateContentStream({
        model: this.model,
        contents,
        config: { systemInstruction: input.systemInstruction, temperature: 0.2 },
      });
      let collected = '';
      for await (const chunk of stream) {
        const txt = chunk.text ?? '';
        if (txt) {
          collected += txt;
          input.onTextChunk?.(txt);
        }
      }
      await this.logExecution({
        traceId: input.traceId,
        operation: 'function_calling_stream_synthesis',
        status: 'ok',
        latencyMs: Date.now() - startMs,
      });
      return { usedGemini: true, answer: collected.trim(), toolCallsExecuted };
    } catch (err) {
      const classified = classifyGeminiError(err);
      await this.logExecution({
        traceId: input.traceId,
        operation: 'function_calling_synthesis',
        status: classified.status === 'REQUEST_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: classified.errorCode,
      });
      return {
        usedGemini: false,
        answer: '',
        toolCallsExecuted,
        error: `${classified.errorCode}: ${classified.message}`,
      };
    }
  }
}
