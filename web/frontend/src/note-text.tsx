import {useMemo, useState, type ReactNode} from 'react';
import {t} from './i18n';

const normalize = (value: string) => value.normalize('NFKC').toLowerCase();

// Match full-width spellings without rewriting the displayed text. An offset in
// the normalized string is not necessarily an offset in the original passage.
function matchingCharacters(chars: string[], query: string) {
  const terms = new Set(normalize(query).split(/\s+/).filter(Boolean));
  const hits = new Uint8Array(chars.length);
  if (!terms.size) return hits;
  const folded = chars.map(normalize);
  const value = folded.join('');
  const offsets = new Uint32Array(value.length);
  let at = 0;
  folded.forEach((char, i) => {
    offsets.fill(i, at, at + char.length);
    at += char.length;
  });
  for (const term of terms) {
    let start = value.indexOf(term);
    while (start !== -1) {
      hits.fill(1, offsets[start], offsets[start + term.length - 1] + 1);
      start = value.indexOf(term, start + term.length);
    }
  }
  return hits;
}

export function NoteText({text, query, quote = false}: {text: string; query: string; quote?: boolean}) {
  const [expanded, setExpanded] = useState(false);
  const {chars, hits} = useMemo(() => {
    const chars = Array.from(text);
    return {chars, hits: matchingCharacters(chars, query)};
  }, [text, query]);
  const first = hits.indexOf(1);
  let from = 0, to = chars.length;
  if (!expanded) {
    // Show the match even if it is deep inside a long note.
    if (first > 100) from = first - 40;
    to = Math.min(chars.length, from + 144);
    let breaks = 0;
    for (let i = from; i < to; i++) {
      if (chars[i] === '\n' && ++breaks >= 4) {
        if (i < first) {from = i + 1; breaks = 0;}
        else {to = i; break;}
      }
    }
  }
  const content: ReactNode[] = [];
  for (let at = from; at < to;) {
    let end = at + 1;
    while (end < to && hits[end] === hits[at]) end++;
    const run = chars.slice(at, end).join('');
    content.push(hits[at] ? <mark key={at}>{run}</mark> : run);
    at = end;
  }
  const Tag = quote ? 'blockquote' : 'p';
  const body = <Tag dir="auto" className={quote ? 'passage-quote' : undefined}>
    {from > 0 && '…'}{content}{to < chars.length && '…'}
  </Tag>;
  if (!expanded && !from && to === chars.length) return body;
  return <div className="note-long">
    {body}
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? t('common:collapse') : t('common:expand')}
    </button>
  </div>;
}
