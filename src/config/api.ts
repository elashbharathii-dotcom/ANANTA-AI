/// <reference types="vite/client" />

export interface BackendHealthStatus {
  ok: boolean;
  status: string;
  geminiConfigured: boolean;
  geminiModel?: string;
  geminiLiveModel?: string;
  aiProvider?: string;
  error?: string;
}

/**
 * Resolves the configured backend origin from Vite environment variables,
 * stripping trailing slashes. When unset (local Vite dev or Vitest), returns ''
 * so relative `/api/...` calls hit the Vite dev proxy or test fetch mocks.
 */
export function resolveApiBaseUrl(): string {
  const raw = import.meta.env?.VITE_API_BASE_URL;
  return (typeof raw === 'string' ? raw : '').trim().replace(/\/+$/, '');
}

export const API_BASE_URL = resolveApiBaseUrl();

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

export function isHtmlContentType(res: { headers?: { get?: (name: string) => string | null } }): boolean {
  const ct = (res.headers?.get?.('content-type') ?? '').toLowerCase();
  return ct.includes('text/html');
}

export async function safeParseJsonResponse<T>(res: Response): Promise<T> {
  if (isHtmlContentType(res)) {
    throw new Error(
      'API_HTML_RESPONSE: Received HTML instead of JSON from API endpoint. Verify VITE_API_BASE_URL and API routing.',
    );
  }
  if (typeof res.text === 'function') {
    const text = await res.text();
    if (text.trimStart().startsWith('<')) {
      throw new Error(
        'API_HTML_RESPONSE: Received HTML markup instead of JSON from API endpoint. Verify VITE_API_BASE_URL and API routing.',
      );
    }
    return JSON.parse(text) as T;
  }
  return (await res.json()) as T;
}

export async function checkBackendHealth(): Promise<BackendHealthStatus> {
  try {
    const res = await fetch(apiUrl('/api/v1/health'), {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    if (!res.ok || isHtmlContentType(res)) {
      return {
        ok: false,
        status: 'unavailable',
        geminiConfigured: false,
        error: isHtmlContentType(res)
          ? 'API returned HTML instead of JSON.'
          : `HTTP ${res.status}`,
      };
    }
    const body = await safeParseJsonResponse<{
      status?: string;
      geminiConfigured?: boolean;
      geminiModel?: string;
      geminiLiveModel?: string;
      aiProvider?: string;
    }>(res);
    return {
      ok: body.status === 'ok',
      status: body.status ?? 'ok',
      geminiConfigured: Boolean(body.geminiConfigured),
      geminiModel: body.geminiModel,
      geminiLiveModel: body.geminiLiveModel,
      aiProvider: body.aiProvider,
    };
  } catch (err) {
    return {
      ok: false,
      status: 'unavailable',
      geminiConfigured: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
