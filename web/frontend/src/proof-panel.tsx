import {useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {ChevronLeft, ChevronRight, X} from 'lucide-react';
import {formatNumber, t, useUiTranslation} from './i18n';
import {StudioDialog} from './studio-dialog';
import {categories, perCategory, proofExcerpt, proofread, type Category, type Finding, type Findings, type Spot} from './proofread';
import './proof-panel.css';

type Props = {
  body: string;
  request: number;
  onLocate: (from: number, to: number, snapshot: string) => boolean;
  onClose: () => void;
};

const labels: Record<Category, string> = {
  pair: 'editor:proofPair', punctuation: 'editor:proofPunctuation',
  spacing: 'editor:proofSpacing', duplicate: 'editor:proofDuplicate',
};
type Filter = 'all' | Category;
const pageSize = 8;
const paragraph = (number: number) => t('navigation:paragraphNumber',{number:formatNumber(number)});
const token = (item: Finding) => item.kind + '/' + item.from;

function Preview({body, item}: {body: string; item: Finding}) {
  const {before, hit, after} = proofExcerpt(body, item);
  return <bdi className="proof-quote">{before}<mark dir={item.kind === 'pair' ? 'ltr' : undefined}>{hit}</mark>{after}</bdi>;
}

// All findings belong to one exact buffer. Editing invalidates navigation,
// including any delayed focus callback. No manuscript or preference is written.
export function ProofPanel({body, request, onLocate, onClose}: Props) {
  const {i18n} = useUiTranslation(['editor','common','navigation']);
  const rtl = i18n.dir() === 'rtl';
  const [snapshot, setSnapshot] = useState(() => ({text:body}));
  const [outcome, setOutcome] = useState<Findings>();
  const [failed, setFailed] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [dialog, setDialog] = useState(true);
  const [kind, setKind] = useState<Filter>('all');
  const [active, setActive] = useState(0);
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const frame = useRef(0);
  const jumping = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const invalid = body !== snapshot.text || blocked;
  const pending = !outcome && !failed;
  const visible = useMemo(() => (outcome?.items || []).filter(row => !skipped.has(token(row))), [outcome, skipped]);
  const items = kind === 'all' ? visible : visible.filter(row => row.kind === kind);
  const index = Math.min(active, Math.max(0, items.length-1));
  const current = items[index];
  const start = Math.floor(index/pageSize)*pageSize;
  const limited = outcome && categories.some(name => outcome.counts[name] > perCategory);
  const incomplete = !!(limited || outcome?.pairsIncomplete);
  const Previous = rtl ? ChevronRight : ChevronLeft;
  const Next = rtl ? ChevronLeft : ChevronRight;

  useEffect(() => {
    let live = true;
    let worker: Worker | undefined;
    let fallback = 0;
    const stop = () => {worker?.terminate();worker = undefined;};
    const fail = () => {if (live) setFailed(true);stop();};
    function recover() {
      if (!live || fallback) return;
      stop();
      // Avoid running an oversized scan in the UI if a host disables workers.
      if (snapshot.text.length > 200000) {fail();return;}
      fallback = window.setTimeout(() => {
        if (!live) return;
        try {setOutcome(proofread(snapshot.text));} catch {fail();}
      }, 0);
    }
    try {
      worker = new Worker(new URL('./proofread.worker.ts', import.meta.url), {type:'module'});
      worker.onmessage = (event: MessageEvent<Findings>) => {
        if (live) setOutcome(event.data);
        stop();
      };
      worker.onerror = event => {event.preventDefault(); recover();};
      worker.onmessageerror = recover;
      worker.postMessage(snapshot.text);
    } catch {recover();}
    const timeout = window.setTimeout(() => {if (worker) fail();}, 15000);
    return () => {live = false;stop();clearTimeout(timeout);clearTimeout(fallback);};
  }, [snapshot]);

  useEffect(() => {setDialog(true);}, [request]);
  useEffect(() => {
    if (dialog && outcome && !invalid) list.current?.focus({preventScroll:true});
  }, [dialog, outcome, invalid]);
  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), [snapshot, body]);
  useEffect(() => {
    if (!dialog) return;
    list.current?.querySelector('[data-current="true"]')?.scrollIntoView({block:'nearest'});
  }, [index, kind, dialog, outcome, skipped]);

  function refresh() {
    setBlocked(false);
    setFailed(false);
    setOutcome(undefined);
    setSkipped(new Set());
    setActive(0);
    setKind('all');
    setSnapshot({text:body});
    setDialog(true);
  }
  function locate(spot: Spot) {
    if (invalid || !outcome) return;
    cancelAnimationFrame(frame.current);
    jumping.current = true;
    setDialog(false);
    frame.current = requestAnimationFrame(() => {
      if (!onLocate(spot.from, spot.to, snapshot.text)) setBlocked(true);
    });
  }
  function follow(next: number, jump = false) {
    if (!items.length) return;
    const at = (next + items.length) % items.length;
    setActive(at);
    if (jump) locate(items[at]);
  }
  function ignore(item: Finding) {
    setSkipped(old => new Set(old).add(token(item)));
    setActive(Math.min(index, Math.max(0, items.length-2)));
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey
        || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !current) return;
    const key = event.key;
    if (!['ArrowDown','ArrowUp','PageDown','PageUp','Home','End','Enter'].includes(key)) return;
    event.preventDefault();
    if (key === 'Enter') {if (!event.repeat) locate(current);return;}
    if (key === 'Home') follow(0);
    else if (key === 'End') follow(items.length-1);
    else if (key === 'PageDown') follow(Math.min(index+pageSize,items.length-1));
    else if (key === 'PageUp') follow(Math.max(0,index-pageSize));
    else follow(index+(key === 'ArrowDown' ? 1 : -1));
  }

  const message = invalid ? t('editor:proofChanged') : failed ? t('editor:proofFailed')
    : pending ? t('editor:checkingStatus') : !current ? t('editor:proofEmpty') : '';
  const step = current && !message ? formatNumber(index+1)+' / '+formatNumber(items.length) : '';
  const checkAgain = <button type="button" onClick={refresh} className="proof-refresh"
    disabled={pending && !invalid}>{t('editor:proofRescan')}</button>;
  const first = current?.first;
  const original = first && <button type="button" className="proof-first"
    onClick={() => locate(first)}>{t('editor:proofFirst')} · {paragraph(first.paragraph)}</button>;
  const skip = current && <button type="button" className="proof-skip"
    onClick={() => ignore(current)}>{t('editor:proofSkip')}</button>;
  const reset = skipped.size > 0 && <button type="button" className="proof-reset"
    onClick={() => {setActive(0);setSkipped(new Set());}}>{t('editor:proofReset')} ({formatNumber(skipped.size)})</button>;
  const title = t('editor:proofTitle');
  const prompt = (item: Finding) => item.missing
    ? t('editor:proofExpected',{mark:'\u2066'+item.missing+'\u2069'}) : t(labels[item.kind]);
  function pager(inDialog: boolean) {
    return <>
      <button type="button" className="proof-previous" disabled={items.length < 2}
        aria-label={t('editor:cmPrevious')} title={t('editor:cmPrevious')}
        onClick={() => follow(index-1,!inDialog)}><Previous size={16} aria-hidden="true"/></button>
      <bdi className="proof-step" aria-live="polite">{step}</bdi>
      <button type="button" className="proof-next" disabled={items.length < 2}
        aria-label={t('editor:cmNext')} title={t('editor:cmNext')}
        onClick={() => follow(index+1,!inDialog)}><Next size={16} aria-hidden="true"/></button>
    </>;
  }
  return <>
    <section className="proof-bar" aria-label={title}>
      <div className="proof-line">
        <button ref={opener} type="button" onClick={() => setDialog(true)}
          className="proof-show" title={t('editor:proofAll')+' · Alt+K'} aria-keyshortcuts="Alt+K">{title}</button>
        {message ? <>
          <span className="proof-status" role="status">{message}</span>
          {(invalid || failed) ? checkAgain : !pending && reset}
        </> : <>
          {pager(false)}
          <button type="button" className="proof-current" onClick={() => locate(current)}>
            <span>{paragraph(current.paragraph)} · {prompt(current)}</span>
            <Preview body={snapshot.text} item={current}/>
          </button>
          <div className="proof-extra">{original}{skip}</div>
        </>}
        <button type="button" className="proof-close" onClick={onClose} aria-label={t('common:close')}
          title={t('common:close')}><X size={15} aria-hidden="true"/></button>
      </div>
    </section>
    {dialog && <StudioDialog title={title} className="proof-dialog"
      onClose={() => setDialog(false)}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (!jumping.current) opener.current?.focus({preventScroll:true});
        jumping.current = false;
      }}>
      <p className="proof-intro">{t('editor:proofHint')}</p>
      {!invalid && outcome && <div className="proof-controls">
        <select className="proof-kind" value={kind} aria-label={t('common:type')}
          onChange={event => {setActive(0);setKind(event.target.value as Filter);}}>
          <option value="all">{t('common:all')} ({formatNumber(visible.length)})</option>
          {categories.map(key => <option value={key} key={key}>
            {t(labels[key])} ({formatNumber(visible.filter(row => row.kind === key).length)})
          </option>)}
        </select>
        {reset}
        {incomplete && <small role="status">
          {limited && t('editor:proofBound',{max:formatNumber(perCategory)})}
          {outcome.pairsIncomplete && t('editor:proofPartial')}
        </small>}
      </div>}
      {message ? <p role="status" className="proof-status">{message}</p> :
        <div className="proof-results" ref={list} role="listbox" tabIndex={0} onKeyDown={keys}
          aria-keyshortcuts="ArrowUp ArrowDown PageUp PageDown Home End Enter"
          aria-label={t('editor:proofAll')} aria-activedescendant={'proof-row-'+index}>
          {items.slice(start,start+pageSize).map((row, n) => {
            const at = start+n;
            return <div key={token(row)} id={'proof-row-'+at} role="option" aria-selected={at === index}
              className="proof-row" data-current={at === index} aria-posinset={at+1} aria-setsize={items.length}
              onClick={() => {setActive(at);locate(row);}}>
              <span className="proof-kind-label">{t(labels[row.kind])}</span>
              <span className="proof-where">{paragraph(row.paragraph)}</span>
              <Preview body={snapshot.text} item={row}/>
              {row.missing ? <bdi>{prompt(row)}</bdi> : row.first
                ? <span>{t('editor:proofFirst')} · {paragraph(row.first.paragraph)}</span> : null}
            </div>;
          })}
        </div>}
      <div className="proof-actions">
        {message ? checkAgain : <>
          {pager(true)}{original}{skip}
          <button type="button" className="primary proof-locate" onClick={() => locate(current)}>
            {t('editor:proofGo')}
          </button>
        </>}
      </div>
    </StudioDialog>}
  </>;
}
