export type Paragraph = {
  number:number;
  from:number;
  text:string;
  hit?:number;
  length?:number;
};

/** Offsets refer to the editor body, never to a saved file or its hidden heading.
 * Keep indentation in the range and ignore blank rows, as the old menu did. */
export function paragraphsOf(body: string): Paragraph[] {
  const rows: Paragraph[] = [];
  for (const line of body.matchAll(/[^\n]+/g)) {
    if (line[0].trim()) rows.push({number:rows.length+1, from:line.index, text:line[0]});
  }
  return rows;
}

export function paragraphAt(rows: Paragraph[], head: number) {
  if (!rows.length) return -1;
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].from <= head) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo-1);
}

export function findParagraphs(rows: Paragraph[], query: string) {
  const term = query.trim();
  if (!term) return rows;
  const number = /^(?:第\s*|#\s*)?(\d+)\s*段?$/.exec(term.normalize('NFKC'));
  if (number) {
    const row = rows[Number(number[1])-1];
    return row ? [row] : [];
  }
  // Treat punctuation as text. The match index in the original string is the
  // same UTF-16 offset used by CodeMirror, including the text after emoji.
  const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
  const matches: Paragraph[] = [];
  for (const row of rows) {
    const match = literal.exec(row.text);
    if (match) matches.push({...row,hit:match.index,length:match[0].length});
  }
  return matches;
}

export function paragraphExcerpt(row: Paragraph) {
  const {text,hit=0,length=0} = row;
  let start = Math.max(0,hit-18);
  let end = Math.min(text.length,Math.max(hit+length+32,start+68));
  if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--;
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++;
  return {
    before:(start ? '…' : '') + text.slice(start,hit),
    match:text.slice(hit,hit+length),
    after:text.slice(hit+length,end) + (end < text.length ? '…' : ''),
  };
}
