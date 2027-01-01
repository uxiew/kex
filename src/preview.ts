// 原生零 WebView 混排预览解析引擎（支持 Markdown 文档排版、Unified/Split Git Diff 变更对比、轻量源码着色与图像检测）：
// - Git Diff 解析、词元级 LCS 行内差异着色与单/双栏上下文折叠统一复用 @kuaw/ui/diff；
// - Markdown 与轻量源码语法着色全部基于单遍线性扫描与 @kuaw/runtime SpanRange 构建，零外部依赖、零正则回溯风险。
import { extname, highlightCode, highlightMatches, type SpanRange } from '@kuaw/vue';

export {
  buildSplitDiffRows,
  parseUnifiedDiff,
  segmentDiffHunkLines,
  segmentSplitDiffRows,
  type DiffFileCard,
  type DiffHunk,
  type DiffLine,
  type DiffLineClickPayload,
  type DiffRenderChunk,
  type DiffSplitChunk,
  type DiffSplitRow,
  type DiffViewMode,
  type ParsedDiffDocument,
} from '@kuaw/ui';

export type ArtifactKind = 'markdown' | 'diff' | 'code' | 'image';

export interface InlineLink {
  readonly label: string;
  readonly target: string;
}

export interface RichInline {
  readonly text: string;
  readonly spans: SpanRange[];
  readonly links: InlineLink[];
}

export interface MarkdownListItem {
  readonly bullet: string;
  readonly checked: boolean | null;
  readonly content: RichInline;
}

export type MarkdownBlock =
  | { readonly kind: 'frontmatter'; readonly entries: readonly { key: string; value: string }[] }
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3 | 4; readonly anchor: string; readonly content: RichInline }
  | { readonly kind: 'paragraph'; readonly content: RichInline }
  | { readonly kind: 'quote'; readonly content: RichInline }
  | { readonly kind: 'code'; readonly lang: string; readonly code: string; readonly spans: SpanRange[] }
  | { readonly kind: 'list'; readonly items: readonly MarkdownListItem[] }
  | { readonly kind: 'table'; readonly headers: readonly RichInline[]; readonly rows: readonly (readonly RichInline[])[] }
  | { readonly kind: 'image'; readonly alt: string; readonly src: string };

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.svg']);
const MD_EXTS = new Set(['.md', '.markdown', '.mdx']);
const DIFF_EXTS = new Set(['.diff', '.patch']);

export function detectArtifactKind(filePath: string): ArtifactKind {
  const ext = extname(filePath).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (MD_EXTS.has(ext)) return 'markdown';
  if (DIFF_EXTS.has(ext)) return 'diff';
  return 'code';
}

const CODE_KEYWORDS = new Set([
  'import', 'export', 'from', 'const', 'let', 'var', 'function', 'async', 'await', 'return',
  'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally',
  'interface', 'type', 'class', 'extends', 'implements', 'new', 'typeof', 'void', 'true', 'false', 'null',
  'struct', 'typedef', 'static', 'inline', 'enum', 'sizeof', 'bool', 'int', 'char', 'float', 'double',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'size_t', 'fn', 'pub', 'mut', 'impl', 'use', 'def',
]);

const isIdentStart = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
const isIdentChar = (c: number) => isIdentStart(c) || (c >= 48 && c <= 57);
const isDigit = (c: number) => c >= 48 && c <= 57;

/** 轻量单遍源码语法着色（支持 C/C++/TS/JS/Vue/Rust/Python/Shell/JSON/Log） */
export function highlightSourceBlock(code: string, langHint = ''): SpanRange[] {
  if (!code) return [];
  const low = langHint.trim().toLowerCase().replace(/^\./, '');
  if (low === 'json') return highlightCode(code, 'json');
  if (low === 'http') return highlightCode(code, 'http');
  if (low === 'log') return highlightCode(code, 'log');

  const out: SpanRange[] = [];
  const n = code.length;
  const hashComment = low === 'sh' || low === 'bash' || low === 'zsh' || low === 'py' || low === 'python' || low === 'yaml' || low === 'yml' || low === 'toml';
  let i = 0;

  while (i < n && out.length < 16384) {
    const c = code.charCodeAt(i);
    if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 47) {
      let j = code.indexOf('\n', i + 2);
      if (j < 0) j = n;
      out.push({ start: i, end: j, color: 'muted' });
      i = j;
      continue;
    }
    if (c === 47 && i + 1 < n && code.charCodeAt(i + 1) === 42) {
      let j = code.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      out.push({ start: i, end: j, color: 'muted' });
      i = j;
      continue;
    }
    if (c === 35) {
      let j = code.indexOf('\n', i + 1);
      if (j < 0) j = n;
      if (hashComment) {
        out.push({ start: i, end: j, color: 'muted' });
        i = j;
        continue;
      }
      let k = i + 1;
      while (k < j && isIdentChar(code.charCodeAt(k))) k++;
      if (k > i + 1) out.push({ start: i, end: k, color: '#c084fc', bold: true });
      i = k;
      continue;
    }
    if (c === 34 || c === 39 || c === 96) {
      let j = i + 1;
      while (j < n) {
        const ch = code.charCodeAt(j);
        if (ch === 92) { j += 2; continue; }
        if (ch === c || (c !== 96 && ch === 10)) {
          if (ch === c) j++;
          break;
        }
        j++;
      }
      out.push({ start: i, end: j, color: '#22c55e' });
      i = j;
      continue;
    }
    if (isDigit(c)) {
      let j = i + 1;
      while (j < n) {
        const ch = code.charCodeAt(j);
        if (isIdentChar(ch) || ch === 46) j++;
        else break;
      }
      out.push({ start: i, end: j, color: '#f59e0b' });
      i = j;
      continue;
    }
    if (isIdentStart(c)) {
      let j = i + 1;
      while (j < n && isIdentChar(code.charCodeAt(j))) j++;
      const word = code.slice(i, j);
      if (CODE_KEYWORDS.has(word)) {
        out.push({ start: i, end: j, color: '#38bdf8', bold: true });
      } else if (c >= 65 && c <= 90 && word.length > 1) {
        out.push({ start: i, end: j, color: '#fbbf24' });
      }
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

/** 解析单段 Markdown 内联标记（`code`、**bold**、[label](url)），并叠加可选搜索高亮 */
export function parseInlineMarkdown(raw: string, searchQuery = ''): RichInline {
  let out = '';
  const spans: SpanRange[] = [];
  const links: InlineLink[] = [];
  let i = 0;
  const n = raw.length;

  while (i < n) {
    if (raw[i] === '`') {
      const end = raw.indexOf('`', i + 1);
      if (end > i + 1) {
        const st = out.length;
        const inner = raw.slice(i + 1, end);
        out += inner;
        spans.push({ start: st, end: out.length, mono: true, color: 'accent', backgroundColor: '#64748b26' });
        i = end + 1;
        continue;
      }
    }
    if (raw[i] === '*' && raw[i + 1] === '*') {
      const end = raw.indexOf('**', i + 2);
      if (end > i + 2) {
        const st = out.length;
        out += raw.slice(i + 2, end);
        spans.push({ start: st, end: out.length, bold: true });
        i = end + 2;
        continue;
      }
    }
    if (raw[i] === '[') {
      const rb = raw.indexOf(']', i + 1);
      if (rb > i + 1 && raw[rb + 1] === '(') {
        const rp = raw.indexOf(')', rb + 2);
        if (rp > rb + 2) {
          const rawLabel = raw.slice(i + 1, rb).replace(/`/g, '');
          const target = raw.slice(rb + 2, rp).trim();
          const st = out.length;
          out += rawLabel;
          spans.push({ start: st, end: out.length, color: 'accent', bold: true });
          if (target) links.push({ label: rawLabel, target });
          i = rp + 1;
          continue;
        }
      }
    }
    out += raw[i]!;
    i++;
  }

  if (searchQuery.trim()) {
    spans.push(...highlightMatches(out, searchQuery.trim()));
  }
  return { text: out, spans, links };
}

function splitTableCells(line: string, query: string): RichInline[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map(cell => parseInlineMarkdown(cell.trim(), query));
}

function isTableSeparator(line: string): boolean {
  const t = line.trim();
  return t.includes('|') && /^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(t);
}

/** 将整篇 Markdown 拆解为原生可渲染的结构化块序列 */
export function parseMarkdownDocument(source: string, searchQuery = ''): MarkdownBlock[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  if (lines[0]?.trim() === '---') {
    let end = -1;
    for (let k = 1; k < Math.min(lines.length, 40); k++) {
      if (lines[k]?.trim() === '---') { end = k; break; }
    }
    if (end > 1) {
      const entries: { key: string; value: string }[] = [];
      for (let k = 1; k < end; k++) {
        const line = lines[k] ?? '';
        const colon = line.indexOf(':');
        if (colon > 0) {
          entries.push({
            key: line.slice(0, colon).trim(),
            value: line.slice(colon + 1).trim().replace(/^['"]|['"]$/g, ''),
          });
        }
      }
      if (entries.length > 0) blocks.push({ kind: 'frontmatter', entries });
      i = end + 1;
    }
  }

  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    if (!trimmed || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const fence = trimmed.startsWith('````') ? '````' : '```';
      const lang = trimmed.slice(fence.length).trim();
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith(fence)) {
        body.push(lines[i] ?? '');
        i++;
      }
      if (i < lines.length) i++;
      const code = body.join('\n');
      const spans = highlightSourceBlock(code, lang);
      if (searchQuery.trim()) spans.push(...highlightMatches(code, searchQuery.trim()));
      blocks.push({ kind: 'code', lang, code, spans });
      continue;
    }

    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = Math.min(4, hMatch[1]!.length) as 1 | 2 | 3 | 4;
      const content = parseInlineMarkdown(hMatch[2]!.trim(), searchQuery);
      const anchor = content.text.toLowerCase().replace(/\s+/g, '-');
      blocks.push({ kind: 'heading', level, anchor, content });
      i++;
      continue;
    }

    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch && imgMatch[2]) {
      blocks.push({ kind: 'image', alt: imgMatch[1] ?? '', src: imgMatch[2].trim() });
      i++;
      continue;
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1] ?? '')) {
      const headers = splitTableCells(trimmed, searchQuery);
      i += 2;
      const rows: RichInline[][] = [];
      while (i < lines.length) {
        const rl = (lines[i] ?? '').trim();
        if (!rl || !rl.includes('|')) break;
        rows.push(splitTableCells(rl, searchQuery));
        i++;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        qLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ kind: 'quote', content: parseInlineMarkdown(qLines.join(' '), searchQuery) });
      continue;
    }

    if (/^([-*+]|\d+\.)\s+/.test(trimmed)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const l = (lines[i] ?? '').trim();
        const lm = /^([-*+]|\d+\.)\s+(.*)$/.exec(l);
        if (!lm) break;
        let rest = lm[2] ?? '';
        let checked: boolean | null = null;
        if (rest.startsWith('[x] ') || rest.startsWith('[X] ')) {
          checked = true;
          rest = rest.slice(4);
        } else if (rest.startsWith('[ ] ')) {
          checked = false;
          rest = rest.slice(4);
        }
        items.push({
          bullet: /^\d+\./.test(lm[1]!) ? lm[1]! : '•',
          checked,
          content: parseInlineMarkdown(rest, searchQuery),
        });
        i++;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }

    const pLines: string[] = [];
    while (i < lines.length) {
      const l = (lines[i] ?? '').trim();
      if (!l || l.startsWith('#') || l.startsWith('```') || l.startsWith('>') || /^([-*+]|\d+\.)\s+/.test(l)) break;
      if (l.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1] ?? '')) break;
      pLines.push(l);
      i++;
    }
    if (pLines.length > 0) {
      blocks.push({ kind: 'paragraph', content: parseInlineMarkdown(pLines.join(' '), searchQuery) });
    } else {
      i++;
    }
  }

  return blocks;
}
