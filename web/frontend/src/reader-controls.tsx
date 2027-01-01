import {useLayoutEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {ArrowUpToLine, ChevronLeft, ChevronRight, MessagesSquare} from 'lucide-react';
import type {Chapter, Volume} from './chapter-index';
import {chapterCaption} from './shelf-list';
import {t, useUiTranslation} from './i18n';
import {restoreReadingOffset, scrollRatio, visibleReadingOffset} from './reader-anchor';
import './reader-controls.css';

export type ReadingRoute = {
  chapters: Chapter[];
  volumes?: Volume[];
  index: number;
  loading: boolean;
  move: (delta: number) => void;
};

type Props = ReadingRoute & {
  area: RefObject<HTMLDivElement | null>;
  article: RefObject<HTMLElement | null>;
  hidden: boolean;
  toggle: () => void;
  text: string;
  flush: () => void;
  editing: boolean;
};

export function ReaderControls({area, article, chapters, volumes, index, loading, move,
  hidden, toggle, text, flush, editing}: Props) {
  const {i18n} = useUiTranslation(['editor', 'navigation']);
  const [progress, setProgress] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const resize = useRef<{anchor?: number; ratio: number} | null>(null);
  const names = useMemo(() => new Map(volumes?.map(v => [v.id, v])), [volumes]);
  const adjacent = index < 0 ? [] : [chapters[index - 1], chapters[index + 1]];

  // The article is a text annotation surface. Keep frequent slider updates in
  // this small sibling, without re-rendering the article on each scroll.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setProgress(Math.round(scrollRatio(el) * 1000));
    };
    const sync = () => {if (!frame) frame = requestAnimationFrame(measure);};
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    if (article.current) observer.observe(article.current);
    el.addEventListener('scroll', sync, {passive: true});
    measure();
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', sync);
      cancelAnimationFrame(frame);
    };
  }, [area, article]);

  function toggleNotes() {
    const box = area.current, prose = article.current;
    if (box && prose) resize.current = {anchor: visibleReadingOffset(box, prose, text), ratio: scrollRatio(box)};
    toggle();
  }

  useLayoutEffect(() => {
    const ticket = resize.current, box = area.current, prose = article.current;
    resize.current = null;
    if (!ticket || !box || !prose) return;
    if (ticket.ratio === 0 || ticket.ratio === 1 || !restoreReadingOffset(box, prose, text, ticket.anchor)) {
      box.scrollTop = ticket.ratio * Math.max(0, box.scrollHeight - box.clientHeight);
    }
    setProgress(Math.round(scrollRatio(box) * 1000));
  }, [hidden, text, area, article]);

  function turn(delta: number) {
    if (index < 0 || loading || editing || !chapters[index + delta]?.path) return;
    flush();
    move(delta);
  }

  useLayoutEffect(() => {
    function handle(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat
        || !e.altKey || e.shiftKey || e.ctrlKey || e.metaKey
        || !['PageDown', 'PageUp'].includes(e.key) || document.querySelector('[role="dialog"],[role="alertdialog"]')) return;
      const el = e.target;
      if (!(el instanceof HTMLElement) || el.closest('input,select,textarea,[contenteditable="true"],.reader-notes,.annotation-popup')) return;
      if (el !== document.body && !area.current?.contains(el) && !ref.current?.contains(el)) return;
      e.preventDefault();
      turn(e.key === 'PageUp' ? -1 : 1);
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  });

  function seek(amount: number) {
    const box = area.current;
    if (!box) return;
    box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight) * amount / 1000;
    setProgress(Math.round(scrollRatio(box) * 1000));
  }

  function chapterButton(direction: -1 | 1) {
    const prev = direction < 0;
    const chapter = adjacent[prev ? 0 : 1];
    const caption = chapter && chapterCaption(chapter, names);
    const label = t(prev ? 'navigation:previousChapter' : 'navigation:nextChapter');
    const shortcut = prev ? 'Alt+PageUp' : 'Alt+PageDown';
    const Chevron = prev !== (i18n.dir() === 'rtl') ? ChevronLeft : ChevronRight;
    return <button type="button" className={prev ? 'read-prev' : 'read-next'}
      title={[label, caption, shortcut].filter(Boolean).join(' · ')} aria-label={label}
      aria-keyshortcuts={shortcut} disabled={!chapter?.path || editing || loading}
      onClick={() => turn(direction)}>
      <Chevron size={16} aria-hidden="true"/><span>{label}</span>
      {chapter && <bdi>{chapter.title}</bdi>}
    </button>;
  }

  const percent = Math.round(progress / 10) + '%';
  const nav = index >= 0 && chapters.length > 1;
  return <nav className="reader-controls" ref={ref} aria-label={t('editor:readerProgress')}>
    {nav && chapterButton(-1)}
    <button type="button" className="reader-start" aria-label={t('editor:readerStart')} title={t('editor:readerStart')}
      onClick={() => seek(0)} disabled={!progress}><ArrowUpToLine size={15} aria-hidden="true"/></button>
    <input type="range" className="reader-seek" dir="ltr" min={0} max={1000} step={1} value={progress}
      aria-label={t('editor:readerProgress')} aria-valuetext={percent} onChange={e => seek(e.currentTarget.valueAsNumber)}/>
    <span className="reader-percent" dir="ltr">{percent}</span>
    <button type="button" className="reader-notes-toggle" aria-label={t('editor:chapterAnnotations')}
      title={t('editor:chapterAnnotations')} aria-pressed={!hidden} disabled={editing && !hidden} onClick={toggleNotes}>
      <MessagesSquare size={15} aria-hidden="true"/><span>{t('editor:chapterAnnotations')}</span>
    </button>
    {nav && chapterButton(1)}
  </nav>;
}
