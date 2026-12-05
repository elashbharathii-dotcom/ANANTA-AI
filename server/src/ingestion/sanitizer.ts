import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as cheerio from 'cheerio';

const require = createRequire(import.meta.url);
const MAX_EXTRACTED_TEXT_LENGTH = 50_000;

const ZERO_WIDTH_AND_CONTROL_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

/**
 * Strips potentially malicious or deceptive instructions/tags from external untrusted text.
 */
export function cleanUntrustedText(raw: string, maxLen = MAX_EXTRACTED_TEXT_LENGTH): string {
  return raw
    .replace(ZERO_WIDTH_AND_CONTROL_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

/**
 * Sanitizes untrusted external HTML (only for permitted static sources) by removing scripts,
 * hidden elements, iframes, and active handlers before returning normalized plain text.
 */
export function sanitizeUntrustedHtmlToText(html: string): string {
  const $ = cheerio.load(html);
  $(
    'script, style, noscript, iframe, object, embed, svg, canvas, template, [hidden], [aria-hidden="true"]',
  ).remove();

  $('[style]').each((_, el) => {
    const style = ($(el).attr('style') ?? '').toLowerCase().replace(/\s+/g, '');
    if (style.includes('display:none') || style.includes('visibility:hidden')) {
      $(el).remove();
    }
  });

  const text = $('body').length ? $('body').text() : $.root().text();
  return cleanUntrustedText(text);
}

export interface ExtractedPdfResult {
  text: string;
  pageCount: number;
  sha256: string;
}

/**
 * Extracts bounded plaintext + SHA-256 digest from an uploaded official PDF circular.
 * Dynamically imports pdf-parse/lib/pdf-parse.js to avoid pdf-parse's top-level debug fixture side effect.
 */
export async function extractSafePdfText(pdfBuffer: Buffer): Promise<ExtractedPdfResult> {
  const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (
    buf: Buffer,
  ) => Promise<{ text: string; numpages: number }>;

  const parsed = await pdfParse(pdfBuffer);
  return {
    text: cleanUntrustedText(parsed.text ?? ''),
    pageCount: parsed.numpages ?? 0,
    sha256,
  };
}

/**
 * Wraps untrusted external document text in explicit XML data delimiters to defend against
 * indirect prompt injection when downstream extractors inspect source text.
 */
export function wrapUntrustedDocumentForExtraction(sourceId: string, sanitizedText: string): string {
  const escaped = sanitizedText
    .replace(/<\/untrusted_source_document>/gi, '[escaped_closing_tag]')
    .replace(/<untrusted_source_document/gi, '[escaped_opening_tag');
  return `<untrusted_source_document source="${sourceId.replace(/"/g, '')}">\n${escaped}\n</untrusted_source_document>`;
}
