interface Span { begin: number; end: number }

const MAX_URL = 2048;
const isSpace = (value: string): boolean => /\s/.test(value);

function skipSpaces(text: string, start: number): number {
  let at = start;
  while (at < text.length && isSpace(text[at] ?? '')) at += 1;
  return at;
}

function findWithin(text: string, start: number, wanted: string): number | undefined {
  for (let at = start; at < text.length && at - start <= MAX_URL; at += 1) {
    if (text[at] === wanted) return at;
    if (text[at] === '\n') break;
  }
  return undefined;
}

function inlineLink(text: string, at: number): Span | undefined {
  if (text.slice(at, at + 2) !== '](') return undefined;
  let start = at + 2;
  while (text[start] === ' ' || text[start] === '\t') start += 1;
  if (text[start] === '<') {
    const end = findWithin(text, start + 1, '>');
    return end === undefined ? undefined : { begin: start + 1, end };
  }
  let depth = 0;
  for (let end = start; end < text.length && end - start <= MAX_URL; end += 1) {
    const char = text[end] ?? '';
    if (char === '(') depth += 1;
    if (char === ')') {
      if (depth === 0) return { begin: start, end };
      depth -= 1;
    }
    if (isSpace(char)) return { begin: start, end };
  }
  return undefined;
}

function attribute(text: string, at: number): Span | undefined {
  const length = text.startsWith('src', at) ? 3 : text.startsWith('href', at) ? 4 : 0;
  if (length === 0) return undefined;
  let cursor = skipSpaces(text, at + length);
  if (text[cursor] !== '=') return undefined;
  cursor = skipSpaces(text, cursor + 1);
  const quote = text[cursor];
  if (quote !== '"' && quote !== "'") return undefined;
  const end = findWithin(text, cursor + 1, quote);
  return end === undefined ? undefined : { begin: cursor + 1, end };
}

function referenceDefinition(text: string, lineStart: number): Span | undefined {
  let cursor = lineStart;
  while (cursor - lineStart < 3 && text[cursor] === ' ') cursor += 1;
  if (text[cursor] !== '[') return undefined;
  const close = findWithin(text, cursor + 1, ']');
  if (close === undefined || text.slice(close, close + 2) !== ']:') return undefined;
  cursor = close + 2;
  while (text[cursor] === ' ' || text[cursor] === '\t') cursor += 1;
  let end = cursor;
  while (end < text.length && !isSpace(text[end] ?? '')) end += 1;
  return { begin: cursor, end };
}

function isFence(text: string, lineStart: number): boolean {
  let cursor = lineStart;
  while (cursor - lineStart < 3 && text[cursor] === ' ') cursor += 1;
  return text.startsWith('```', cursor) || text.startsWith('~~~', cursor);
}

function skipCodeSpan(text: string, start: number): number {
  let afterOpen = start;
  while (text[afterOpen] === '`' && afterOpen - start < 8) afterOpen += 1;
  const ticks = text.slice(start, afterOpen);
  for (let cursor = afterOpen; cursor < text.length && cursor - afterOpen <= MAX_URL && text[cursor] !== '\n'; cursor += 1) {
    if (text.startsWith(ticks, cursor)) return cursor + ticks.length;
  }
  return start;
}

function resolve(folder: string, path: string): string | undefined {
  const parts = folder ? folder.split('/') : [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length === 0) return undefined;
    else parts.pop();
  }
  return parts.join('/');
}

function relativeTo(folder: string, target: string): string {
  const from = folder ? folder.split('/') : [];
  const to = target.split('/');
  let common = 0;
  while (common < from.length && common + 1 < to.length && from[common] === to[common]) common += 1;
  return [...Array.from({ length: from.length - common }, () => '..'), ...to.slice(common)].join('/');
}

function decodePath(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

function encodePath(path: string): string {
  return path.replace(/[ %#?()<>"']/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

export class LinkRewriter {
  constructor(private readonly moves: ReadonlyMap<string, string>) {}

  public static canContainLinks(path: string): boolean {
    const name = path.split('/').pop()?.toLowerCase() ?? '';
    return name === 'readme.md' || name.endsWith('.html') || name.endsWith('.htm');
  }

  private retarget(folder: string, url: string, markdown: boolean): string | undefined {
    const cut = url.search(/[?#]/);
    const path = cut < 0 ? url : url.slice(0, cut);
    const suffix = cut < 0 ? '' : url.slice(cut);
    if (path === '' || path.startsWith('//') || path.split('/')[0]?.includes(':')) return undefined;
    const fromRoot = path.startsWith('/');
    if (fromRoot && !markdown) return undefined;
    const resolved = resolve(fromRoot ? '' : folder, decodePath(path));
    const target = resolved === undefined ? undefined : this.moves.get(resolved);
    if (target === undefined) return undefined;
    return `${encodePath(fromRoot ? `/${target}` : relativeTo(folder, target))}${suffix}`;
  }

  public rewrite(filePath: string, text: string): string {
    const markdown = filePath.toLowerCase().endsWith('.md');
    const slash = filePath.lastIndexOf('/');
    const folder = slash < 0 ? '' : filePath.slice(0, slash);
    let output = '';
    let copied = 0;
    let cursor = 0;
    let fenced = false;

    const replace = (span: Span): void => {
      const target = this.retarget(folder, text.slice(span.begin, span.end), markdown);
      if (target !== undefined) {
        output += text.slice(copied, span.begin) + target;
        copied = span.end;
      }
      cursor = Math.max(cursor + 1, span.end);
    };

    while (cursor < text.length) {
      if (markdown && (cursor === 0 || text[cursor - 1] === '\n')) {
        const fence = isFence(text, cursor);
        if (fence) fenced = !fenced;
        if (fence || fenced) {
          const end = text.indexOf('\n', cursor);
          cursor = end < 0 ? text.length : end + 1;
          continue;
        }
        const reference = referenceDefinition(text, cursor);
        if (reference) { replace(reference); continue; }
      }
      if (markdown && text[cursor] === '`') {
        const after = skipCodeSpan(text, cursor);
        if (after !== cursor) { cursor = after; continue; }
      }
      const span = (markdown ? inlineLink(text, cursor) : undefined) ?? attribute(text, cursor);
      if (span) replace(span);
      else cursor += 1;
    }
    return output + text.slice(copied);
  }
}
