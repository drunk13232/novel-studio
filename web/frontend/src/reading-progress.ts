import {useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {toast} from 'sonner';
import {api, type Content} from './api';
import {shelfURL, type Bookmark, type BookmarkDestination, type ReaderHandle, type ReadingPosition} from './bookmarks';
import {t} from './i18n';
import {captureReading, restoreReadingOffset, revealReading, scrollRatio, visibleReadingOffset} from './reader-anchor';

type Progress = {entry: ReadingPosition | null; stamp: string};
export type ReaderBindings = {
  project: string;
  chapterId?: string;
  file: Content;
  reader: RefObject<ReaderHandle | null>;
  pending: RefObject<BookmarkDestination | null>;
};

// A remounted reader must see the final write of its predecessor, even if the
// user leaves before the initial GET finishes. Different chapters do not wait.
const jobs = new Map<string, Promise<void>>();
let latestVisit = 0;

function enqueue(key: string, action: () => Promise<void>) {
  const job = (jobs.get(key) ?? Promise.resolve()).then(action);
  jobs.set(key, job);
  const release = () => { if (jobs.get(key) === job) jobs.delete(key); };
  void job.then(release, release);
}

export function useReadingProgress(
  {project, chapterId, file, reader, pending}: ReaderBindings,
  scroll: RefObject<HTMLDivElement | null>, prose: RefObject<HTMLElement | null>, text: string,
) {
  const [hint, setHint] = useState('');
  const [retry, setRetry] = useState(false);
  const refresh = useRef<() => void>(() => {});
  const initial = useRef<Bookmark | null>(null);
  const flush = useRef<() => void>(() => {});
  const path = file.path, revision = file.etag;

  useLayoutEffect(() => {
    const area = scroll.current, article = prose.current;
    if (!area || !article) return;
    const visit = ++latestVisit;
    const url = shelfURL(project) + '/progress';
    const key = url + '?path=' + encodeURIComponent(path);
    let active = true, moved = false, loading = false, blocked = false;
    let stamp: string | undefined, lastSaved: number | undefined;
    let ratio = scrollRatio(area), timer: number | undefined;
    let anchor: number | undefined;
    let clearMark: (() => void) | undefined;
    let controller: AbortController | undefined;
    const message = (value: string, canRetry = false) => {
      if (!active) return;
      setHint(value);
      setRetry(canRetry);
    };

    const locate = () => {
      // Binary-search the visible line only at a checkpoint. Scrolling itself
      // measures just the scroll ratio, even for a very long chapter.
      if (active && area.isConnected && area.clientHeight && scrollRatio(area) === ratio) {
        anchor = ratio > 0 && ratio < 1 ? visibleReadingOffset(area, article, text) : undefined;
      }
    };
    const write = async () => {
      if (blocked || !stamp || ratio === lastSaved) return;
      const position = ratio;
      try {
        const saved = await api<Progress>(url, {
          path, chapter_id: chapterId, revision, ratio: position, stamp, anchor,
          background: visit === latestVisit ? undefined : true,
        }, 'PUT');
        if (!saved.stamp || saved.entry?.path !== path || saved.entry.revision !== revision
          || saved.entry.ratio !== position) throw new Error(t('errors:LOCAL_RESPONSE_INVALID'));
        stamp = saved.stamp;
        lastSaved = position;
        message('');
      } catch (error) {
        const conflict = (error as {httpStatus?: number}).httpStatus === 409;
        blocked = conflict;
        message(conflict ? (error as Error).message : t('navigation:readingWriteFailed'), true);
      }
    };
    const save = () => {
      window.clearTimeout(timer);
      if (active && ratio !== lastSaved) locate();
      if (!loading && !blocked && stamp) enqueue(key, write);
    };
    const record = () => {
      const position = scrollRatio(area);
      if (position === ratio) return;
      moved = true;
      ratio = position;
      anchor = undefined;
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 650);
    };
    const jump = (item: Bookmark) => {
      if (item.path !== path || (item.chapter_id && item.chapter_id !== chapterId)) return false;
      clearMark?.();
      clearMark = revealReading(area, article, text, revision, item);
      if (!clearMark) return false;
      moved = true;
      ratio = scrollRatio(area);
      save();
      return true;
    };
    const load = () => {
      if (loading) return;
      loading = true;
      message('');
      enqueue(key, async () => {
        if (!active && !moved) return;
        controller = new AbortController();
        const timeout = window.setTimeout(() => controller?.abort(), 10000);
        try {
          const state = await api<Progress>(key, undefined, 'GET', {signal: controller.signal});
          if (!active && !moved) return;
          const prior = state.entry;
          if (!state.stamp || (prior && (prior.path !== path || !Number.isFinite(prior.ratio)
            || prior.ratio < 0 || prior.ratio > 1))) throw new Error(t('errors:READING_INVALID'));
          stamp = state.stamp;
          blocked = false;
          // Never restore percentages from an older version, or let a slow
          // response overrule a manual scroll or an explicit bookmark jump.
          if (!moved && prior) {
            if (prior.revision !== revision || prior.chapter_id && prior.chapter_id !== chapterId) {
              message(t('errors:READING_REVISION'));
              return;
            }
            // Restore by text position across changes of width, zoom or font.
            // Ratios are retained for older readers and exact chapter endpoints.
            if (prior.ratio === 0 || prior.ratio === 1 || !restoreReadingOffset(area, article, text, prior.anchor)) {
              area.scrollTop = prior.ratio * Math.max(0, area.scrollHeight - area.clientHeight);
            }
            ratio = scrollRatio(area);
          }
          loading = false;
          locate();
          await write();
        } catch (error) {
          blocked = true;
          message((error as {code?: string}).code === 'READING_INVALID'
            ? t('errors:READING_INVALID') : t('navigation:readingLoadFailed'), true);
        } finally {
          loading = false;
          window.clearTimeout(timeout);
        }
      });
    };

    refresh.current = () => {
      if (!blocked) {save();return;}
      // Refresh a conflict from the latest stored position. Do not blindly
      // repeat the failed PUT with the other window's stamp.
      if (stamp) moved = false;
      load();
    };
    flush.current = () => {record(); if (moved) save();};
    reader.current = {capture: () => captureReading(area, article, text), jump};
    if (pending.current?.project === project && pending.current.item.path === path) {
      initial.current = pending.current.item;
      pending.current = null;
    }
    area.addEventListener('scroll', record, {passive: true});
    window.addEventListener('pagehide', save);
    const frame = requestAnimationFrame(() => {
      const mark = initial.current;
      initial.current = null;
      if (mark && !moved && !jump(mark)) toast.warning(t('navigation:bookmarkMoved'), {id: 'bookmark-location'});
      load();
    });
    return () => {
      if (moved) locate();
      active = false;
      reader.current = null;
      if (!moved) controller?.abort();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      area.removeEventListener('scroll', record);
      window.removeEventListener('pagehide', save);
      clearMark?.();
      // Never measure the scroll position after hiding or detaching the DOM.
      if (moved) save();
    };
  }, [project, path, revision, chapterId, text, pending, reader, scroll, prose]);

  return {hint, flush: () => flush.current(), retry: retry ? () => refresh.current() : undefined};
}
