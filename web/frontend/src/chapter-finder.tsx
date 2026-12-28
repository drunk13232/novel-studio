import {useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent, ReactNode} from 'react';
import {ChevronLeft, ChevronRight, Columns2, Search, X} from 'lucide-react';
import {formatNumber, t, useUiTranslation} from './i18n';
import {chapterKey, chapterNumber, type Chapter, type ChapterIndex, type Volume} from './chapter-index';
import {chapterLookup, findChapters, type ChapterFilter} from './navigation-query';
import {ListActions, type ObjectAction} from './object-actions';
import {StudioDialog} from './studio-dialog';
import './chapter-finder.css';

export type ChapterActions = (key: string) => {label: string; actions: ObjectAction[]} | undefined;
type Props = {
  index: ChapterIndex;
  volumes?: Volume[];
  active?: Chapter;
  onOpen: (chapter: Chapter) => void;
  onCompare: (chapter: Chapter) => void;
};

type Inline = {
  tree: ReactNode;
  afterInput?: ReactNode;
  resolve: ChapterActions;
  onExpand: (query: string) => void;
  heading: ReactNode;
};

const PAGE = 24;
const volumeLabel = (volume: Volume) => t('navigation:volumeLabel', {number: volume.number}) + ' · ' + volume.title;

export function ChapterFinderDialog({onClose, ...props}: Props & {query: string; onClose: () => void}) {
  function choose(action: Props['onOpen']) {
    return (chapter: Chapter) => {
      onClose();
      action(chapter);
    };
  }
  return <StudioDialog title={t('navigation:findChapter')} className="chapter-finder-dialog" onClose={onClose}>
    <ChapterFinder {...props} onOpen={choose(props.onOpen)} onCompare={choose(props.onCompare)}/>
  </StudioDialog>;
}

export function ChapterFinder({index, volumes, active, onOpen, onCompare, inline, query = ''}:
  Props & {inline?: Inline; query?: string}) {
  useUiTranslation(['navigation', 'editor', 'common']);
  const [value, setValue] = useState(query);
  const [filter, setFilter] = useState<ChapterFilter>({});
  const [highlight, setHighlight] = useState(() => !query && !inline && active ? chapterKey(active) : '');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const listId = useId();
  const term = value.trim();
  const showing = !inline || !!term;
  const lookup = useMemo(() => chapterLookup(index.chapters, volumes), [index, volumes]);
  const results = useMemo(() => showing ? findChapters(lookup, term, filter) : [], [showing, lookup, term, filter]);
  const cursor = highlight ? Math.max(0, results.findIndex(row => chapterKey(row.chapter) === highlight)) : 0;
  const chosen = results[cursor]?.chapter;
  const offset = Math.floor(cursor / PAGE) * PAGE;
  const optionId = (i: number) => listId + '-' + i;
  const compare = t('editor:openRight');
  const expand = t('navigation:findChapter');
  const inDialog = !inline;

  useLayoutEffect(() => {
    if (!inDialog) return;
    const frame = requestAnimationFrame(() => {
      input.current?.focus({preventScroll:true});
      input.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [inDialog]);

  // Keep DOM focus in the text field. Scrolling the result list must not scroll the main editor.
  useLayoutEffect(() => {
    const box = list.current;
    const item = box?.querySelector<HTMLElement>('[aria-selected=true]');
    if (!item || !box) return;
    if (cursor === offset) { box.scrollTop = 0; return; }
    const rect = item.getBoundingClientRect();
    const frame = box.getBoundingClientRect();
    if (rect.top < frame.top) box.scrollTop += rect.top - frame.top;
    else if (rect.bottom > frame.bottom) box.scrollTop += rect.bottom - frame.bottom;
  }, [cursor, offset, results]);

  function clear() {
    setValue('');
    setHighlight('');
    input.current?.focus({preventScroll:true});
  }
  function move(delta: number) {
    const next = Math.min(results.length - 1, Math.max(0, cursor + delta));
    if (results[next]) setHighlight(chapterKey(results[next].chapter));
    input.current?.focus({preventScroll:true});
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 ||
        composing.current || event.altKey || event.shiftKey) return;
    const modified = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape' && value) {
      event.preventDefault();
      event.stopPropagation();
      clear();
    } else if (chosen && event.key === 'Enter') {
      event.preventDefault();
      if (event.repeat) return;
      if (!modified) onOpen(chosen);
      else if (chosen.path) onCompare(chosen);
    } else if (chosen && !modified) {
      const step = {ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE}[event.key];
      if (step) { event.preventDefault(); move(step); }
    }
  }

  const options = <div id={listId} ref={list} role="listbox" aria-label={t('navigation:chapterContents')}
    className="chapter-tree chapter-results">
    {results.slice(offset, offset + PAGE).map(({chapter, volume}, i) => {
      const key = chapterKey(chapter);
      const number = chapter.kind === 'story' ? t('navigation:textBadge') : chapterNumber(chapter);
      const state = !chapter.path ? t('navigation:unwrittenChapter') :
        chapter.status === '正式稿' ? t('editor:finalVersion') :
        chapter.status === '修订中' ? t('editor:revisionVersion') :
        chapter.status === '草稿' ? t('editor:draftVersion') : chapter.status;
      const context = volume ? volumeLabel(volume) : t('navigation:manuscript');
      return <button type="button" key={key} id={optionId(offset + i)} role="option" tabIndex={-1}
        className="chapter-link chapter-result" data-chapter-key={key}
        aria-current={active === chapter ? 'page' : undefined} aria-selected={cursor === offset + i}
        aria-posinset={offset+i+1} aria-setsize={results.length}
        title={context + ' · ' + chapter.title + ' · ' + state}
        onMouseDown={e => { if (e.button === 0) e.preventDefault(); }}
        onClick={e => {
          if (e.ctrlKey || e.metaKey) { if (chapter.path) onCompare(chapter); }
          else { setHighlight(key); onOpen(chapter); }
        }}>
        <span className="chapter-number" dir="auto">{number}</span>
        <span className="chapter-result-copy">
          <span className="chapter-label" dir="auto">{chapter.title}</span>
          <small><bdi>{context}</bdi>{term && chapter.number !== number && chapter.kind !== 'story' &&
            term.normalize('NFKC').includes(String(chapter.number)) &&
            <bdi dir="ltr">#{chapter.number}</bdi>}</small>
        </span>
        <span className={'chapter-result-state' + (!chapter.path ? ' is-plan' : '')}>{state}</span>
      </button>;
    })}
  </div>;

  return <>
    {inline && <div className="chapter-nav-heading">
      {inline.heading}
      <button type="button" className="chapter-expand" aria-label={expand} title={expand+' · Alt+O'}
        aria-keyshortcuts="Alt+O" onClick={() => inline.onExpand(value)}>
        <Search size={14} aria-hidden="true"/><kbd>Alt+O</kbd>
      </button>
    </div>}
    <div className="chapter-query">
      <input ref={input} className="chapter-search" autoComplete="off" spellCheck={false}
        role="combobox" aria-autocomplete="list" aria-expanded={showing && !!chosen}
        aria-controls={showing && chosen ? listId : undefined}
        aria-activedescendant={chosen ? optionId(cursor) : undefined}
        aria-label={t('navigation:searchChapters')} placeholder={t('navigation:chapterExample')}
        value={value} onChange={e => {setValue(e.target.value); setHighlight('');}}
        onKeyDown={onKeyDown} onCompositionStart={() => {composing.current = true;}}
        onCompositionEnd={() => {composing.current = false;}}/>
      {value && <button type="button" aria-label={t('navigation:clearChapterSearch')} onClick={clear}>
        <X size={15} aria-hidden="true"/>
      </button>}
    </div>
    {inline?.afterInput}
    {!inline && <div className="chapter-filter">
      {!!volumes?.length && <select aria-label={t('navigation:parentVolumeLabel')} value={filter.volume || ''}
        onChange={e => {setFilter({...filter, volume:e.target.value}); setHighlight('');}}>
        <option value="">{t('navigation:allVolumes')}</option>
        {volumes.map(v => <option key={v.id} value={v.id}>{volumeLabel(v)}</option>)}
      </select>}
      <select aria-label={t('navigation:chapterFilter')} value={filter.kind || 'all'}
        onChange={e => {setFilter({...filter, kind:e.target.value as ChapterFilter['kind']}); setHighlight('');}}>
        <option value="all">{t('common:allChapters')}</option>
        <option value="written">{t('navigation:writtenChapter')}</option>
        <option value="planned">{t('navigation:unwrittenChapter')}</option>
      </select>
    </div>}
    <div className={'chapter-shelf' + (inline ? ' is-inline' : '')}
      style={inline ? undefined : {flexBasis: 58 + 55 * Math.min(8, Math.max(1, results.length))}}>
      {showing && <div className="chapter-hits">
        {chosen ? <>
          {inline ? <ListActions attribute="data-chapter-key" resolve={inline.resolve}>{options}</ListActions> : options}
          <div className="chapter-selection">
            {results.length > PAGE && <button type="button" aria-label={t('editor:previousSearchPage')}
              disabled={!offset} onClick={() => move(-PAGE)}><ChevronLeft size={15} aria-hidden="true"/></button>}
            <output dir="ltr">{formatNumber(cursor+1)} / {formatNumber(results.length)}</output>
            {results.length > PAGE && <button type="button" aria-label={t('editor:nextSearchPage')}
              disabled={offset + PAGE >= results.length} onClick={() => move(PAGE)}><ChevronRight size={15} aria-hidden="true"/></button>}
            <button type="button" className="chapter-compare" disabled={!chosen.path} aria-keyshortcuts="Control+Enter"
              aria-label={compare+' · '+chosen.title} title={compare+' · Ctrl+Enter'} onClick={() => onCompare(chosen)}>
              <Columns2 size={15} aria-hidden="true"/><span>{inline ? t('navigation:compareChapter') : compare}</span>
              {!inline && <kbd>Ctrl+Enter</kbd>}
            </button>
            {!inline && <button type="button" className="chapter-open" onClick={() => onOpen(chosen)}>
              {t(chosen.path ? 'editor:openChapterAction' : 'editor:createChapter')} <kbd>Enter</kbd>
            </button>}
          </div>
        </> : <div className="chapter-search-empty" role="status">
          {t('navigation:noChapterMatch')}
          <button type="button" onClick={() => { setFilter({}); clear(); }}>{t('navigation:clearChapterSearch')}</button>
        </div>}
      </div>}
      {inline && <div className="chapter-browse" inert={showing}>{inline.tree}</div>}
    </div>
  </>;
}
