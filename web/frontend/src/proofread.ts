// Read-only candidates in the current editor body. Offsets, including those
// after astral characters, are UTF-16 code units as expected by CodeMirror.
export const categories = ['pair','punctuation','spacing','duplicate'] as const;
export type Category = typeof categories[number];
export type Spot = {from: number; to: number; paragraph: number};
export type Finding = Spot & {kind: Category; first?: Spot; missing?: string};
export type Findings = {items: Finding[]; counts: Record<Category, number>; pairsIncomplete: boolean};
export const perCategory = 160;
const maxDepth = 256;
const pairs: Record<string,string> = {
  '“':'”', '‘':'’', '「':'」', '『':'』', '（':'）', '【':'】', '《':'》', '〈':'〉', '〔':'〕',
  '(' : ')', '[':']', '{':'}',
};
const opening = new Map(Object.entries(pairs).map(([open, close]) => [close, open]));
const quotation = new Set(['“', '‘', '「', '『']);
type Open = Spot & {mark: string};

/** Report possible editing slips, never grammatical judgements or rewrites.
 * Keep independent category budgets so that a pasted table with trailing
 * spaces cannot hide a repeated paragraph or an unclosed quote. */
export function proofread(body: string): Findings {
  const items: Finding[] = [];
  const counts: Findings['counts'] = {pair:0, punctuation:0, spacing:0, duplicate:0};
  const seen = new Map<string, Spot>();
  const stack: Open[] = [];
  let paragraph = 0, pairsIncomplete = false;
  function add(kind: Category, spot: Spot, extra?: {first?: Spot; missing?: string}) {
    if (++counts[kind] <= perCategory) items.push({kind, ...spot, ...extra});
  }
  function unclosed({mark, ...spot}: Open) {
    add('pair', spot, {missing:pairs[mark]});
  }
  for (const line of body.matchAll(/[^\n]+/g)) {
    const raw = line[0].replace(/\r$/, '');
    const text = raw.trim();
    if (!text) continue;
    paragraph++;
    const at = line.index, first = at + raw.length - raw.trimStart().length;
    // Only verbatim, substantial repeated paragraphs. Short refrains, word
    // repetitions and expressive sequences such as ?! or …… are left alone.
    if (text.length >= 12 && /[\p{L}\p{N}]/u.test(text)) {
      const prior = seen.get(text);
      const spot = {paragraph, from:first, to:first+text.length};
      if (prior) add('duplicate', spot, {first:prior});
      else seen.set(text, spot);
    }
    const last = first+text.length;
    if (last < at+raw.length && /^[ \t\u3000]+$/u.test(raw.slice(last-at))) {
      add('spacing', {paragraph, from:last, to:at+raw.length});
    }
    for (const match of raw.matchAll(/，{2,}|；{2,}|、{2,}|。{2,}/gu)) {
      const value = match[0];
      if (value.startsWith('。') && value.length !== 2) continue;
      const from = at + match.index;
      add('punctuation',
        {paragraph, from, to:from+value.length});
    }

    if (pairsIncomplete) continue;
    const lastQuote = raw.lastIndexOf('’');
    for (const match of raw.matchAll(/[“”‘’「」『』（）【】《》〈〉〔〕()[\]{}]/gu)) {
      const mark = match[0], i = match.index, from = at + i;
      const top = stack.at(-1);
      if (pairs[mark]) {
        // A continuing quotation may reopen at the start of each paragraph.
        if (from === first && quotation.has(mark) && top?.mark === mark && top.paragraph !== paragraph) continue;
        if (stack.length >= maxDepth) {
          pairsIncomplete = true;
          break;
        }
        stack.push({mark, paragraph, from, to:from+1});
      } else {
        if (mark === '’' && /[A-Za-z0-9]/.test(raw[i-1] || '')) {
          // English contractions and common possessives inside quoted speech.
          const possessive = i < lastQuote && /s/i.test(raw[i-1]) && /\s/.test(raw[i+1])
            && /[a-z]/.test(raw.charAt(i+2));
          if (/[A-Za-z0-9]/.test(raw[i+1] || '') || top?.mark !== '‘' || possessive) continue;
        }
        const wanted = opening.get(mark)!;
        let j = stack.length - 1;
        while (j >= 0 && stack[j].mark !== wanted) j--;
        if (j < 0) {
          add('pair', {paragraph, from, to:from+1}, {missing:wanted});
          continue;
        }
        while (stack.length-1 > j) unclosed(stack.pop()!);
        stack.pop();
      }
    }
  }
  if (!pairsIncomplete) for (const mark of stack) unclosed(mark);
  items.sort((a,b) => a.from - b.from || a.to - b.to);
  return {items, counts, pairsIncomplete};
}

export function proofExcerpt(body: string, finding: Finding) {
  const {from, to} = finding;
  let start = Math.max(0, from - 19), end = Math.min(body.length, to + 23);
  if (/[\uDC00-\uDFFF]/.test(body.charAt(start))) start--;
  if (/[\uD800-\uDBFF]/.test(body.charAt(end-1))) end++;
  const before = body.slice(start,from).split('\n').at(-1);
  const after = body.slice(to,end).split('\n')[0];
  let hit = body.slice(from, Math.min(to,from+60));
  if (finding.kind === 'spacing') hit = hit.replace(/ /g, '·').replace(/\t/g, '⇥').replace(/\u3000/g, '□');
  if (hit.length > 58) {
    const limit = /[\uD800-\uDBFF]/.test(hit[55]) ? 55 : 56;
    hit = hit.slice(0, limit)+'…';
  }
  return {before, hit, after};
}
