import type {ChapterIndex} from './chapter-index';
import {validHead} from './writing-point';

export type ReadingPosition = {
  path: string;
  chapter_id?: string;
  revision: string;
  ratio: number;
  anchor?: number;
  at: string;
};
export type Bookmark = ReadingPosition & {
  id: string;
  stamp: string;
  start: number;
  end: number;
  exact: string;
  prefix: string;
  suffix: string;
  text: string;
  label?: string;
  reading?: boolean;
  // Transient navigation from a passage note. This is never written as a bookmark.
  fromNote?: boolean;
  trashed?: boolean;
};
export type BookmarkAnchor = Pick<Bookmark, 'start' | 'exact' | 'ratio'>;
export type BookmarkDestination = {project: string; item: Bookmark};
export type ReaderHandle = {
  capture: () => BookmarkAnchor | null;
  jump: (item: Bookmark) => boolean;
};

export function shelfURL(project: string) {
  return '/api/projects/' + encodeURIComponent(project) + '/experience/reading';
}

export function knownChapter(index: ChapterIndex, entry: Pick<ReadingPosition, 'path' | 'chapter_id'>) {
  const chapter = index.byPath.get(entry.path);
  if (!chapter || chapter.ambiguous) return;
  if (entry.chapter_id && entry.chapter_id !== (chapter.chapter_id || chapter.card_id)) return;
  return chapter;
}

export function excerpt(text: string, limit = 200) {
  // Limit code points, while editor offsets are UTF-16 units.
  return Array.from(text.slice(0, limit * 2)).slice(0, limit).join('');
}

export function bookmarkPreview(item: Bookmark) {
  // At the start of a paragraph, do not lead with the end of the previous one.
  const before = item.prefix?.split('\n').at(-1) || '';
  const after = item.suffix?.split('\n', 1)[0] || '';
  const line = [before, after].filter(s => s.trim()).join(' ‧ ');
  const sample = item.exact?.trim() || line || item.suffix?.trim() || item.prefix || '';
  return sample.replace(/\s+/gu, ' ').trim();
}

export function resolveBookmark(text: string, revision: string, item: Bookmark) {
  const {start, end, exact, prefix = '', suffix = ''} = item;
  if (typeof exact !== 'string' || typeof prefix !== 'string' || typeof suffix !== 'string'
    || !Number.isSafeInteger(start) || start < 0 || end !== start + exact.length) return null;
  const needle = prefix + exact + suffix;
  let from: number;
  if (item.revision === revision) {
    if (start < prefix.length || !text.startsWith(needle, start - prefix.length)) return null;
    from = start;
  } else {
    // A repeated line can still occupy its old offset after edits. Only one complete
    // context match is safe. This also handles an empty quote at the end of a chapter.
    if (!needle.trim()) return null;
    const first = text.indexOf(needle);
    if (first === -1 || text.indexOf(needle, first + 1) !== -1) return null;
    from = first + prefix.length;
  }
  const to = from + exact.length;
  return validHead(text, from) && validHead(text, to) ? {from, to} : null;
}
