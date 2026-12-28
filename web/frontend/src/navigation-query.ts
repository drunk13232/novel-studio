import type {Volume} from './chapter-index';

/** Local directory only. No file reads or manuscript text in this index. */
type ChapterLabel = {
  number: number; display_number?: number; title?: string; volume_id?: string; path?: string | null;
};
export type ChapterFilter = {volume?: string; kind?: 'all' | 'written' | 'planned'};

export function chineseChapterNumber(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 9999) return String(n);
  const digits = '零一二三四五六七八九';
  if (n < 10) return digits[n];
  const unit = n < 100 ? 10 : n < 1000 ? 100 : 1000;
  const prefix = n < 20 ? '' : digits[Math.floor(n / unit)];
  const suffix = n % unit;
  return prefix + (unit === 10 ? '十' : unit === 100 ? '百' : '千') +
    (suffix ? (suffix < unit / 10 ? '零' : '') +
      (suffix >= 10 && suffix < 20 ? '一' : '') + chineseChapterNumber(suffix) : '');
}

const localDigits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹०१२३४५६७८९০১২৩৪৫৬৭৮৯๐๑๒๓๔๕๖๗๘๙';
const fold = (s: string) => s.normalize('NFKC').trim().toLowerCase()
  .replace(/\s+/gu, ' ').replace(/[٠-٩۰-۹०-९০-৯๐-๙]/gu, digit => String(localDigits.indexOf(digit) % 10));
const ordinal = (s: string) => s.replace(/^0+(?=\d)/, '').replaceAll('两', '二').replaceAll('〇', '零');
const aliases = (n: number) => [String(n), chineseChapterNumber(n)];

// Keep the original objects and server order, including chapters without a volume or draft.
export function chapterLookup<T extends ChapterLabel>(chapters: T[], volumes: Volume[] = []) {
  const groups = new Map(volumes.map(v => [v.id, {
    volume: v, name: fold(v.title), numbers: aliases(v.number),
  }]));
  return chapters.map(chapter => {
    const group = groups.get(chapter.volume_id || '');
    return {
      chapter, volume: group?.volume, volumeTitle: group?.name || '', volumeNumbers: group?.numbers,
      title: fold(chapter.title || ''), display: aliases(chapter.display_number ?? chapter.number),
      storage: aliases(chapter.number),
    };
  });
}

// Parse the query once. A volume-qualified number always means its displayed number.
function parseAddress(value: string) {
  const pair = /^(\d+)\s*[:/]\s*(\d+)(?:\s+|$)/.exec(value);
  const volumes: string[] = pair ? [ordinal(pair[1])] : [];
  const numbers: string[] = pair ? [ordinal(pair[2])] : [];
  const slots: string[] = [];
  const words = value.slice(pair?.[0].length || 0)
    .replace(/(?:第\s*)?([0-9零〇一二两三四五六七八九十百千]{1,12})\s*([卷巻章])/gu, (_, n, unit) => {
      (unit === '章' ? numbers : volumes).push(ordinal(n));
      return ' ';
    })
    .replace(/卷\s*([0-9零〇一二两三四五六七八九十百千]{1,12})|\bvol(?:ume)?\.?\s*(\d+)\b/gu, (_, cn, en) => {
      volumes.push(ordinal(cn || en));
      return ' ';
    })
    .replace(/\bch(?:apter)?\.?\s*(\d+)\b|#(\d+)\b/gu, (_, chapter, file) => {
      (chapter ? numbers : slots).push(ordinal(chapter || file));
      return ' ';
    })
    .split(' ').filter(Boolean);
  return {volumes, numbers, slots, words:words.map(text => ({
    text, numeric:/^\d+$/.test(text) ? ordinal(text) : undefined,
  }))};
}

export function findChapters<T extends ChapterLabel>(
  rows: ReturnType<typeof chapterLookup<T>>, query: string, filter: ChapterFilter = {},
) {
  const value = fold(query);
  if (!value && !filter.volume && (!filter.kind || filter.kind === 'all')) return rows;
  const {volumes, numbers, slots, words} = parseAddress(value);
  const scoped = !!filter.volume || volumes.length > 0;
  const numeric = /^\d+$/.test(value) ? ordinal(value) : '';
  const direct: typeof rows = [], legacy: typeof rows = [], partial: typeof rows = [];
  for (const row of rows) {
    const {chapter, title, display, storage, volumeNumbers, volumeTitle} = row;
    if (filter.volume && filter.volume !== chapter.volume_id) continue;
    if (filter.kind === 'written' && !chapter.path || filter.kind === 'planned' && chapter.path) continue;
    if (volumes.some(v => !volumeNumbers?.includes(v)) || slots.some(n => storage[0] !== n)) continue;
    if (numeric) {
      if (display[0] === numeric) direct.push(row);
      else if (!scoped && storage[0] === numeric) legacy.push(row);
      else if (title.includes(value) || volumeTitle.includes(value)) partial.push(row);
      continue;
    }
    const byDisplay = numbers.every(n => display.includes(n));
    const byStorage = !scoped && numbers.every(n => storage.includes(n));
    const byWords = words.every(word => title.includes(word.text) || volumeTitle.includes(word.text) ||
      word.numeric === display[0] || (!scoped && word.numeric === storage[0]));
    if (byDisplay && byWords) direct.push(row);
    else if (byStorage && byWords) legacy.push(row);
    else if (title.includes(value)) partial.push(row);
  }
  return direct.concat(legacy, partial);
}

export function chapterMatches(chapter: ChapterLabel, query: string) {
  return findChapters(chapterLookup([chapter]), query).length > 0;
}

export function bookMatches(book: {title: string; genre?: string; writing?: {form?: string}}, query: string, form = '') {
  if (form && (book.writing?.form || 'novel') !== form) return false;
  const text = [book.title, book.genre || ''].join(' ').toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(value => text.includes(value));
}
