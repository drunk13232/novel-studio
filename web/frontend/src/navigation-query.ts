/** Local display filtering only; authoritative full-text search stays in SQLite. */
function numberTerms(number: number) {
  return [number, String(number).padStart(3, '0'), `第${number}章`, `chapter ${number}`].join(' ');
}

export function chapterMatches(chapter: {number: number; display_number?: number; title?: string}, query: string) {
  const value = query.trim().toLocaleLowerCase();
  if (!value) return true;
  const {number, display_number} = chapter;
  const text = [chapter.title || '', numberTerms(number)];
  // Preserve legacy number lookups while also accepting the number shown in the current volume.
  if (display_number != null && display_number !== number) text.push(numberTerms(display_number));
  return text.join(' ').toLocaleLowerCase().includes(value);
}

export function bookMatches(book: {title: string; genre?: string; writing?: {form?: string}}, query: string, form = '') {
  if (form && (book.writing?.form || 'novel') !== form) return false;
  const text = [book.title, book.genre || ''].join(' ').toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(value => text.includes(value));
}
