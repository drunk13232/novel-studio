import {lazy, Suspense, useEffect, useMemo, useRef, useState} from 'react';
import type {editor} from 'monaco-editor';
import type {VersionDetail} from './chapter-versions';
import {api} from './api';
import {t, useUiTranslation} from './i18n';

const DiffEditor = lazy(() => import('./selection-diff-editor'));
type Change = editor.ILineChange;
type Document = {name: string; content: string};
type ComparisonProps = {
  detail: VersionDetail;
  endpoint: string;
  path: string;
  theme: string;
  draft?: Document;
  leave: () => void;
};

const working = '@working';
const countLines = (first: number, last: number) => last ? last - first + 1 : 0;
function summarize(changes: Change[]) {
  let removed = 0, added = 0;
  for (const row of changes) {
    removed += countLines(row.originalStartLineNumber, row.originalEndLineNumber);
    added += countLines(row.modifiedStartLineNumber, row.modifiedEndLineNumber);
  }
  return {added, removed};
}

type ViewerProps = {original: string; modified: string; theme: string};
function ChangeViewer({original, modified, theme}: ViewerProps) {
  const editorRef = useRef<editor.IStandaloneDiffEditor | null>(null);
  const area = useRef<HTMLElement>(null);
  const [fold, setFold] = useState(false);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [index, setIndex] = useState(-1);
  const [slow, setSlow] = useState(false);
  const total = changes?.length ?? 0;
  const summary = useMemo(() => changes?.length ? summarize(changes) : null, [changes]);
  const equal = original === modified;
  const options = useMemo<editor.IStandaloneDiffEditorConstructionOptions>(() => ({
    readOnly: true, originalEditable: false, domReadOnly: true, automaticLayout: true,
    wordWrap: 'on', diffWordWrap: 'on', minimap: {enabled: false},
    renderSideBySide: true, renderSideBySideInlineBreakpoint: 630,
    ignoreTrimWhitespace: false, scrollBeyondLastLine: false, lineNumbersMinChars: 3,
    glyphMargin: false, renderIndicators: true, renderMarginRevertIcon: false,
    hideUnchangedRegions: {enabled: fold, minimumLineCount: 6, contextLineCount: 2, revealLineCount: 10},
    fontSize: 15, lineHeight: 26, padding: {top: 8, bottom: 6},
  }), [fold]);

  useEffect(() => {
    if (equal || changes !== null) return;
    const id = window.setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(id);
  }, [equal, changes]);

  function mount(instance: editor.IStandaloneDiffEditor) {
    editorRef.current = instance;
    const update = () => {
      if (editorRef.current !== instance) return;
      const rows = instance.getLineChanges();
      if (!rows) return;
      setChanges(rows);
      setIndex(current => current >= rows.length ? -1 : current);
    };
    const subscription = instance.onDidUpdateDiff(update);
    instance.onDidDispose(() => {
      subscription.dispose();
      if (editorRef.current === instance) editorRef.current = null;
    });
    update();
  }

  // A zero end denotes an empty side of an insertion/deletion. Line zero is
  // a possible anchor in the diff API, never a valid editor cursor position.
  function jump(delta: number) {
    const diff = editorRef.current;
    if (!diff || !changes || !total) return;
    const next = index === -1 ? (delta > 0 ? 0 : total - 1) : (index + delta + total) % total;
    const row = changes[next];
    const target = row.modifiedEndLineNumber ? diff.getModifiedEditor() : diff.getOriginalEditor();
    const line = row.modifiedEndLineNumber ? row.modifiedStartLineNumber : row.originalStartLineNumber;
    // The editor lives in a second scroll area. On a small screen the diff
    // can otherwise jump to a line that is still below the page's fold.
    area.current?.scrollIntoView({block:'nearest'});
    target.setPosition({lineNumber: line, column: 1});
    target.revealLineInCenter(line);
    setIndex(next);
  }

  if (equal) return <p className="version-equal" role="status">{t('versions:identicalText')}</p>;
  const range = index < 0 ? undefined : changes?.[index];
  return <section ref={area} className="version-change-view" aria-label={t('versions:changeArea')}
    onKeyDownCapture={event => {
      if (!total || event.key !== 'F7' || event.altKey || event.ctrlKey || event.metaKey
        || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      jump(event.shiftKey ? -1 : 1);
    }}>
    <div className="version-change-tools">
      <p role="status" aria-live="polite">
        {summary ? <>
          <span>{t('versions:changeCount', {total, ...summary})}</span>
          {range && <bdi className="version-index">
            {t('versions:changeAt', {
              current: index + 1, total,
              from: range.originalEndLineNumber ? range.originalStartLineNumber : '–',
              to: range.modifiedEndLineNumber ? range.modifiedStartLineNumber : '–',
            })}
          </bdi>}
        </> : t(changes || slow ? 'versions:inspectManually' : 'versions:checkingLines')}
      </p>
      <button type="button" disabled={!total} className="version-prev" aria-keyshortcuts="Shift+F7"
        title={t('versions:previousDifference')+' · Shift+F7'} onClick={() => jump(-1)}>{t('versions:previousDifference')}</button>
      <button type="button" disabled={!total} className="version-next" aria-keyshortcuts="F7"
        title={t('versions:nextDifference')+' · F7'} onClick={() => jump(1)}>{t('versions:nextDifference')}</button>
      <label><input type="checkbox" className="version-fold" checked={fold} disabled={!total}
        onChange={e => setFold(e.target.checked)}/>{t('versions:foldEqual')}</label>
    </div>
    <Suspense fallback={<p>{t('versions:loadingDiff')}</p>}>
      <div className="version-editor">
        <DiffEditor original={original} modified={modified} theme={theme === 'dark' ? 'vs-dark' : 'light'}
          options={options} height="100%" language="plaintext" onMount={mount}/>
      </div>
    </Suspense>
  </section>;
}

type Loaded = {key: string; texts?: Map<string, string>; error?: 'mismatch' | 'failed'};

// Keep the editorial form mounted in the parent. Its dirty value and request
// identity must never depend on which side is chosen in this read-only view.
export function VersionComparison({detail, endpoint, path, theme, draft, leave}: ComparisonProps) {
  useUiTranslation(['versions']);
  const {state, version, main_content} = detail;
  const {versions, canonical_id: main} = state;
  const alternative = versions.find(v => !v.canonical && !v.archived);
  const [pair, setPair] = useState<[string, string]>(() => [
    main, draft ? working : version.canonical ? alternative?.id || main : version.id,
  ]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded>();
  const [left, right] = pair;
  const available = useMemo(() => {
    const items = new Map([[main, main_content], [version.id, version.content]]);
    if (draft) items.set(working, draft.content);
    return items;
  }, [main, version, main_content, draft?.content]);
  const need = [...new Set(pair.filter(id => !available.has(id)))].sort();
  const request = JSON.stringify(need);
  const key = JSON.stringify([endpoint, path, state.state_etag, state.main_etag, request, attempt]);

  useEffect(() => {
    const ids = JSON.parse(request) as string[];
    if (!ids.length) return;
    const controller = new AbortController();
    async function load() {
      try {
        const entries = await Promise.all(ids.map(async id => {
          const value = await api<VersionDetail>(endpoint+'/detail/'+encodeURIComponent(id)+'?path='+encodeURIComponent(path),
            undefined, 'GET', {signal:controller.signal});
          const snapshot = value.state;
          const expected = state.versions.find(row => row.id === id);
          if (!expected || !snapshot || snapshot.project_id !== state.project_id || snapshot.chapter_id !== state.chapter_id
            || snapshot.main_path !== state.main_path || snapshot.requested_path !== state.requested_path
            || snapshot.state_etag !== state.state_etag || snapshot.main_etag !== state.main_etag
            || snapshot.canonical_id !== state.canonical_id || value.version?.id !== id
            || value.version.etag !== expected.etag || value.main_content !== main_content
            || typeof value.version.content !== 'string') return null;
          return [id, value.version.content] as const;
        }));
        if (controller.signal.aborted) return;
        const valid = entries.filter(entry => entry !== null);
        if (valid.length !== ids.length) setLoaded({key, error:'mismatch'});
        else setLoaded({key, texts:new Map(valid)});
      } catch {
        if (!controller.signal.aborted) setLoaded({key, error:'failed'});
      }
    }
    void load();
    return () => controller.abort();
  }, [key, request, path, state, main_content, endpoint]);

  const result = loaded?.key === key ? loaded : null;
  const text = (id: string) => available.get(id) ?? result?.texts?.get(id);
  const original = text(left), modified = text(right);
  const options = versions.map((row, index) => {
    const name = row.name || t(row.canonical ? 'versions:main' : 'versions:unnamed');
    const label = row.canonical ? t('versions:mainTag') : row.archived ? t('versions:archivedTag') : '';
    return <option key={row.id} value={row.id}>{[String(index + 1), name, label].filter(Boolean).join(' · ')}</option>;
  });
  function side(rightSide: boolean) {
    const id = rightSide ? right : left;
    return <label>
      {t(rightSide ? 'versions:compareRight' : 'versions:compareLeft')}
      <select value={id} className={rightSide ? 'version-right' : 'version-left'}
        onChange={event => setPair(rightSide ? [left, event.target.value] : [event.target.value, right])}>
        {draft && <option value={working}>{t('versions:workingCopy', {name:draft.name.trim() || t('versions:unnamed')})}</option>}
        {options}
      </select>
    </label>;
  }

  return <section className="chapter-versions-diff version-comparison">
    <div className="version-pair">
      {side(false)}
      <button type="button" disabled={left === right} className="version-swap"
        onClick={() => setPair([right, left])}>{t('versions:swap')}</button>
      {side(true)}
    </div>
    <div className="version-return">
      <span>{t(draft ? 'versions:unsavedPairHelp' : 'versions:pairHelp')}</span>
      <button type="button" onClick={leave}>{t('versions:edit')}</button>
    </div>
    {result?.error ? <div role="alert" className="version-compare-error">
      {t(result.error === 'mismatch' ? 'versions:pairChanged' : 'versions:pairError')}
      <button type="button" onClick={() => setAttempt(value => value + 1)}>{t('versions:tryAgain')}</button>
    </div> : original === undefined || modified === undefined
      ? <p role="status">{t('versions:loadingDiff')}</p>
      : <ChangeViewer key={JSON.stringify(pair)} original={original} modified={modified} theme={theme}/>}
  </section>;
}
