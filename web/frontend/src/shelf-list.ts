import {useCallback, useEffect, useRef, useState} from 'react';
import {api} from './api';
import {shelfURL, type ReadingPosition} from './bookmarks';
import {chapterNumber, type Chapter, type Volume} from './chapter-index';
import {t} from './i18n';

type RecordVersion = {id: string; stamp: string};
export type WritingNote = RecordVersion & {
  text: string;
  path?: string;
  chapter_id?: string;
  character?: string;
  trashed?: boolean;
  pinned?: boolean;
  at: string;
};
const SHELF_CHANGED = 'studio-shelf-changed';
type List<T> = {items: T[]; last_read?: ReadingPosition | null};

export function chapterCaption(chapter: Chapter, volumes: Map<string, Volume>, path?: string) {
  const volume = volumes.get(chapter.volume_id);
  const name = chapter.kind === 'story'
    ? t('navigation:standaloneManuscript')
    : t('navigation:chapterLabel', {number: chapterNumber(chapter)});
  const version = path && chapter.versions?.find(v => v.path === path);
  return [
    volume && t('navigation:volumeLabel', {number: volume.number}) + ' ' + volume.title,
    name + ' ' + chapter.title,
    version && chapter.versions.length > 1 ? version.label : '',
  ].filter(Boolean).join(' · ');
}

export function useShelfList<T extends RecordVersion>(
  project: string, kind: 'bookmarks' | 'notes', enabled = true, path?: string,
) {
  const url = shelfURL(project) + '/' + kind;
  const readURL = url + (path === undefined ? '' : '?path=' + encodeURIComponent(path));
  const [data, setData] = useState<List<T>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = useRef<AbortController | null>(null);
  const begin = () => {
    owner.current?.abort();
    const controller = new AbortController();
    owner.current = controller;
    setBusy(true);
    setError('');
    return controller;
  };
  const done = (request: AbortController) => {
    if (owner.current === request) {
      owner.current = null;
      setBusy(false);
    }
  };

  const refresh = useCallback(async () => {
    const request = begin();
    const timer = window.setTimeout(() => request.abort(), 12000);
    try {
      const result = await api<List<T>>(readURL, undefined, 'GET', {signal: request.signal});
      if (owner.current === request) setData(result);
    } catch (e) {
      if (owner.current === request) setError(request.signal.aborted
        ? t('errors:LOCAL_SERVICE_UNAVAILABLE') : (e as Error).message);
    } finally {
      window.clearTimeout(timer);
      done(request);
    }
  }, [readURL]);

  useEffect(() => {
    setData(undefined);
    setBusy(false);
    setError('');
    if (!enabled) return;
    const changed = (event: Event) => {
      // List views share invalidation only. Do not put private excerpts in events.
      if ((event as CustomEvent).detail === url && !owner.current) void refresh();
    };
    window.addEventListener(SHELF_CHANGED, changed);
    void refresh();
    return () => {
      window.removeEventListener(SHELF_CHANGED, changed);
      owner.current?.abort();
      owner.current = null;
    };
  }, [url, refresh, enabled]);

  async function change(body: Record<string, unknown>, existing?: T) {
    if (owner.current || !data) return false;
    const request = begin();
    try {
      const result = existing
        ? await api<{item: T}>(url + '/' + encodeURIComponent(existing.id), {...body, stamp: existing.stamp}, 'PATCH')
        : await api<{item: T}>(url, body, 'POST');
      window.dispatchEvent(new CustomEvent(SHELF_CHANGED, {detail: url}));
      if (owner.current !== request) return false;
      const items = existing
        ? data.items.map(v => v.id === existing.id ? result.item : v)
        : [...data.items, result.item];
      setData({...data, items});
      return true;
    } catch (e) {
      if (owner.current === request) {
        if (kind === 'notes' && body.action === 'edit' && (e as {code?: string}).code === 'READING_CONFLICT') {
          // Fetch the competing revision. The editor keeps its original stamp and local text.
          await refresh();
        } else {
          setError((e as Error).message);
        }
      }
      return false;
    } finally {
      done(request);
    }
  }

  return {data, busy, error, refresh, change};
}
