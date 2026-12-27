import {lazy, Suspense, useMemo, useRef, useState} from 'react';
import type {editor} from 'monaco-editor';
import {ArrowDown, ArrowUp, Copy} from 'lucide-react';
import type {Content} from './api';
import {formatDate, formatNumber, t} from './i18n';
import {countText} from './manuscript-text';
import type {ReviewProps} from './recovery-notice';
import type {DiskPreview} from './use-disk-review';
import {ChangeDecisions} from './change-decisions';
import {reviewChanges, type ReviewPlan} from './revision-hunks';
import type {RecoveryCopy} from './recovery-copies';
import {StudioDialog} from './studio-dialog';
import './version-review.css';

const DiffEditor = lazy(() => import('./selection-diff-editor'));
type Theme = 'light' | 'dark';
type Snapshot = {name:string; text:string};
type Resolve = (plan: ReviewPlan) => void;
export type ManualReview = {kind:'recovery'} | {kind:'merge'; previousFile:Content; previousText:string; result:string};

function sourceName(copy: RecoveryCopy) {
  switch (copy.source) {
    case 'device': return t('navigation:deviceDraft');
    case 'workspace': return t('navigation:workspaceDraft');
    case 'both': return t('navigation:matchingDrafts');
  }
}

const diffOptions: editor.IDiffEditorConstructionOptions = {
  readOnly:true, originalEditable:false, automaticLayout:true, renderSideBySide:true,
  renderSideBySideInlineBreakpoint:720, useInlineViewWhenSpaceIsLimited:true,
  ignoreTrimWhitespace:false, wordWrap:'on', diffWordWrap:'on', minimap:{enabled:false},
  fontSize:15, lineHeight:26, lineNumbersMinChars:3, scrollBeyondLastLine:false,
  padding:{top:14,bottom:22}, fontFamily:'"Microsoft YaHei UI", "Segoe UI", sans-serif',
  renderOverviewRuler:false, glyphMargin:false, stickyScroll:{enabled:false},
  renderMarginRevertIcon:false, renderGutterMenu:false, contextmenu:false,
};

function Changes({from, to, theme, onResolve}: {from:Snapshot; to:Snapshot; theme:Theme; onResolve?:Resolve}) {
  const view = useRef<editor.IStandaloneDiffEditor | null>(null);
  const [changes, setChanges] = useState<number | null>(null);
  const [plan, setPlan] = useState<ReviewPlan|null>(null);
  const identical = from.text.replace(/\r\n/g,'\n') === to.text.replace(/\r\n/g,'\n');
  if (identical) return <p className="review-empty" role="status">{t('navigation:matchingText')}</p>;
  return <div className="review-changes">
    <div className="review-diff-heading">
      <span className="review-base">− {from.name}</span>
      <span className="review-result">+ {to.name}</span>
      <span role="status">{changes === null ? t('common:loading') : changes === 0
        ? t('navigation:reviewUseText') : t('navigation:changeGroups',{total:formatNumber(changes)})}</span>
      {onResolve && plan && <button type="button" className="primary review-resolve" onClick={() => onResolve(plan)}>
        {t('navigation:resolveChanges')}
      </button>}
      <button type="button" aria-label={t('navigation:previousChange')} title={t('navigation:previousChange')}
        disabled={!changes} onClick={() => view.current?.goToDiff('previous')}><ArrowUp size={15}/></button>
      <button type="button" className="review-next" aria-label={t('navigation:nextChange')} title={t('navigation:nextChange')}
        disabled={!changes} onClick={() => view.current?.goToDiff('next')}><ArrowDown size={15}/></button>
    </div>
    <div className="review-monaco">
      <Suspense fallback={<p role="status">{t('common:loading')}</p>}>
        <DiffEditor original={from.text} modified={to.text} theme={theme==='dark'?'vs-dark':'light'}
          language="plaintext" height="100%" options={diffOptions}
          onMount={instance => {
            view.current = instance;
            let revealed = false;
            const update = () => {
              const lines = instance.getLineChanges();
              if (!lines) return;
              setChanges(lines.length);
              if (onResolve) setPlan(reviewChanges(from.text,to.text,lines));
              if (!revealed && lines.length) {
                revealed = true;
                instance.revealLineInCenter(Math.max(1, lines[0].modifiedStartLineNumber));
              }
            };
            const listener = instance.onDidUpdateDiff(update);
            instance.onDidDispose(() => {listener.dispose(); view.current = null;});
            update();
          }}/>
      </Suspense>
    </div>
  </div>;
}

/** Full text stays available even if the optional diff cannot render a large file. */
function SnapshotView({current, base, other, theme, disk=false, onResolve, compare=false}: {
  current:Snapshot; base:Snapshot; other?:Snapshot; theme:Theme; disk?:boolean; onResolve?:Resolve; compare?:boolean;
}) {
  const [view, setView] = useState<'full'|'disk'|'other'>(compare?'disk':'full');
  const [result, setResult] = useState('');
  const characters = useMemo(() => countText(current.text).characters, [current.text]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(current.text);
      setResult(t('navigation:versionTextCopied'));
    } catch {
      setView('full');
      setResult(t('navigation:selectTextToCopy'));
    }
  };
  return <>
    <div className="review-controls">
      <button type="button" data-view="full" aria-pressed={view==='full'} onClick={() => setView('full')}>{t('navigation:versionFullText')}</button>
      <button type="button" data-view="disk" aria-pressed={view==='disk'} onClick={() => setView('disk')}>
        {t(disk ? 'navigation:compareEditorText' : 'navigation:compareOpenedText')}
      </button>
      {other && <button type="button" data-view="other" aria-pressed={view==='other'} onClick={() => setView('other')}>{t('navigation:compareDrafts')}</button>}
      <span className="review-size" role="status">{result || t('navigation:versionCharacters',{total:formatNumber(characters)})}</span>
      <button type="button" className="review-copy" disabled={!current.text} onClick={copy}>
        <Copy size={14} aria-hidden="true"/>{t('navigation:copyThisVersion')}
      </button>
    </div>
    <div className="review-body">
      {view==='full'
        ? current.text
          ? <pre className={disk ? 'version-preview' : 'recovery-text'} aria-label={current.name} tabIndex={0} dir="auto">{current.text}</pre>
          : <p className="review-empty" role="status">{t(disk ? 'navigation:diskPreviewEmpty' : 'navigation:draftEmpty')}</p>
        : <Changes key={view} from={view==='other' && other ? other : base} to={current} theme={theme} onResolve={onResolve}/>}
    </div>
  </>;
}

export function RecoveryDialog({review, disk, theme, busy, canRestore, onChoose, onClose}: ReviewProps & {
  disk:string; theme:Theme; canRestore:boolean; onClose:()=>void;
}) {
  const [index, setIndex] = useState(0);
  const [confirm, setConfirm] = useState<'choose'|'discard'|null>(null);
  const active = review.copies[index], other = review.copies[1-index];
  return <StudioDialog className="version-review" title={t('navigation:previewRecovery')} onClose={onClose}>
    <div className="review-sources">
      {review.copies.map((copy, i) => <button className="review-source" type="button" key={copy.source}
        aria-pressed={i===index} disabled={busy} onClick={() => {setIndex(i); setConfirm(null);}}>
        <strong>{sourceName(copy)}</strong>
        <span>{copy.savedAt ? formatDate(copy.savedAt,{dateStyle:'medium',timeStyle:'medium'}) : t('navigation:unknownDraftTime')}</span>
      </button>)}
    </div>
    <SnapshotView key={active.source} theme={theme} base={{name:t('navigation:openedText'),text:disk}}
      current={{name:sourceName(active),text:active.content}}
      other={other ? {name:sourceName(other),text:other.content} : undefined}/>
    {confirm && other && <p className="review-warning" role="alert">{confirm==='discard'
      ? t('navigation:discardDraftsWarning')
      : t('navigation:useDraftWarning',{selected:sourceName(active),other:sourceName(other)})}</p>}
    <div className="dialog-actions review-actions">
      {busy ? <span role="status">{t('navigation:checkingRecovery')}</span> : confirm ? <>
        <button className="review-cancel" type="button" onClick={() => setConfirm(null)}>{t('common:cancel')}</button>
        <button className="review-confirm" type="button" onClick={() => onChoose(confirm==='choose'?active:null)}>
          {confirm==='choose' ? t('navigation:confirmDraft',{selected:sourceName(active)}) : t('navigation:discardDrafts')}
        </button>
      </> : <>
        <button type="button" className="primary review-choose" disabled={!canRestore}
          onClick={() => other ? setConfirm('choose') : onChoose(active)}>{t(other?'navigation:chooseThisDraft':'navigation:restoreToEditor')}</button>
        {other && <button type="button" className="review-discard" onClick={() => setConfirm('discard')}>{t('navigation:keepDiskVersion')}</button>}
      </>}
      <button type="button" onClick={onClose}>{t('common:close')}</button>
    </div>
  </StudioDialog>;
}

export function DiskDialog({preview, theme, onClose, onRetry, onApply}: {
  preview:DiskPreview; theme:Theme; onClose:()=>void; onRetry:()=>void;
  onApply?:(text:string)=>Promise<void>;
}) {
  const [plan,setPlan] = useState<ReviewPlan|null>(null);
  const [compare,setCompare] = useState(false);
  const retry = () => {setPlan(null);setCompare(false);onRetry();};
  return <StudioDialog className={'version-review disk-review ' + preview.status}
    title={t(plan ? 'navigation:resolveChanges' : 'navigation:latestDiskVersionReadOnly')} onClose={onClose}>
    <strong className="review-title">{preview.title}</strong>
    {preview.status==='loading' ? <p role="status">{t('navigation:readingDiskVersion')}</p> :
      preview.status==='failed' || !preview.document ? <>
        <p role="alert">{preview.error}</p>
        <button type="button" onClick={retry}>{t('common:retry')}</button>
      </> : plan && onApply ? <ChangeDecisions plan={plan} onApply={onApply} onRetry={retry}
        onBack={() => {setPlan(null);setCompare(true);}}/> : <>
        <SnapshotView disk theme={theme} compare={compare} base={{name:t('navigation:editorVersion'), text:preview.editorText}}
          onResolve={onApply ? setPlan : undefined} current={{name:t('navigation:diskVersionName'),text:preview.document.content}}/>
        <div className="review-actions dialog-actions">
          <span>{t(onApply ? 'navigation:reviewChoicesHint' : 'navigation:diskVersionMergeHint')}</span>
          <button type="button" onClick={onClose}>{t('common:close')}</button>
        </div>
      </>}
  </StudioDialog>;
}
