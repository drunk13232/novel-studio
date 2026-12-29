import {api, type Content} from './api';
import {excerpt, resolveBookmark, shelfURL, type Bookmark, type BookmarkAnchor} from './bookmarks';
import type {ReadSelection, RevisionLocate} from './writing-editor';

type Parts = {prefix: string; body: string};

export function captureEditing(parts: Parts, selection: ReadSelection): BookmarkAnchor | null {
  const position = selection(parts.body);
  if (!position) return null;
  const {from, to} = position;
  return {
    start: parts.prefix.length + from,
    exact: excerpt(parts.body.slice(from, Math.min(to, from + 400))),
    ratio: from / Math.max(1, parts.body.length),
  };
}

export function revealEditing(parts: Parts, revision: string, item: Bookmark, locate: RevisionLocate) {
  const location = resolveBookmark(parts.prefix + parts.body, revision, item);
  if (!location) return false;
  const prefix = parts.prefix.length;
  // Old chapter-level bookmarks used offset zero (above the hidden title).
  const from = Math.max(0, location.from - prefix), to = Math.max(0, location.to - prefix);
  return locate(from, to, parts.body, 'mark');
}

export function saveBookmark(
  project: string, file: Content, chapterId: string | undefined, title: string, reading: boolean, anchor: BookmarkAnchor,
) {
  return api<{item: Bookmark; created: boolean}>(shelfURL(project) + '/bookmarks', {
    path: file.path, chapter_id: chapterId, revision: file.etag, text: title, reading, ...anchor,
  }, 'POST');
}
