import { GoogleGenAI, Type, type FunctionDeclaration, type Part, type Schema } from '@google/genai';
import mammoth from 'mammoth';
import pdfParse from 'pdf-parse';
import type { SqlDatabase } from '../db/database.js';
import type { AppEnv } from '../config/env.js';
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
  model: string;
  liveModel: string;
  error: string | null;
  checkedAt: string;
}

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
  private readonly timeoutMs: number;
  private readonly client: GoogleGenAI | null;

  constructor(
    private readonly db: SqlDatabase,
    env: Pick<
      AppEnv,
      'GEMINI_API_KEY' | 'GEMINI_MODEL' | 'GEMINI_API_BASE_URL' | 'GEMINI_LIVE_MODEL' | 'GEMINI_TIMEOUT_MS'
    >,
  ) {
    this.apiKey = env.GEMINI_API_KEY.trim();
    this.model = env.GEMINI_MODEL.trim();
    this.liveModel = env.GEMINI_LIVE_MODEL.trim();
    this.timeoutMs = env.GEMINI_TIMEOUT_MS;
    const baseUrl = (env.GEMINI_API_BASE_URL ?? '').trim();
    this.client = this.apiKey
      ? new GoogleGenAI(
          baseUrl ? { apiKey: this.apiKey, httpOptions: { baseUrl } } : { apiKey: this.apiKey },
        )
      : null;
  }

  isConfigured(): boolean {
    return Boolean(this.client && this.model);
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
  ): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          operation(),
          new Promise<T>((_, reject) => {
            timer = setTimeout(() => {
              reject(new Error('GEMINI_TIMEOUT'));
            }, this.timeoutMs);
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

  async checkConnectivity(traceId = `probe_${Date.now()}`): Promise<GeminiConnectivityReport> {
    const startMs = Date.now();
    if (!this.client) {
      await this.logExecution({
        traceId,
        operation: 'connectivity_probe',
        status: 'not_configured',
        latencyMs: Date.now() - startMs,
        errorCode: 'GEMINI_API_KEY_MISSING',
      });
      return {
        geminiConfigured: false,
        connected: false,
        model: this.model,
        liveModel: this.liveModel,
        error: 'GEMINI_API_KEY is not configured in server environment.',
        checkedAt: new Date().toISOString(),
      };
    }

    try {
      const res = await this.withRetryAndTimeout(() =>
        this.client!.models.generateContent({
          model: this.model,
          contents: 'Reply with OK.',
        }),
      );
      const ok = Boolean((res.text ?? '').trim());
      await this.logExecution({
        traceId,
        operation: 'connectivity_probe',
        status: 'ok',
        latencyMs: Date.now() - startMs,
        promptTokens: res.usageMetadata?.promptTokenCount,
        outputTokens: res.usageMetadata?.candidatesTokenCount,
      });
      return {
        geminiConfigured: true,
        connected: ok,
        model: this.model,
        liveModel: this.liveModel,
        error: ok ? null : 'Empty response from Gemini model.',
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini connectivity check failed';
      await this.logExecution({
        traceId,
        operation: 'connectivity_probe',
        status: msg === 'GEMINI_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: msg.slice(0, 80),
      });
      return {
        geminiConfigured: true,
        connected: false,
        model: this.model,
        liveModel: this.liveModel,
        error: msg,
        checkedAt: new Date().toISOString(),
      };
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
      const code = err instanceof Error ? err.message.slice(0, 80) : 'AUDIO_ERROR';
      await this.logExecution({
        traceId: input.traceId,
        operation: 'audio_transcription',
        status: 'error',
        latencyMs: Date.now() - startMs,
        errorCode: code,
      });
      return { transcript: '', usedGemini: false, error: code };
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
      const msg = err instanceof Error ? err.message : 'Gemini structured extraction error';
      await this.logExecution({
        traceId: input.traceId,
        operation: 'universal_understanding',
        status: msg === 'GEMINI_TIMEOUT' ? 'timeout' : 'error',
        latencyMs: Date.now() - startMs,
        errorCode: msg.slice(0, 80),
      });
      return {
        usedGemini: false,
        understanding: null,
        error: msg,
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
  }): Promise<{ usedGemini: boolean; answer: string; toolCallsExecuted: string[] }> {
    const startMs = Date.now();
    if (!this.client) {
      return { usedGemini: false, answer: '', toolCallsExecuted: [] };
    }

    const toolCallsExecuted: string[] = [];
    const contents: Array<{ role: string; parts: Part[] }> = [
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
          modelParts.push({ functionCall: { name: fnName, args: call.args ?? {} } });
          toolCallsExecuted.push(fnName);
          const resultObj = await input.executeTool(
            fnName,
            (call.args as Record<string, unknown>) ?? {},
          );
          responseParts.push({
            functionResponse: {
              name: fnName,
              response: resultObj,
            },
          });
        }
        contents.push({ role: 'model', parts: modelParts });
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
      await this.logExecution({
        traceId: input.traceId,
        operation: 'function_calling_synthesis',
        status: 'error',
        latencyMs: Date.now() - startMs,
        errorCode: err instanceof Error ? err.message.slice(0, 80) : 'FC_ERROR',
      });
      return { usedGemini: false, answer: '', toolCallsExecuted };
    }
  }
}
