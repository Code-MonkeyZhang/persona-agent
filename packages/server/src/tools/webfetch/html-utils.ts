/** @fileoverview HTML 安全清洗、格式转换、响应体流式读取。 */

import TurndownService from 'turndown';

/** 判断元素是否隐藏的 CSS 规则，搬自 openclaw 的 web-fetch-visibility.ts */
const HIDDEN_STYLE_PATTERNS: Array<[string, RegExp]> = [
  ['display', /^\s*none\s*$/i],
  ['visibility', /^\s*hidden\s*$/i],
  ['opacity', /^\s*0\s*$/],
  ['font-size', /^\s*0(px|em|rem|pt|%)?\s*$/i],
  ['text-indent', /^\s*-\d{4,}px\s*$/],
  ['color', /^\s*transparent\s*$/i],
  [
    'color',
    /^\s*rgba\s*\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)\s*$/i,
  ],
  [
    'color',
    /^\s*hsla\s*\(\s*[\d.]+\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*0(?:\.0+)?\s*\)\s*$/i,
  ],
];

const HIDDEN_CLASS_NAMES = new Set([
  'sr-only',
  'visually-hidden',
  'd-none',
  'hidden',
  'invisible',
  'screen-reader-only',
  'offscreen',
]);

const HTML_VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function hasHiddenClass(className: string): boolean {
  const classes = className.toLowerCase().split(/\s+/);
  return classes.some((cls) => HIDDEN_CLASS_NAMES.has(cls));
}

/**
 * 涵盖 display:none、visibility:hidden、opacity:0、clip-path 裁剪、transform 偏移缩放、零宽高加 overflow:hidden、offscreen 定位等隐藏写法。
 */
function isStyleHidden(style: string): boolean {
  for (const [prop, pattern] of HIDDEN_STYLE_PATTERNS) {
    const value = styleValue(style, prop);
    if (value && pattern.test(value)) return true;
  }

  const clipPath = styleValue(style, 'clip-path');
  if (clipPath && !/^\s*none\s*$/i.test(clipPath)) {
    if (/inset\s*\(\s*(?:0*\.\d+|[1-9]\d*(?:\.\d+)?)%/i.test(clipPath))
      return true;
  }

  const transform = styleValue(style, 'transform');
  if (transform) {
    if (/scale\s*\(\s*0\s*\)/i.test(transform)) return true;
    if (/translateX\s*\(\s*-\d{4,}px\s*\)/i.test(transform)) return true;
    if (/translateY\s*\(\s*-\d{4,}px\s*\)/i.test(transform)) return true;
  }

  const width = styleValue(style, 'width');
  const height = styleValue(style, 'height');
  const overflow = styleValue(style, 'overflow');
  if (
    width &&
    /^\s*0(px)?\s*$/i.test(width) &&
    height &&
    /^\s*0(px)?\s*$/i.test(height) &&
    overflow &&
    /^\s*hidden\s*$/i.test(overflow)
  )
    return true;

  const left = styleValue(style, 'left');
  if (left && /^\s*-\d{4,}px\s*$/i.test(left)) return true;
  const top = styleValue(style, 'top');
  if (top && /^\s*-\d{4,}px\s*$/i.test(top)) return true;

  return false;
}

function styleValue(style: string, prop: string): string | undefined {
  return style.match(
    new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i')
  )?.[1];
}

function readAttribute(attrs: string, name: string): string | undefined {
  const escapedName = name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  const unquotedAttributeValue = '[^\\s"\'=<>`]+';
  const match = attrs.match(
    new RegExp(
      `(?:^|\\s)${escapedName}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|(${unquotedAttributeValue})))?`,
      'i'
    )
  );
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[3] ?? '';
}

function hasAttribute(attrs: string, name: string): boolean {
  return readAttribute(attrs, name) !== undefined;
}

function shouldRemoveElement(tagName: string, attrs: string): boolean {
  if (
    ['meta', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed'].includes(
      tagName
    )
  ) {
    return true;
  }
  if (
    tagName === 'input' &&
    readAttribute(attrs, 'type')?.toLowerCase() === 'hidden'
  )
    return true;
  if (readAttribute(attrs, 'aria-hidden')?.toLowerCase() === 'true')
    return true;
  if (hasAttribute(attrs, 'hidden')) return true;
  const className = readAttribute(attrs, 'class') ?? '';
  if (className && hasHiddenClass(className)) return true;
  const style = readAttribute(attrs, 'style') ?? '';
  if (style && isStyleHidden(style)) return true;
  return false;
}

type HtmlTagToken = {
  tagName: string;
  attrs: string;
  closing: boolean;
  selfClosing: boolean;
};

function findTagEnd(html: string, start: number): number {
  let quote: '"' | "'" | undefined;
  for (let i = start + 1; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') return i;
  }
  return -1;
}

function readTagName(
  source: string,
  start: number
): { tagName: string; end: number } | null {
  let end = start;
  while (end < source.length) {
    const code = source.charCodeAt(end);
    const isNameChar =
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      source[end] === '-' ||
      source[end] === '_' ||
      source[end] === ':';
    if (!isNameChar) break;
    end++;
  }
  if (end === start) return null;
  return { tagName: source.slice(start, end).toLowerCase(), end };
}

function parseHtmlTagToken(token: string): HtmlTagToken | null {
  let inner = token.slice(1, -1).trim();
  if (!inner || inner.startsWith('!') || inner.startsWith('?')) return null;

  const closing = inner.startsWith('/');
  if (closing) inner = inner.slice(1).trimStart();

  const name = readTagName(inner, 0);
  if (!name) return null;

  const attrs = closing ? '' : inner.slice(name.end);
  return {
    tagName: name.tagName,
    attrs,
    closing,
    selfClosing: !closing && attrs.trimEnd().endsWith('/'),
  };
}

function popDroppedElement(dropStack: string[], tagName: string): void {
  const index = dropStack.lastIndexOf(tagName);
  if (index >= 0) dropStack.length = index;
}

/**
 * 用简易 HTML tokenizer 逐标签扫描，开标签判定为隐藏时丢弃其全部子内容，直到匹配的闭标签出现。
 */
function removeMarkedElements(html: string): string {
  let output = '';
  let cursor = 0;
  const dropStack: string[] = [];

  while (cursor < html.length) {
    const tagStart = html.indexOf('<', cursor);
    if (tagStart < 0) {
      if (dropStack.length === 0) output += html.slice(cursor);
      break;
    }

    if (dropStack.length === 0) output += html.slice(cursor, tagStart);

    if (html.startsWith('<!--', tagStart)) {
      const commentEnd = html.indexOf('-->', tagStart + 4);
      cursor = commentEnd < 0 ? html.length : commentEnd + 3;
      continue;
    }

    const tagEnd = findTagEnd(html, tagStart);
    if (tagEnd < 0) {
      if (dropStack.length === 0) output += html.slice(tagStart);
      break;
    }

    const token = html.slice(tagStart, tagEnd + 1);
    const parsed = parseHtmlTagToken(token);
    if (!parsed) {
      if (dropStack.length === 0) output += token;
      cursor = tagEnd + 1;
      continue;
    }

    if (dropStack.length > 0) {
      if (parsed.closing) {
        popDroppedElement(dropStack, parsed.tagName);
      } else if (
        !parsed.selfClosing &&
        !HTML_VOID_ELEMENTS.has(parsed.tagName)
      ) {
        dropStack.push(parsed.tagName);
      }
      cursor = tagEnd + 1;
      continue;
    }

    if (parsed.closing) {
      output += token;
    } else if (shouldRemoveElement(parsed.tagName, parsed.attrs)) {
      if (!parsed.selfClosing && !HTML_VOID_ELEMENTS.has(parsed.tagName)) {
        dropStack.push(parsed.tagName);
      }
    } else {
      output += token;
    }
    cursor = tagEnd + 1;
  }

  return output;
}

export function sanitizeHtml(html: string): string {
  let clean = removeMarkedElements(html);
  clean = clean.replace(/<script[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<style[\s\S]*?<\/style>/gi, '');
  clean = clean.replace(/<noscript[\s\S]*?<\/noscript>/gi, '');
  return clean;
}

const INVISIBLE_UNICODE_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u206A-\u206F\uFEFF\u{E0000}-\u{E007F}]/gu;

/** 移除零宽字符、方向控制字符等不可见 Unicode。 */
export function stripInvisibleUnicode(text: string): string {
  return text.replace(INVISIBLE_UNICODE_RE, '');
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16))
    )
    .replace(/&#(\d+);/gi, (_, dec) =>
      String.fromCharCode(Number.parseInt(dec, 10))
    );
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ''));
}

export function normalizeWhitespace(value: string): string {
  return value
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function extractTitle(html: string): string | undefined {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return undefined;
  return normalizeWhitespace(stripTags(match[1])) || undefined;
}

const turndown = new TurndownService({ headingStyle: 'atx' });
turndown.remove(['script', 'style', 'noscript']);

export function htmlToMarkdown(html: string): string {
  const clean = sanitizeHtml(html);
  const md = turndown.turndown(clean);
  return normalizeWhitespace(md);
}

export function markdownToText(markdown: string): string {
  let text = markdown;
  text = text.replace(/!\[[^\]]*]\([^)]+\)/g, '');
  text = text.replace(/\[([^\]]+)]\([^)]+\)/g, '$1');
  text = text.replace(/```[\s\S]*?```/g, (block) =>
    block.replace(/```[^\n]*\n?/g, '').replace(/```/g, '')
  );
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');
  return normalizeWhitespace(text);
}

export function truncateText(
  value: string,
  maxChars: number
): { text: string; truncated: boolean } {
  if (value.length <= maxChars) return { text: value, truncated: false };
  return { text: value.slice(0, maxChars), truncated: true };
}

type ReadResponseTextResult = {
  text: string;
  truncated: boolean;
};

export async function readResponseText(
  res: Response,
  options?: { maxBytes?: number }
): Promise<ReadResponseTextResult> {
  const maxBytesRaw = options?.maxBytes;
  const maxBytes =
    typeof maxBytesRaw === 'number' &&
    Number.isFinite(maxBytesRaw) &&
    maxBytesRaw > 0
      ? Math.floor(maxBytesRaw)
      : undefined;

  const body = (res as unknown as { body?: unknown }).body;
  if (
    maxBytes &&
    body &&
    typeof body === 'object' &&
    'getReader' in body &&
    typeof (body as { getReader: () => unknown }).getReader === 'function'
  ) {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let bytesRead = 0;
    let truncated = false;
    const parts: string[] = [];

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        let chunk = value;
        if (bytesRead + chunk.byteLength > maxBytes) {
          chunk = chunk.subarray(0, maxBytes - bytesRead);
          truncated = true;
        }

        bytesRead += chunk.byteLength;
        parts.push(decoder.decode(chunk, { stream: true }));

        if (truncated || bytesRead >= maxBytes) {
          truncated = true;
          break;
        }
      }
    } catch {
      // Best-effort: return whatever we decoded so far.
    } finally {
      if (truncated) {
        void reader.cancel().catch(() => undefined);
      }
    }

    parts.push(decoder.decode());
    return { text: parts.join(''), truncated };
  }

  try {
    const text = await res.text();
    return { text, truncated: false };
  } catch {
    return { text: '', truncated: false };
  }
}
