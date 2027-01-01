import {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RefreshCw, Search} from 'lucide-react';
import {t, useUiTranslation} from './i18n';
import {MANUSCRIPT_READ_MS, readManuscript} from './manuscript-io';
import type {Content} from './api';
import {resolveBookmark, type Bookmark} from './bookmarks';
import type {RevisionLocate} from './writing-editor';
import './pinned-manuscript.css';

const WritingEditor = lazy(() => import('./writing-editor'));
const ignore = () => {};

type Props = {
  project: string;
  path: string;
  liveText?: string;
  liveRevision?: string;
  bookmark?: Bookmark;
  theme: 'light' | 'dark';
  onOpen: () => void;
};
type DiskState = {file?: Content; error?: string};

export function PinnedManuscript(props: Props) {
  // A live mirror never races an older read. When the writer leaves this
  // document, start a fresh disk view, even if the pinned tab hasn't changed.
  const {project, path, liveText} = props;
  return <ManuscriptPane key={JSON.stringify([project, path, liveText !== undefined])} {...props}/>;
}

function ManuscriptPane({project, path, theme, liveText, liveRevision, bookmark, onOpen}: Props) {
  useUiTranslation(['editor','navigation','common','interaction','dashboard']);
  const mirror = liveText !== undefined;
  const [disk, setDisk] = useState<DiskState>({});
  const [request, setRequest] = useState(0);
  const search = useRef(ignore);
  const [locator, setLocator] = useState<RevisionLocate>();
  const [missing, setMissing] = useState(false);
  const attach = useCallback((locate: RevisionLocate) => setLocator(() => locate), []);
  const shown = useRef<{bookmark: Bookmark; locator: RevisionLocate} | null>(null);
  const ready = useCallback((open: () => void) => { search.current = open; }, []);
  const content = liveText ?? disk.file?.content;
  const text = useMemo(() => content?.replace(/\r\n/g, '\n'), [content]);

  useEffect(() => {
    if (mirror) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), MANUSCRIPT_READ_MS);
    let active = true;
    void readManuscript(project, path, controller.signal).then(file => {
      if (active) setDisk({file});
    }).catch(error => {
      if (!active) return;
      const message = controller.signal.aborted ?
        t('navigation:diskPreviewTimedOut', {seconds: MANUSCRIPT_READ_MS / 1000}) :
        String(error).replace(/^Error: /, '');
      setDisk({error: message});
    }).finally(() => window.clearTimeout(timer));
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [project, path, mirror, request]);

  // Compare once per request. Live draft updates should neither scroll the
  // reference back to the bookmark nor move focus out of the main editor.
  useEffect(() => {
    if (!bookmark || bookmark.path !== path || !locator || text === undefined) {
      setMissing(false);
      return;
    }
    if (shown.current?.bookmark === bookmark && shown.current.locator === locator) return;
    const location = resolveBookmark(text, liveRevision ?? disk.file?.etag ?? '', bookmark);
    shown.current = {bookmark, locator};
    setMissing(!location || !locator(location.from, location.to, text, 'preview'));
  }, [path, bookmark, text, liveRevision, disk.file, locator]);

  function reload() {
    setLocator(undefined);
    setDisk({});
    setRequest(n => n + 1);
  }
  const loading = <p role="status">{t('editor:openingReferenceManuscript')}</p>;
  if (disk.error) return <div className="pinned-read-error">
    <p role="alert">{disk.error}</p>
    <button type="button" onClick={reload}>{t('common:retry')}</button>
  </div>;
  if (text === undefined) return loading;
  return <Suspense fallback={loading}>
    {missing && <p role="status" className="reference-mirror-note">{t(bookmark?.fromNote ? 'dashboard:passageMissing' : 'navigation:bookmarkMoved')}</p>}
    {mirror && <p className="reference-mirror-note">{t('interaction:mirrorNote')}</p>}
    <div className="pinned-manuscript-actions">
      <button type="button" onClick={() => search.current()}><Search size={14} aria-hidden="true"/>{t('common:search')}</button>
      {!mirror && <button type="button" onClick={reload}>
        <RefreshCw size={14} aria-hidden="true"/>{t('common:refresh')}
      </button>}
      {!mirror && <button type="button" onClick={onOpen}>{t('editor:editDocumentInMainPane')}</button>}
    </div>
    <div className="split-document">
      <WritingEditor value={text} editable={false} theme={theme} onReady={ready} onLocate={attach}
        onChange={ignore} onSave={ignore} onSelection={ignore} onComposition={ignore}/>
    </div>
  </Suspense>;
}
