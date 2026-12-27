import {useCallback, useEffect, useRef, useState} from 'react';
import {api} from './api';
import {t} from './i18n';
import {base} from './library-shared';

export type SearchOrder = 'relevance' | 'reading';
export type SearchCriteria = {q:string; volume:string; chapter:string; order:SearchOrder};
type Target = {path:string; revision:string; start:number; occurrence:number};
export type SearchReturn = Target & {
  project:string; criteria:SearchCriteria; page:number; position:number; total:number;
};
export type SearchHit = Target & {
  end:number; chapter_id:string; number:number; display_number?:number; title:string;
  exact:string; prefix:string; suffix:string; excerpt:string; version_source:string;
};

type SearchBatch = {
  page:number; first_page:number; page_size:number; hits:SearchHit[];
  total:number; documents:number; selected?:number|null;
};
type Results = SearchBatch & {criteria:SearchCriteria; focus?:number};
type Attempt = {criteria:SearchCriteria; page:number; returning?:SearchReturn};
type Problem = {message:string; retry?:Attempt};

export function fetchSearchBatch(project:string, attempt:Attempt, signal:AbortSignal, step?:1|-1) {
  const {criteria,page,returning} = attempt;
  const params = new URLSearchParams({...criteria,page:String(page)});
  if (returning && returning.project===project) {
    params.set('at_path',returning.path);
    params.set('at_revision',returning.revision);
    params.set('at_occurrence',String(returning.occurrence));
    if (step) params.set('step',String(step));
  }
  return api<SearchBatch>(base(project)+'/studio-tools/search?'+params,undefined,'GET',{signal});
}

export function searchOrigin(project:string, results:Results, hit:SearchHit, position:number):SearchReturn {
  return {project,criteria:results.criteria,page:results.page,total:results.total,position,
    path:hit.path,revision:hit.revision,start:hit.start,occurrence:hit.occurrence};
}

function restoreSelection(batch:SearchBatch, returning?:SearchReturn) {
  if (!returning || batch.selected==null) return;
  const focus = batch.hits.findIndex(hit => hit.path === returning.path &&
    hit.start === returning.start && hit.revision === returning.revision);
  if (focus >= 0) return {focus, page:batch.first_page + Math.floor(focus / batch.page_size)};
}

export function useManuscriptSearch(project:string) {
  const [results,setResults] = useState<Results>();
  const [problem,setProblem] = useState<Problem>();
  const [busy,setBusy] = useState(false);
  const inFlight = useRef<AbortController|null>(null);

  const cancel = useCallback((clear = false) => {
    inFlight.current?.abort();
    inFlight.current = null;
    setBusy(false);
    setProblem(undefined);
    if (clear) setResults(undefined);
  },[]);

  useEffect(() => () => {
    inFlight.current?.abort();
    inFlight.current = null;
  },[project]);

  const search = useCallback(async (attempt:Attempt) => {
    const {criteria,returning} = attempt;
    if (!criteria.q || inFlight.current) return;
    if (Array.from(criteria.q).length > 200) {
      setProblem({message:t('editor:searchTermLimit')});
      return;
    }
    const request = new AbortController();
    inFlight.current = request;
    setBusy(true);
    setProblem(undefined);
    try {
      const batch = await fetchSearchBatch(project,attempt,request.signal);
      if (request !== inFlight.current) return;
      setResults({...batch,criteria,...restoreSelection(batch,returning)});
    } catch (error) {
      // A failed page request leaves the current batch usable. A retry must
      // request the same page and order, even when the page has since shrunk.
      if (request === inFlight.current) {
        setProblem({message:String(error).replace(/^Error: /,''),retry:attempt});
      }
    } finally {
      if (request === inFlight.current) {
        inFlight.current = null;
        setBusy(false);
      }
    }
  },[project]);

  function changePage(page:number) {
    if (!results || inFlight.current || page === results.page) return;
    const start = (page - results.first_page) * results.page_size;
    if (start >= 0 && start < results.hits.length) {
      setProblem(undefined);
      setResults({...results,page,focus:undefined});
    } else {
      void search({criteria:results.criteria,page});
    }
  }

  return {results,problem,busy,cancel,search,changePage};
}
