import {memo, useCallback, useEffect, useLayoutEffect, useRef} from 'react';
import type {Dispatch, ReactNode, SetStateAction} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {t, useUiTranslation} from './i18n';
import {ListActions} from './object-actions';
import {chapterKey, chapterNumber, type Chapter, type ChapterIndex, type Volume} from './chapter-index';
import {ChapterFinder, type ChapterActions} from './chapter-finder';

type OpenChapter = (chapter: Chapter) => void;

// Keep every button in the DOM for Tab, accessibility and the object menus.
// Only long lists need layout containment. The browser remembers actual group
// heights once measured, so scrolling is not tied to a particular font size.
function groupRows(rows: ReactNode[]) {
  const batch = 32;
  if (rows.length <= batch * 3) return rows;
  const blocks = [];
  for (let start = 0; start < rows.length; start += batch) {
    const items = rows.slice(start, start + batch);
    blocks.push(<div key={start} className="chapter-block"
      style={{containIntrinsicBlockSize:'auto ' + (items.length * 37) + 'px'}}>{items}</div>);
  }
  return blocks;
}

// Typing changes the editor's leave guard. Use its latest committed callback
// without invalidating every row or select option on each keystroke.
export function useChapterHandler<Args extends unknown[], R>(handle: (...args: Args) => R) {
  const latest = useRef(handle);
  useLayoutEffect(() => { latest.current = handle; }, [handle]);
  return useCallback((...args: Args) => latest.current(...args), []);
}

type ListProps = {
  index: ChapterIndex;
  volumes?: Volume[];
  compact: boolean;
  active?: Chapter;
  closedVolumes: string[];
  setClosedVolumes: Dispatch<SetStateAction<string[]>>;
  onOpen: OpenChapter;
};

const ChapterRows = memo(function ChapterRows({
  index, volumes, compact, active, closedVolumes, setClosedVolumes, onOpen,
}: ListProps) {
  useUiTranslation('navigation');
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

  if (compact) return groupRows(index.chapters.map(chapter => row(chapter)));
  const known = new Set(volumes?.map(v => v.id));
  const rows = index.chapters.filter(c => !c.volume_id || !known.has(c.volume_id)).map(c => row(c));
  for (const volume of volumes || []) {
    const expanded = !closed.has(volume.id);
    const current = !expanded && active?.volume_id === volume.id ? active : undefined;
    rows.push(<button key={'volume:' + volume.id} className="volume-heading"
      aria-expanded={expanded} aria-current={current ? 'page' : undefined}
      title={current ? volume.title + ' · ' + current.title : volume.title} onClick={() => toggle(volume.id)}>
      <span aria-hidden="true">{expanded ? '⌄' : '›'}</span>
      <span className="volume-title">{t('navigation:volumeLabel', {number:volume.number})} · {volume.title}</span>
      {current && <b>{chapterNumber(current)}</b>}
    </button>);
    if (expanded) for (const chapter of index.byVolume.get(volume.id) || []) rows.push(row(chapter,true));
  }
  return groupRows(rows);
});

type DirectoryProps = ListProps & {
  resolve: ChapterActions;
  onCreate: () => void;
  onExpand: (query: string) => void;
  onCompare: OpenChapter;
  children?: ReactNode;
};

export const ChapterDirectory = memo(function ChapterDirectory({
  resolve, onCreate, onExpand, onCompare, children, ...list
}: DirectoryProps) {
  useUiTranslation(['navigation','editor']);
  const tree = useRef<HTMLDivElement>(null);
  const activeKey = list.active && chapterKey(list.active);
  useEffect(() => {
    const container = tree.current;
    if (!activeKey || !container) return;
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
  }, [activeKey, list.closedVolumes]);

  const browse = <ListActions attribute="data-chapter-key" resolve={resolve}>
    <div className="chapter-tree" ref={tree}><ChapterRows {...list}/></div>
  </ListActions>;
  const heading = <>
    <small>{t(children ? 'navigation:continuousManuscriptOptionalChapters' : 'navigation:chapterContents')}</small>
    <button type="button" className="chapter-create" title={t('editor:createChapter')}
      aria-label={t('editor:createChapter')} onClick={onCreate}>＋</button>
  </>;
  return <ChapterFinder index={list.index} active={list.active} volumes={list.volumes}
    onOpen={list.onOpen} onCompare={onCompare}
    inline={{heading, tree:browse, afterInput:children, resolve, onExpand}}/>;
});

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
        : t('navigation:chapterLabel', {number:chapterNumber(chapter)});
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
