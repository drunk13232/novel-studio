import {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {RefreshCw, Search} from 'lucide-react';
import {t, useUiTranslation} from './i18n';
import {MANUSCRIPT_READ_MS, readManuscript} from './manuscript-io';
import type {Content} from './api';
import './pinned-manuscript.css';

const WritingEditor = lazy(() => import('./writing-editor'));
const ignore = () => {};

type Props = {
  project: string;
  path: string;
  liveText?: string;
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

function ManuscriptPane({project, path, theme, liveText, onOpen}: Props) {
  useUiTranslation(['editor','navigation','common','interaction']);
  const mirror = liveText !== undefined;
  const [disk, setDisk] = useState<DiskState>({});
  const [request, setRequest] = useState(0);
  const search = useRef(ignore);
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

  function reload() {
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
    {mirror && <p className="reference-mirror-note">{t('interaction:mirrorNote')}</p>}
    <div className="pinned-manuscript-actions">
      <button type="button" onClick={() => search.current()}><Search size={14} aria-hidden="true"/>{t('common:search')}</button>
      {!mirror && <button type="button" onClick={reload}>
        <RefreshCw size={14} aria-hidden="true"/>{t('common:refresh')}
      </button>}
      {!mirror && <button type="button" onClick={onOpen}>{t('editor:editDocumentInMainPane')}</button>}
    </div>
    <div className="split-document">
      <WritingEditor value={text} editable={false} theme={theme} onReady={ready}
        onChange={ignore} onSave={ignore} onSelection={ignore} onComposition={ignore}/>
    </div>
  </Suspense>;
}
