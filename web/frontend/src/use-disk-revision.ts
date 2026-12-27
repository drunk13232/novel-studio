import {useEffect} from 'react';
import {api, type Content} from './api';

const POLL_MS = 15_000;
const READ_MS = 10_000;

/** Bind the read to one opening AND one saved revision. Saving or reopening the
 *  same path invalidates outstanding reads just as switching chapters does. */
export function useDiskRevision(project: string | null, file: Content | null, onConflict: (changed: true) => void) {
  useEffect(() => {
    if (!project || !file) return;
    const url = '/api/projects/' + project + '/files/revision?path=' + encodeURIComponent(file.path);
    let active: AbortController | undefined;
    const check = async () => {
      if (document.hidden || active) return;
      const request = active = new AbortController();
      const timer = window.setTimeout(() => request.abort(), READ_MS);
      try {
        const next = await api<Pick<Content,'path'|'etag'>>(url, undefined, 'GET', {signal:request.signal});
        if (!request.signal.aborted && next?.path === file.path && /^[0-9a-f]{64}$/.test(next.etag) && next.etag !== file.etag) {
          onConflict(true);
        }
      } catch {
        // Advisory only. The save endpoint still requires the original etag.
      } finally {
        window.clearTimeout(timer);
        active = undefined;
      }
    };
    const interval = window.setInterval(check, POLL_MS);
    window.addEventListener('focus', check);
    return () => {
      active?.abort();
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
    };
  }, [project, file, onConflict]);
}
