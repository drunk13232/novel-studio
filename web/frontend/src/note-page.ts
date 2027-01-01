import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {api} from './api';
import {shelfURL, type Bookmark, type ReadingPosition} from './bookmarks';
import type {ChapterIndex, Volume} from './chapter-index';
import {t} from './i18n';
import {chapterCaption, SHELF_CHANGED} from './shelf-list';

export type Passage = Pick<Bookmark, 'revision' | 'start' | 'exact'>;
export type PassageTarget = {path: string; chapter_id: string; passage: Passage};
export type PassageActions = {
  open: (item: Bookmark) => void;
  compare?: (item: Bookmark) => void;
  editLong: (id: string) => void;
  capture?: () => PassageTarget | undefined;
};
export const noteStates = ['OPEN', 'IN_PROGRESS', 'DONE', 'IGNORED', 'ARCHIVED'] as const;
export type NoteState = typeof noteStates[number];
export type NoteFacets = {
  tags: {name: string; count: number}[];
  states: Partial<Record<NoteState, number>>;
  untagged: number;
};
export type WritingNote = {
  id: string;
  stamp: string;
  text: string;
  path?: string;
  chapter_id?: string;
  character?: string;
  trashed?: boolean;
  pinned?: boolean;
  status?: NoteState;
  at: string;
  passage?: Passage & Pick<Bookmark, 'end' | 'prefix' | 'suffix'>;
  tags?: string[];
};
type Page = {
  items: WritingNote[];
  last_read?: ReadingPosition | null;
  watched?: WritingNote | null;
  facets?: NoteFacets;
  total: number;
  matched: number;
  page: number;
  pages: number;
};
export const noNoteFilters = {query: '', pinned_only: false, quoted_only: false, status: undefined as NoteState | undefined, tag: '', untagged: false};
const initial = {...noNoteFilters, page: 1, trash: false, locate_id: ''};
type Filters = typeof initial;
type Labels = {index: ChapterIndex; volumes: Map<string, Volume>; characters: Map<string, string>; language: string};

function searchLabels(query: string, {index, volumes, characters}: Labels) {
  // Match the same localized captions the writer sees, including version labels.
  // Never transmit a complete chapter/character catalog on a routine page read.
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return {};
  const includes = (value: string) => {
    const name = normalize(value);
    return words.some(word => name.includes(word));
  };
  const chapters: Record<string, {chapter_id: string; caption: string}> = Object.create(null);
  for (const [path, chapter] of index.byPath) {
    if (chapter.ambiguous) continue;
    const caption = chapterCaption(chapter, volumes, path);
    if (includes(caption)) chapters[path] = {caption, chapter_id: chapter.chapter_id || chapter.card_id || ''};
  }
  return {chapters, characters: Object.fromEntries(Array.from(characters).filter(([, name]) => includes(name)))};
}

export async function writeNote(project: string, body: Record<string, unknown>, existing?: WritingNote) {
  const url = shelfURL(project) + '/notes';
  const result = existing
    ? await api<{item: WritingNote}>(url + '/' + encodeURIComponent(existing.id), {...body, stamp: existing.stamp}, 'PATCH')
    : await api<{item: WritingNote}>(url, body, 'POST');
  // No text, file paths or selected passages in events or browser preferences.
  window.dispatchEvent(new CustomEvent(SHELF_CHANGED, {detail: url}));
  return result.item;
}

export function useNotePage(project: string, path: string | undefined, labels: Labels, editing?: WritingNote, locate = '') {
  const url = shelfURL(project) + '/notes';
  const [filters, setFilters] = useState({...initial, locate_id: locate});
  const [data, setData] = useState<Page>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState('');
  const [writeError, setWriteError] = useState('');
  const [revision, reload] = useState(0);
  const locked = useRef(false);
  const watch = useRef('');
  const previousQuery = useRef('');
  const current = useRef<AbortController | null>(null);
  const {index, volumes, characters, language} = labels;
  const key = useMemo(() => JSON.stringify({path, ...filters, ...searchLabels(filters.query, {
    index, volumes, characters, language,
  })}), [path, filters, index, volumes, characters, language]);

  useEffect(() => {watch.current = editing?.id || '';}, [editing]);

  const refresh = useCallback(() => {
    setLoading(true);
    reload(n => n + 1);
  }, []);

  useEffect(() => {
    const changed = (e: Event) => {
      if ((e as CustomEvent).detail === url && !locked.current) refresh();
    };
    const notebook = (e: Event) => {
      if ((e as CustomEvent).detail?.project === project) refresh();
    };
    window.addEventListener(SHELF_CHANGED, changed);
    window.addEventListener('studio-notebook-changed', notebook);
    return () => {
      window.removeEventListener(SHELF_CHANGED, changed);
      window.removeEventListener('studio-notebook-changed', notebook);
    };
  }, [project, url, refresh]);

  // Retire an old page before the new filter is painted. An old response
  // must never enable actions briefly under a different query or page number.
  useLayoutEffect(() => {
    const request = new AbortController();
    current.current = request;
    setLoading(true);
    setReadError('');
    const delay = filters.query && previousQuery.current !== filters.query ? 150 : 0;
    previousQuery.current = filters.query;
    const start = window.setTimeout(async () => {
      const timer = window.setTimeout(() => request.abort(), 12000);
      try {
        const result = await api<Page>(url + '/search', {...JSON.parse(key), watch_id: watch.current},
          'POST', {signal: request.signal});
        if (current.current === request) setData(result);
      } catch (e) {
        if (current.current === request) setReadError(request.signal.aborted
          ? t('errors:LOCAL_SERVICE_UNAVAILABLE') : (e as Error).message);
      } finally {
        window.clearTimeout(timer);
        if (current.current === request) setLoading(false);
      }
    }, delay);
    return () => {
      window.clearTimeout(start);
      current.current = null;
      request.abort();
    };
  }, [key, url, revision, filters.query]);

  function filter(fields: Partial<Filters>) {
    setFilters(f => ({...f, locate_id: '', page: 1, ...fields}));
  }

  async function change(body: Record<string, unknown>, existing?: WritingNote) {
    if (locked.current || !data) return false;
    locked.current = true;
    setSaving(true);
    setWriteError('');
    try {
      const saved = await writeNote(project, body, existing);
      // Locate a new note even if many pinned notes occupy the first pages.
      if (!existing) setFilters({...initial, locate_id: saved.id});
      else setFilters(f => ({...f, locate_id: '', page: data.page}));
      refresh();
      return true;
    } catch (e) {
      if ((e as {code?: string}).code === 'READING_CONFLICT') {
        refresh();
        if (body.action !== 'edit') setWriteError((e as Error).message);
      } else setWriteError((e as Error).message);
      return false;
    } finally {
      locked.current = false;
      setSaving(false);
    }
  }

  const latest = editing && (data?.items.find(n => n.id === editing.id)
    || (data?.watched?.id === editing.id ? data.watched : undefined));
  return {data, loading, saving, filters, filter, change, refresh, readError, writeError, latest};
}
