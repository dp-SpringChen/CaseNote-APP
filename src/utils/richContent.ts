/**
 * Case content used to be plain text; since v2.3 it is HTML produced by the
 * rich-text editor (paragraphs, links and inline images). Old plain-text
 * content is still accepted everywhere and converted on the fly.
 */

const HTML_CONTENT_RE = /^\s*<(p|h[1-6]|ul|ol|li|blockquote|pre|img|hr|div|br|table)[\s>/]/i;
const URL_RE = /\bhttps?:\/\/[^\s<>"'，。；、）)\]]+/gi;

export function isHtmlContent(content: string): boolean {
  return HTML_CONTENT_RE.test(content);
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function linkify(escapedLine: string): string {
  return escapedLine.replace(URL_RE, (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${url}</a>`);
}

/** Plain text → editor HTML: one paragraph per line, bare URLs become links. */
export function plainTextToHtml(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line ? `<p>${linkify(escapeHtml(line))}</p>` : '<p></p>'))
    .join('');
}

/** Any stored content (HTML or legacy plain text) → editor HTML. */
export function contentToHtml(content: string): string {
  if (!content) return '';
  return isHtmlContent(content) ? content : plainTextToHtml(content);
}

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'TR']);

interface WalkOptions {
  link: (text: string, href: string) => string;
  image: (alt: string) => string;
  listItem: (ordered: boolean, index: number) => string;
  codeBlock: (code: string, language: string) => string;
  table: (rows: string[][], headerRow: boolean) => string;
}

function walk(node: Node, opts: WalkOptions, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(node.textContent ?? '');
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as Element;
  const tag = el.tagName;
  if (tag === 'BR') {
    out.push('\n');
    return;
  }
  if (tag === 'IMG') {
    out.push(opts.image(el.getAttribute('alt') || el.getAttribute('title') || ''));
    return;
  }
  if (tag === 'HR') {
    out.push('\n---\n');
    return;
  }
  if (tag === 'PRE') {
    // Code keeps its own line breaks and indentation, untouched.
    const lang = /language-([\w+#.-]+)/.exec(el.querySelector('code')?.className ?? '')?.[1] ?? '';
    out.push('\n', opts.codeBlock((el.textContent ?? '').replace(/\n$/, ''), lang), '\n\n');
    return;
  }
  if (tag === 'TABLE') {
    const rows = Array.from(el.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.children).map((cell) => {
        const inner: string[] = [];
        cell.childNodes.forEach((c) => walk(c, opts, inner));
        return inner.join('').replace(/\s*\n\s*/g, ' ').trim();
      })
    );
    const headerRow = !!el.querySelector('tr')?.querySelector('th');
    if (rows.length > 0) out.push('\n', opts.table(rows, headerRow), '\n\n');
    return;
  }
  if (tag === 'A') {
    const inner: string[] = [];
    el.childNodes.forEach((c) => walk(c, opts, inner));
    out.push(opts.link(inner.join(''), el.getAttribute('href') ?? ''));
    return;
  }
  if (tag === 'LI') {
    const parent = el.parentElement;
    const ordered = parent?.tagName === 'OL';
    const index = parent ? Array.from(parent.children).indexOf(el) : 0;
    out.push(opts.listItem(ordered, index));
  }
  el.childNodes.forEach((c) => walk(c, opts, out));
  if (BLOCK_TAGS.has(tag)) out.push('\n');
}

// Search and the case list convert every case on each keystroke: remember results.
const textCaches = new Map<WalkOptions, Map<string, string>>();
const TEXT_CACHE_MAX = 1000;

function htmlToText(html: string, opts: WalkOptions): string {
  let cache = textCaches.get(opts);
  if (!cache) textCaches.set(opts, (cache = new Map()));
  const cached = cache.get(html);
  if (cached !== undefined) return cached;
  const text = htmlToTextUncached(html, opts);
  if (cache.size >= TEXT_CACHE_MAX) cache.clear();
  cache.set(html, text);
  return text;
}

function htmlToTextUncached(html: string, opts: WalkOptions): string {
  // Image data is irrelevant for text and can be megabytes: drop it before parsing.
  const light = html.replace(/\ssrc="data:[^"]*"/gi, ' src=""');
  const doc = new DOMParser().parseFromString(`<body>${light}</body>`, 'text/html');
  const out: string[] = [];
  doc.body.childNodes.forEach((c) => walk(c, opts, out));
  return out
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .replace(/\s+$/, '');
}

const PLAIN: WalkOptions = {
  link: (text, href) => (href && text.trim() !== href ? `${text} (${href})` : text || href),
  image: (alt) => (alt ? `[圖片：${alt}]` : '[圖片]'),
  listItem: (ordered, i) => (ordered ? `${i + 1}. ` : '• '),
  codeBlock: (code) => code,
  table: (rows) => rows.map((r) => r.join(' | ')).join('\n'),
};

const MARKDOWN: WalkOptions = {
  link: (text, href) => (href ? `[${text || href}](${href})` : text),
  image: (alt) => (alt ? `[圖片：${alt}]` : '[圖片]'),
  listItem: (ordered, i) => (ordered ? `${i + 1}. ` : '- '),
  codeBlock: (code, lang) => {
    const fence = code.includes('```') ? '~~~~' : '```';
    return `${fence}${lang}\n${code}\n${fence}`;
  },
  table: (rows) => {
    // Markdown tables need a header row: the first row serves as one.
    const width = Math.max(...rows.map((r) => r.length));
    const line = (r: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;
    return [line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
  },
};

/** Readable plain text, for previews, CSV and search. Images show as [圖片]. */
export function contentToPlainText(content: string): string {
  if (!content) return '';
  if (!isHtmlContent(content)) return content;
  return htmlToText(content, PLAIN);
}

/** Markdown-flavoured text for the Markdown export. */
export function contentToMarkdown(content: string): string {
  if (!content) return '';
  if (!isHtmlContent(content)) return content;
  return htmlToText(content, MARKDOWN);
}

/** True when the content has neither text nor images. */
export function isContentEmpty(content: string): boolean {
  if (!content.trim()) return true;
  if (!isHtmlContent(content)) return false;
  if (/<img\s/i.test(content)) return false;
  return contentToPlainText(content).trim() === '';
}

/** HTML for links and images that used to be stored beside the content. */
export function attachmentsToHtml(
  links: { label: string; url: string }[],
  images: { caption: string; src: string }[]
): string {
  const parts: string[] = [];
  if (links.length > 0) {
    parts.push('<p><strong>相關連結</strong></p>');
    for (const l of links) {
      const url = escapeHtml(l.url);
      const label = escapeHtml(l.label.trim() || l.url);
      parts.push(`<p><a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${label}</a></p>`);
    }
  }
  if (images.length > 0) {
    parts.push('<p><strong>附圖</strong></p>');
    for (const m of images) {
      const caption = escapeHtml(m.caption.trim());
      if (caption) parts.push(`<p>${caption}</p>`);
      parts.push(`<img src="${escapeHtml(m.src)}" alt="${caption}">`);
    }
  }
  return parts.join('');
}
