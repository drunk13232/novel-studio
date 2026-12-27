import type {Content} from './api';

export const normalized = (file: Pick<Content, 'content' | 'line_ending'>) =>
  file.line_ending === 'CRLF' ? file.content.replace(/\r\n/g, '\n') : file.content;

export function splitText(text: string) {
  const match = text.match(/^(?:#{1,6}\s+[^\n]+|第[一二三四五六七八九十百千零〇\d]+章[^\n]*)(?:\n+|$)/);
  const prefix = match?.[0] || '';
  return {prefix, body: prefix ? text.slice(prefix.length) : text};
}

/** Count Unicode characters like studio.body_counts without materializing a match
 *  array for every Han character. CodeMirror offsets remain UTF-16 positions. */
export function countText(body: string) {
  let han = 0, characters = 0;
  for (const char of body) {
    const code = char.charCodeAt(0);
    if (code >= 0x3400 && code <= 0x9fff) han++;
    else if (/[\p{White_Space}\u001c-\u001f]/u.test(char)) continue;
    characters++;
  }
  return {han, characters};
}

export function isManuscript(path: string, value: unknown): value is Content {
  if (!value || typeof value !== 'object') return false;
  const file = value as Partial<Content>;
  return file.path === path && typeof file.content === 'string'
    && typeof file.etag === 'string' && /^[0-9a-f]{64}$/.test(file.etag)
    && typeof file.editable === 'boolean' && typeof file.bom === 'boolean'
    && ['LF','CRLF','MIXED'].includes(file.line_ending ?? '');
}

export function matchesSave(previous: Content, output: string, value: unknown): value is Content {
  return isManuscript(previous.path, value) && value.content === output && value.bom === previous.bom;
}
