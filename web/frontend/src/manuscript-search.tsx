import {useEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, LoaderCircle, Search} from 'lucide-react';
import {type Chapter, chapterNumber} from './chapter-index';
import type {Volume} from './chapter-navigation';
import {formatNumber, t, useUiTranslation} from './i18n';
import {usePageState} from './library-shared';
import {type SearchHit, type SearchReturn, searchOrigin, useManuscriptSearch} from './use-manuscript-search';
import './manuscript-search.css';

export type {SearchHit, SearchReturn} from './use-manuscript-search';

type Props = {
  project:string; board:{volumes:Volume[]; chapters:Chapter[]};
  initialQuery?:string; resume?:SearchReturn;
  onOpen:(hit:SearchHit, origin:SearchReturn)=>void;
};
const chapterId = (c:Chapter) => c.chapter_id || c.card_id || '';

function chapterLabel(row:Pick<Chapter,'title'|'number'|'display_number'>, story:boolean) {
  const number = chapterNumber(row);
  const label = story ? t('editor:singleTextBody') :
    t('chapters:chapterNumberLabel',{number:formatNumber(number)});
  // Untitled indexed chapters use a Chinese chapter number as a fallback,
  // including in other UI languages. Display the localized number just once.
  const title = row.title?.trim();
  if (!title || title === label || (!story && title.replace(/\s/g,'') === `第${number}章`)) return label;
  return label + ' · ' + title;
}

function versionLabel(hit:SearchHit) {
  if (hit.version_source === 'DRAFT') return t('editor:draftVersion');
  if (hit.version_source === 'REVISION') return t('editor:revisionVersion');
  return t('editor:finalVersion');
}

function SearchPager({page,pages,disabled,go}:{
  page:number; pages:number; disabled:boolean; go:(page:number)=>void;
}) {
  const [typed,setTyped] = useState<string>();
  const first = disabled || page <= 1;
  const last = disabled || page >= pages;
  return <form className="search-pager" onSubmit={event => {
    event.preventDefault();
    const next = Number(typed);
    setTyped(undefined);
    if (!disabled && Number.isInteger(next) && next >= 1 && next <= pages) go(next);
  }}>
    <button type="button" disabled={first} onClick={()=>go(1)}
      aria-label={t('editor:firstSearchPage')} title={t('editor:firstSearchPage')}><ChevronsLeft size={16}/></button>
    <button type="button" disabled={first} onClick={()=>go(page-1)}
      aria-label={t('editor:previousSearchPage')} title={t('editor:previousSearchPage')}><ChevronLeft size={16}/></button>
    <label className="search-page-input" dir="ltr">
      <input type="number" inputMode="numeric" min={1} max={pages} step={1} required disabled={disabled}
        aria-label={t('editor:jumpSearchPage')} title={t('editor:jumpSearchHint')}
        value={typed ?? page} style={{width:(Math.max(String(pages).length,2)+2)+'ch'}}
        onFocus={event=>event.target.select()} onChange={event=>setTyped(event.target.value)}
        onKeyDown={event=>{if (event.key==='Escape') { event.preventDefault(); setTyped(undefined); }}}
        onBlur={()=>setTyped(undefined)}/>
      <span>/ {formatNumber(pages,{useGrouping:false})}</span>
    </label>
    <button type="button" disabled={last} onClick={()=>go(page+1)}
      aria-label={t('editor:nextSearchPage')} title={t('editor:nextSearchPage')}><ChevronRight size={16}/></button>
    <button type="button" disabled={last} onClick={()=>go(pages)}
      aria-label={t('editor:lastSearchPage')} title={t('editor:lastSearchPage')}><ChevronsRight size={16}/></button>
  </form>;
}

export function ManuscriptSearch({project, board, initialQuery='', resume, onOpen}:Props) {
  useUiTranslation(['common','editor','chapters']);
  const [query,setQuery] = usePageState(project,'search','query',initialQuery);
  const [volume,setVolume] = usePageState(project,'search','volume','');
  const [chapter,setChapter] = usePageState(project,'search','chapter','');
  const {results,problem,busy,cancel,search,changePage} = useManuscriptSearch(project);
  const invalidate = () => cancel(true);
  const focusHit = useRef<HTMLButtonElement|null>(null);
  const form = useRef<HTMLFormElement|null>(null);
  const activeVolume = board.volumes.some(v => v.id === volume) ? volume : '';
  const chapters = board.chapters.filter(c => chapterId(c) && (!activeVolume || c.volume_id === activeVolume));
  const activeChapter = chapters.some(c => chapterId(c) === chapter) ? chapter : '';

  // A return carries identifiers and filters only. Refresh the requested page
  // in case the author revised, moved or removed the original passage.
  useEffect(() => {
    const returning = resume?.project === project ? resume : undefined;
    const criteria = returning?.criteria ?? {q:initialQuery,volume:'',chapter:'',order:'relevance'};
    cancel(true);
    if (criteria.q) {
      setQuery(criteria.q);
      setVolume(criteria.volume);
      setChapter(criteria.chapter);
      void search({criteria,page:returning?.page ?? 1,returning});
    }
  },[project,initialQuery,resume,cancel,search]);

  useEffect(() => {
    if (results?.focus === undefined) return;
    focusHit.current?.focus({preventScroll:true});
    focusHit.current?.scrollIntoView({block:'nearest'});
  },[results]);

  const pages = results ? Math.ceil(results.total/results.page_size) : 0;
  const first = results ? (results.page - results.first_page) * results.page_size : 0;
  const offset = results ? (results.page - 1) * results.page_size : 0;
  const indexWidth = Math.max(3, formatNumber(offset+(results?.page_size ?? 0)).length + 1);
  const order = results?.criteria.order ?? 'relevance';
  const retry = problem?.retry;
  return <section className="manuscript-search">
    <h1>{t('editor:chapterFullTextSearch')}</h1>
    <p className="search-scope">{t('editor:chapterSearchScopeNotice')}</p>
    <form ref={form} role="search" onSubmit={event => {
      event.preventDefault();
      void search({criteria:{q:query,volume:activeVolume,chapter:activeChapter,order},page:1});
    }}>
      <label className="search-query">
        <Search size={17} aria-hidden="true"/>
        <input type="search" autoFocus={!resume} aria-label={t('editor:fullTextSearchTerm')}
          placeholder={t('editor:searchKeywordExamples')} value={query}
          onChange={event => {invalidate(); setQuery(event.target.value);}}/>
      </label>
      <select aria-label={t('editor:fullTextSearchVolume')} value={activeVolume}
        onChange={event => {invalidate(); setVolume(event.target.value); setChapter('');}}>
        <option value="">{t('editor:replacementEntireBook')}</option>
        {board.volumes.map(v => <option key={v.id} value={v.id}>{v.title}</option>)}
      </select>
      <select aria-label={t('editor:fullTextSearchChapter')} value={activeChapter}
        onChange={event => {invalidate(); setChapter(event.target.value);}}>
        <option value="">{t('common:allChapters')}</option>
        {chapters.map(c => <option key={chapterId(c)} value={chapterId(c)}>{chapterLabel(c,c.kind==='story')}</option>)}
      </select>
      {busy ? <button key="cancel" type="button" onClick={event=>{event.preventDefault();cancel();}}>{t('common:cancel')}</button> :
        <button key="submit" type="submit" className="primary" disabled={!query}>{t('editor:searchChapterText')}</button>}
    </form>
    {busy && <p className="search-busy" role="status"><LoaderCircle size={16} aria-hidden="true"/>{t('editor:searchingManuscript')}</p>}
    {problem && <div className="search-problem" role="alert">
      <span>{problem.message}</span>
      {retry && <button type="button" onClick={()=>void search(retry)}>{t('common:retry')}</button>}
    </div>}
    {results && (results.total === 0 ?
      <p className="search-empty" role="status">{t('editor:noTextMentionsFound')}</p> : <>
        <div className="search-summary">
          <strong role="status">{t('editor:searchHitCount',{
            matches:formatNumber(results.total),documents:formatNumber(results.documents)
          })}</strong>
          <select aria-label={t('editor:searchOrder')} disabled={busy} value={order}
            onChange={event=>void search({criteria:{...results.criteria,
              order:event.target.value === 'reading' ? 'reading' : 'relevance'}, page:1})}>
            <option value="relevance">{t('editor:searchDefaultOrder')}</option>
            <option value="reading">{t('editor:searchReadingOrder')}</option>
          </select>
          {pages>1 && <SearchPager page={results.page} pages={pages} disabled={busy} go={page=>{
            changePage(page);
            form.current?.scrollIntoView({block:'nearest'});
          }}/>}
        </div>
        <div className="search-hits" aria-busy={busy} style={{'--index-width':indexWidth+'ch'} as React.CSSProperties}>
          {results.hits.slice(first,first+results.page_size).map((hit,i) =>
            <button type="button" disabled={busy} key={hit.path+':'+hit.start} ref={first+i===results.focus ? focusHit : null}
              onClick={() => onOpen(hit,searchOrigin(project,results,hit,offset+i+1))}>
              <span className="search-index" aria-hidden="true">{formatNumber(offset+i+1,{minimumIntegerDigits:2})}</span>
              <span className="search-detail">
                <span className="search-source">
                  <strong>{chapterLabel(hit,hit.path.startsWith('chapters/story/'))}</strong>
                  <span>{versionLabel(hit)}</span>
                </span>
                <span className="search-excerpt" dir="auto" title={hit.excerpt}>{hit.prefix}<mark>{hit.exact}</mark>{hit.suffix}</span>
              </span>
              <ChevronRight size={16} aria-hidden="true"/>
            </button>)}
        </div>
      </>)}
  </section>;
}
