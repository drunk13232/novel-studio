import {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef} from 'react';
import type {Dispatch, SetStateAction} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {t, useUiTranslation} from './i18n';
import {ListActions, type ObjectAction} from './object-actions';
import {chapterKey, chapterNumber, groupChapters, type Chapter, type ChapterIndex} from './chapter-index';
import {chapterMatches} from './navigation-query';

export type Volume = {id: string; number: number; title: string};
type OpenChapter = (chapter: Chapter) => void;

// Typing changes the editor's leave guard. Use its latest committed callback
// without invalidating every row or select option on each keystroke.
export function useChapterOpener(open: OpenChapter): OpenChapter {
  const latest = useRef(open);
  useLayoutEffect(() => { latest.current = open; }, [open]);
  return useCallback((chapter: Chapter) => latest.current(chapter), []);
}

type ListProps = {
  index: ChapterIndex;
  volumes?: Volume[];
  compact: boolean;
  active?: Chapter;
  query: string;
  setQuery: (query: string) => void;
  closedVolumes: string[];
  setClosedVolumes: Dispatch<SetStateAction<string[]>>;
  onOpen: OpenChapter;
};

const ChapterRows = memo(function ChapterRows({
  index, volumes, compact, active, query, setQuery, closedVolumes, setClosedVolumes, onOpen,
}: ListProps) {
  useUiTranslation('navigation');
  const term = query.trim();
  const matches = useMemo(() => {
    if (!term) return index;
    const chapters = index.chapters.filter(chapter => chapterMatches(chapter, term));
    return {chapters, byVolume: groupChapters(chapters)};
  }, [index, term]);

  const closed = new Set(closedVolumes);
  function toggle(id: string) {
    setClosedVolumes(ids => ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]);
  }
  function row(chapter: Chapter, padded = false) {
    const key = chapterKey(chapter);
    const number = chapterNumber(chapter);
    const selected = active === chapter;
    const dot = chapter.status === '正式稿' ? 'final-dot' : chapter.path ? 'draft-dot' : 'planned-dot';
    return (
      <button key={key} data-chapter-key={key} aria-current={selected ? 'page' : undefined}
        className={'chapter-link ' + (selected ? 'selected' : '')}
        title={chapter.title + ' · ' + chapter.status} onClick={() => onOpen(chapter)}>
        <span className="chapter-number">{chapter.kind === 'story' ? t('navigation:textBadge')
          : padded ? String(number).padStart(3, '0') : number}</span>
        <span className="chapter-label">{chapter.title}</span>
        <i className={dot} aria-label={chapter.status}/>
      </button>
    );
  }

  const top = compact ? matches.chapters : matches.byVolume.get('');
  return <>
    {term && !matches.chapters.length && <div className="chapter-search-empty" role="status">
      {t('navigation:noChapterMatch')}
      <button onClick={() => setQuery('')}>{t('navigation:clearChapterSearch')}</button>
    </div>}
    {top?.map(chapter => row(chapter))}
    {!compact && volumes?.map(volume => {
      const expanded = !closed.has(volume.id);
      return <section key={volume.id}>
        <button className="volume-heading" aria-expanded={expanded} onClick={() => toggle(volume.id)}>
          <span>{expanded ? '⌄' : '›'}</span>
          {t('navigation:ordinalPrefix')}{volume.number} {t('navigation:volumeSeparator')}{volume.title}
        </button>
        {expanded && matches.byVolume.get(volume.id)?.map(chapter => row(chapter, true))}
      </section>;
    })}
  </>;
});

type DirectoryProps = ListProps & {
  resolve: (key: string) => {label: string; actions: ObjectAction[]} | undefined;
};

export function ChapterDirectory({resolve, ...list}: DirectoryProps) {
  const tree = useRef<HTMLDivElement>(null);
  const activeKey = list.active && chapterKey(list.active);
  useEffect(() => {
    const container = tree.current;
    if (!activeKey || list.query.trim() || !container) return;
    const frame = requestAnimationFrame(() => {
      const active = container.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) return;
      const box = container.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      if (item.top < box.top || item.bottom > box.bottom) {
        container.scrollTop += item.top - box.top - (box.height - item.height) / 2;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activeKey, list.query, list.closedVolumes]);

  return <ListActions attribute="data-chapter-key" resolve={resolve}>
    <div className="chapter-tree" ref={tree}><ChapterRows {...list}/></div>
  </ListActions>;
}

type PickerProps = {
  index: ChapterIndex;
  current?: Chapter;
  compact: boolean;
  onOpen: OpenChapter;
};

const ChapterPicker = memo(function ChapterPicker({index, current, compact, onOpen}: PickerProps) {
  useUiTranslation('navigation');
  const options = compact || !current ? index.chapters : index.byVolume.get(current.volume_id || '');
  return <select aria-label={t('navigation:currentVolumeChapterContents')}
    value={current ? chapterKey(current) : ''}
    onChange={event => {
      const chapter = index.byKey.get(event.currentTarget.value);
      if (chapter) onOpen(chapter);
    }}>
    <option value="">{compact ? t('navigation:manuscriptContents') : t('navigation:currentVolumeContents')}</option>
    {options?.map(chapter => {
      const key = chapterKey(chapter);
      const label = chapter.kind === 'story' ? t('navigation:standaloneManuscript')
        : '第 ' + chapterNumber(chapter) + ' 章';
      return <option key={key} value={key}>
        {label} · {chapter.title}{!chapter.path ? t('navigation:plannedIndicator') : ''}
      </option>;
    })}
  </select>;
});

type SwitcherProps = PickerProps & {
  loading: boolean;
  writtenIndex: number;
  onMove: (delta: number) => void;
};

export function ChapterSwitcher({loading, writtenIndex, onMove, ...picker}: SwitcherProps) {
  const previous = t('navigation:previousChapter');
  const next = t('navigation:nextChapter');
  return <div className="workspace-chapter-switch">
    <ChapterPicker {...picker}/>
    <button aria-label={previous} title={previous} disabled={loading || writtenIndex <= 0} onClick={() => onMove(-1)}>
      <ChevronLeft size={17} aria-hidden="true"/>
    </button>
    <button aria-label={next} title={next}
      disabled={loading || writtenIndex < 0 || writtenIndex >= picker.index.written.length - 1}
      onClick={() => onMove(1)}>
      <ChevronRight size={17} aria-hidden="true"/>
    </button>
  </div>;
}
