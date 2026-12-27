import {useLayoutEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, LoaderCircle} from 'lucide-react';
import {formatNumber, t, useUiTranslation} from './i18n';
import {fetchSearchBatch, searchOrigin, type SearchHit, type SearchReturn} from './use-manuscript-search';

type Props = {
  source:SearchReturn; blocked:boolean;
  onOpen:(hit:SearchHit, origin:SearchReturn)=>void;
  onStale:()=>void; onError:(error:unknown)=>void;
};

/** The file heading is outside CodeMirror. Keep its exact occurrence visible
 * there, including chapter numbers normally omitted from the display title. */
export function ManuscriptHeading({title='',prefix,source}:{
  title?:string; prefix:string; source?:SearchReturn;
}) {
  if (!source || !prefix || source.start >= prefix.length) return <h1>{title}</h1>;
  const query = source.criteria.q;
  const raw = prefix.trimEnd();
  const {start} = source;
  if (raw.slice(start,start+query.length)!==query) return <h1>{title}</h1>;
  const offset = title ? raw.lastIndexOf(title) : -1;
  const showTitle = title && offset>=0 && start>=offset && start+query.length<=offset+title.length;
  const label = showTitle ? title : raw;
  const from = showTitle ? start-offset : start;
  return <h1>{label.slice(0,from)}<mark>{query}</mark>{label.slice(from+query.length)}</h1>;
}

/** No manuscript text is retained by the editor's return link. A step rechecks
 * the current occurrence first, even if the next result is on another page. */
export function ManuscriptStepper({source,blocked,onOpen,onStale,onError}:Props) {
  useUiTranslation(['editor','navigation']);
  const [busy,setBusy] = useState(false);
  const request = useRef<AbortController|null>(null);

  useLayoutEffect(() => {
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  },[source,blocked]);

  async function move(step:1|-1) {
    if (blocked || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const {project,criteria,page} = source;
      const batch = await fetchSearchBatch(project,{criteria,page,returning:source},controller.signal,step);
      if (controller.signal.aborted) return;
      const position = batch.selected;
      if (!position) return onStale();
      const hit = batch.hits[position-1-(batch.first_page-1)*batch.page_size];
      if (!hit) return onStale();
      onOpen(hit,searchOrigin(project,{...batch,criteria},hit,position));
    } catch (error) {
      if (!controller.signal.aborted) onError(error);
    } finally {
      if (request.current===controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  const previous = t('editor:previousSearchHit'), next = t('editor:nextSearchHit');
  const hint = blocked ? t('navigation:textPositionChangedSearchAgain') : '';
  return <span className="manuscript-stepper" aria-busy={busy}>
    <button type="button" aria-label={previous} title={hint || previous}
      disabled={busy || blocked || source.position<=1}
      onMouseDown={event=>event.preventDefault()} onClick={()=>void move(-1)}>
      <ChevronLeft size={15} aria-hidden="true"/>
    </button>
    <span className="step-position" dir="ltr" role="status">
      {busy ? <LoaderCircle size={13} aria-hidden="true"/> :
        formatNumber(source.position)+' / '+formatNumber(source.total)}
    </span>
    <button type="button" aria-label={next} title={hint || next}
      disabled={busy || blocked || source.position>=source.total}
      onMouseDown={event=>event.preventDefault()} onClick={()=>void move(1)}>
      <ChevronRight size={15} aria-hidden="true"/>
    </button>
  </span>;
}
