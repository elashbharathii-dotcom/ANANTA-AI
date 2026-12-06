import { Type, type Schema } from '@google/genai';
import { request } from 'undici';
import { z } from 'zod';
import { CanonicalCategorySchema } from '../domain/contracts.js';
import type { GeminiProvider } from '../gemini/geminiProvider.js';

export const ParsedDiscoveryFiltersSchema = z.object({
  keywords: z.array(z.string().min(1).max(60)).max(12).default([]),
  categories: z.array(CanonicalCategorySchema).max(6).default([]),
  regionCode: z.string().max(16).optional(),
  deadlineFilter: z.enum(['all', 'open', 'closing_soon', 'rolling', 'closed']).optional(),
});

export type ParsedDiscoveryFilters = z.infer<typeof ParsedDiscoveryFiltersSchema>;

export interface AiModelProvider {
  readonly providerId: string;
  parseDiscoveryFilters(input: {
    scrubbedQuery: string;
    timeoutMs: number;
  }): Promise<ParsedDiscoveryFilters>;
}

export class DeterministicOnlyProvider implements AiModelProvider {
  readonly providerId = 'deterministic_only';

  async parseDiscoveryFilters(): Promise<ParsedDiscoveryFilters> {
    return { keywords: [], categories: [] };
  }
}

export class OpenAiCompatibleProvider implements AiModelProvider {
  readonly providerId: string;

  constructor(
    private readonly config: {
      baseUrl: string;
      apiKey: string;
      model: string;
    },
  ) {
    this.providerId = `openai_compat:${config.model}`;
  }

  async parseDiscoveryFilters(input: {
    scrubbedQuery: string;
    timeoutMs: number;
  }): Promise<ParsedDiscoveryFilters> {
    const endpoint = `${this.config.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const systemPrompt = [
      'You extract structured search filters for ANANTA AI opportunity catalog.',
      'Return ONLY valid JSON matching: {"keywords": string[], "categories": string[], "regionCode"?: string, "deadlineFilter"?: "all"|"open"|"closing_soon"|"rolling"|"closed"}.',
      'Allowed categories: scholarship, government_scheme, private_scholarship, job, internship, skill_development, business_grant, entrepreneurship, agricultural_scheme, financial_assistance, training_program, other_verified.',
      'Never invent opportunity titles, URLs, or personal user data.',
    ].join(' ');

    const res = await request(endpoint, {
      method: 'POST',
      headersTimeout: input.timeoutMs,
      bodyTimeout: input.timeoutMs,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: input.scrubbedQuery.slice(0, 400) },
        ],
      }),
    });

    if (res.statusCode >= 400) {
      await res.body.dump();
      throw new Error(`AI provider returned HTTP ${res.statusCode}`);
    }

    const body = (await res.body.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawJson = body.choices?.[0]?.message?.content ?? '{}';
    return ParsedDiscoveryFiltersSchema.parse(JSON.parse(rawJson));
  }
}

const GEMINI_DISCOVERY_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
    categories: { type: Type.ARRAY, items: { type: Type.STRING } },
    regionCode: { type: Type.STRING },
    deadlineFilter: {
      type: Type.STRING,
      enum: ['all', 'open', 'closing_soon', 'rolling', 'closed'],
    },
  },
  required: ['keywords', 'categories'],
};

/**
 * Wraps the centralized `GeminiProvider` as ANANTA CORE's active `AiModelProvider`
 * so discovery & assistant filter extraction execute against Gemini when configured.
 */
export class GeminiDiscoveryProvider implements AiModelProvider {
  readonly providerId: string;

  constructor(private readonly geminiProvider: GeminiProvider) {
    this.providerId = `google_genai:${geminiProvider.model}`;
  }

  async parseDiscoveryFilters(input: {
    scrubbedQuery: string;
    timeoutMs: number;
  }): Promise<ParsedDiscoveryFilters> {
    const startMs = Date.now();
    const res = await Promise.race([
      this.geminiProvider.generateStructuredJson({
        traceId: `disc_${startMs}`,
        operation: 'core_discovery_filter_parse',
        parts: [{ text: input.scrubbedQuery.slice(0, 400) }],
        systemInstruction: [
          'Extract structured search filters for ANANTA AI Indian scholarship catalog.',
          'Allowed categories: scholarship, government_scheme, private_scholarship, job, internship, skill_development, business_grant, entrepreneurship, agricultural_scheme, financial_assistance, training_program, other_verified.',
          'Use regionCode only if explicitly implied (e.g. IN, IN-TN, IN-KA, IN-MH). Leave regionCode empty if nationwide.',
        ].join(' '),
        responseSchema: GEMINI_DISCOVERY_RESPONSE_SCHEMA,
        parse: (raw) => {
          const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
          const cleanRegion =
            typeof obj.regionCode === 'string' && obj.regionCode.trim()
              ? obj.regionCode.trim()
              : undefined;
          const cleanDeadline =
            typeof obj.deadlineFilter === 'string' && obj.deadlineFilter.trim()
              ? obj.deadlineFilter.trim()
              : undefined;
          return ParsedDiscoveryFiltersSchema.parse({
            keywords: Array.isArray(obj.keywords)
              ? obj.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 12)
              : [],
            categories: Array.isArray(obj.categories)
              ? obj.categories.filter((c) => CanonicalCategorySchema.safeParse(c).success)
              : [],
            regionCode: cleanRegion,
            deadlineFilter: cleanDeadline,
          });
        },
        temperature: 0,
      }),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('GEMINI_DISCOVERY_TIMEOUT')), Math.max(250, input.timeoutMs));
      }),
    ]);

    if (!res.usedGemini || !res.data) {
      throw new Error(res.error ?? 'Gemini discovery filter generation unavailable.');
    }
    return res.data;
  }
}

export function createAiProvider(
  env: {
    AI_PROVIDER_MODE: 'auto' | 'gemini' | 'deterministic' | 'openai_compatible';
    AI_OPENAI_COMPAT_BASE_URL: string;
    AI_OPENAI_COMPAT_API_KEY: string;
    AI_OPENAI_COMPAT_MODEL: string;
  },
  geminiProvider?: GeminiProvider | null,
): AiModelProvider {
  if (env.AI_PROVIDER_MODE === 'deterministic') {
    return new DeterministicOnlyProvider();
  }

  if (
    (env.AI_PROVIDER_MODE === 'auto' || env.AI_PROVIDER_MODE === 'gemini') &&
    geminiProvider?.isConfigured()
  ) {
    return new GeminiDiscoveryProvider(geminiProvider);
  }

  if (
    (env.AI_PROVIDER_MODE === 'openai_compatible' || env.AI_PROVIDER_MODE === 'auto') &&
    env.AI_OPENAI_COMPAT_BASE_URL.trim() &&
    env.AI_OPENAI_COMPAT_API_KEY.trim() &&
    env.AI_OPENAI_COMPAT_MODEL.trim()
  ) {
    return new OpenAiCompatibleProvider({
      baseUrl: env.AI_OPENAI_COMPAT_BASE_URL,
      apiKey: env.AI_OPENAI_COMPAT_API_KEY,
      model: env.AI_OPENAI_COMPAT_MODEL,
    });
  }

  return new DeterministicOnlyProvider();
}
