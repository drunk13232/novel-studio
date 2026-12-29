import {useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {BookmarkPlus, BookOpen, Check, ChevronLeft, ChevronRight, Columns2, Pencil, RefreshCw, RotateCcw, Search, Trash2, X} from 'lucide-react';
import {bookmarkPreview, knownChapter, type Bookmark} from './bookmarks';
import {chapterKey, type Chapter, type ChapterIndex, type Volume} from './chapter-index';
import {formatNumber, t, useUiTranslation} from './i18n';
import {date, useUnsavedChanges} from './library-shared';
import {chapterCaption, useShelfList} from './shelf-list';
import {StudioDialog} from './studio-dialog';
import './bookmark-panel.css';

export type BookmarkProps = {
  project: string;
  index: ChapterIndex;
  volumes?: Volume[];
  current?: Chapter;
  onOpen: (item: Bookmark) => void;
  onCompare?: (item: Bookmark) => void;
  onAdd?: () => Promise<Bookmark | undefined>;
  adding?: boolean;
};

type Filter = 'all' | 'chapter' | 'trash';
const PAGE = 20;
const searchable = (s: string) => s.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();

export function BookmarkDialog({onClose, ...props}: BookmarkProps & {onClose: () => void}) {
  useUiTranslation(['navigation', 'common']);
  return <StudioDialog title={t('navigation:bookmarks')} className="bookmark-dialog" onClose={onClose}>
    <BookmarkPanel {...props} quick/>
  </StudioDialog>;
}

export function BookmarkPanel({project, index, volumes, current, onOpen, onCompare, onAdd, adding, quick}: BookmarkProps & {quick?: boolean}) {
  const {i18n} = useUiTranslation(['common', 'navigation', 'dashboard', 'editor', 'backup']);
  const {data, busy, error, change, refresh} = useShelfList<Bookmark>(project, 'bookmarks');
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const compositionEvents = {
    onCompositionStart: () => {composing.current = true;},
    onCompositionEnd: () => {composing.current = false;},
    onBlur: () => {composing.current = false;},
  };
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [cursor, setCursor] = useState(0);
  const [edit, setEdit] = useState<{item: Bookmark; label: string}>();
  const volumeMap = useMemo(() => new Map(volumes?.map(v => [v.id, v])), [volumes]);
  const rows = useMemo(() => (data?.items || []).slice().reverse().map(item => {
    const chapter = knownChapter(index, item);
    const caption = chapter ? chapterCaption(chapter, volumeMap, item.path) : item.text || item.path;
    const preview = bookmarkPreview(item);
    const label = item.label?.trim() || '';
    const haystack = searchable([label, caption, item.text, preview, item.prefix, item.suffix].join(' '));
    return {item, caption, preview, label, haystack, chapter};
  }), [data, index, volumeMap, i18n.language]);
  const currentKey = current && chapterKey(current);
  const inChapter = (row: typeof rows[number]) => !!currentKey && !!row.chapter && chapterKey(row.chapter) === currentKey;
  const matches = useMemo(() => {
    const terms = searchable(query.trim()).split(' ').filter(Boolean);
    return rows.filter(row => !!row.item.trashed === (filter === 'trash')
      && (filter !== 'chapter' || inChapter(row)) && terms.every(term => row.haystack.includes(term)));
  }, [query, rows, filter, currentKey]);
  const active = Math.max(0, Math.min(cursor, matches.length - 1));
  const page = Math.floor(active / PAGE);
  const first = page * PAGE;
  const trashCount = rows.filter(row => row.item.trashed).length;
  const currentCount = rows.filter(row => !row.item.trashed && inChapter(row)).length;
  useUnsavedChanges(!!edit && edit.label !== (edit.item.label || ''), t('navigation:bookmarkLabel'));

  function firstRow(position: number) {
    setCursor(position);
    if (results.current) results.current.scrollTop = 0;
  }
  function chooseFilter(next: Filter) {
    setFilter(next);
    firstRow(0);
    input.current?.focus();
  }

  const editingInput = (event: KeyboardEvent) => !!edit || composing.current || event.nativeEvent.isComposing || event.keyCode === 229;
  async function add() {
    if (!onAdd || adding || busy || edit) return;
    const item = await onAdd();
    if (!item) return;
    await refresh();
    setQuery('');
    setFilter('all');
    firstRow(0);
    input.current?.focus();
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || !matches.length || edit) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const row = matches[active];
      if (!row.item.trashed && row.chapter && !event.repeat) {
        if (event.ctrlKey || event.metaKey) onCompare?.(row.item);
        else onOpen(row.item);
      }
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor(Math.min(matches.length - 1, Math.max(0, active + (event.key === 'ArrowDown' ? 1 : -1))));
      requestAnimationFrame(() => input.current?.closest('.bookmarks')?.querySelector('.bookmark-row.is-active')
        ?.scrollIntoView({block: 'nearest'}));
    }
  }

  function cancelEdit() {
    setEdit(undefined);
    input.current?.focus({preventScroll: true});
  }
  async function rename() {
    if (!edit || busy) return;
    if (await change({action: 'label', label: edit.label}, edit.item)) cancelEdit();
  }
  async function removeOrRestore(item: Bookmark) {
    if (await change({action: item.trashed ? 'restore' : 'trash'}, item)) {
      setCursor(Math.max(0, Math.min(active, matches.length - 2)));
      input.current?.focus({preventScroll: true});
    }
  }

  const filters: [Filter, string, number][] = [
    ['all', t('common:all'), rows.length - trashCount],
    ['chapter', t('navigation:bookmarkChapter'), currentCount],
    ['trash', t('editor:recycleBin'), trashCount],
  ];
  return <div className="bookmarks" aria-busy={busy || !!adding} onKeyDown={event => {
    if (!onAdd || editingInput(event) || event.key !== 'F2' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    if (!event.repeat) void add();
  }}>
    <div className="bookmark-tools">
      <label className="bookmark-search"><Search size={16} aria-hidden="true"/>
        <input ref={input} {...compositionEvents} autoFocus={quick} type="search"
          value={query} onChange={e => {setQuery(e.target.value); firstRow(0);}} disabled={!!edit}
          onKeyDown={keyDown} placeholder={t('navigation:bookmarkSearch')} aria-label={t('navigation:bookmarkSearch')}/>
      </label>
      <button type="button" className="bookmark-icon" disabled={busy} title={t('common:refresh')}
        aria-label={t('common:refresh')} onClick={() => {cancelEdit();void refresh();}}>
        <RefreshCw size={15} aria-hidden="true"/>
      </button>
    </div>
    <div className="bookmark-tabs">
      {filters.map(([key, name, count]) => (key !== 'chapter' || !!current) &&
        <button type="button" key={key} disabled={!!edit} aria-pressed={filter === key} onClick={() => chooseFilter(key)}>
          {name} <span>{formatNumber(count)}</span>
        </button>)}
    </div>
    {error && <p className="bookmark-error" role="alert">{error}
      <button type="button" disabled={busy} onClick={() => {cancelEdit(); void refresh();}}>{t('common:refresh')}</button>
    </p>}
    {!data && busy && <p role="status">{t('common:loading')}</p>}
    {data && <div className="bookmark-results" ref={results}>
      {!matches.length && <p className="bookmark-empty" role="status">
        {filter === 'all' && !query && trashCount === rows.length
          ? t('dashboard:addBookmarkHint') : t('navigation:bookmarkEmpty')}
      </p>}
      {matches.slice(first, first + PAGE).map(({item, caption, preview, label, chapter}, n) => {
        const editing = edit?.item.id === item.id;
        const isActive = active === first + n;
        const title = label || preview || caption;
        const trashAction = item.trashed ? t('backup:restore') : t('dashboard:moveToTrash');
        const Mode = item.reading ? BookOpen : Pencil;
        return <article key={item.id} className={'bookmark-row' + (isActive ? ' is-active' : '')}>
          {editing ? <div className="bookmark-rename">
            <input autoFocus {...compositionEvents} value={edit.label} maxLength={80} disabled={busy} aria-label={t('navigation:bookmarkLabel')}
              placeholder={t('navigation:bookmarkLabel')} onChange={e => setEdit({...edit, label: e.target.value})}
              onKeyDown={e => {
                if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') {e.preventDefault(); void rename();}
              }}/>
            <button type="button" className="bookmark-icon" disabled={busy} aria-label={t('common:save')}
              title={t('common:save')} onClick={() => void rename()}><Check size={16}/></button>
            <button type="button" className="bookmark-icon" disabled={busy} aria-label={t('common:cancel')}
              title={t('common:cancel')} onClick={cancelEdit}><X size={16}/></button>
          </div> : <button type="button" className="bookmark-jump" disabled={!chapter || item.trashed || !!edit}
            aria-current={isActive ? 'true' : undefined} onClick={() => onOpen(item)}>
            <span className="bookmark-caption"><Mode size={13} aria-label={item.reading ? t('editor:readingMode') : t('common:edit')}/>
              <bdi>{caption}</bdi>
            </span>
            <strong dir="auto">{title}</strong>
            {label && preview && <span dir="auto" className="bookmark-sample">{preview}</span>}
            <small>{date(item.at)}{!chapter && ' · ' + t('navigation:bookmarkMoved')}</small>
          </button>}
          {!editing && <div className="bookmark-actions">
            {onCompare && !item.trashed && chapter && <button type="button" className="bookmark-icon"
              disabled={busy || !!edit} aria-label={t('navigation:compareChapter')} aria-keyshortcuts="Control+Enter"
              title={t('navigation:compareChapter') + ' · Ctrl+Enter'} onClick={() => onCompare(item)}><Columns2 size={15}/></button>}
            {!item.trashed && <button type="button" className="bookmark-icon" disabled={busy || !!edit}
              title={t('navigation:bookmarkLabel')} aria-label={t('navigation:bookmarkLabel')}
              onClick={() => setEdit({item, label: item.label || ''})}><Pencil size={14}/></button>}
            <button type="button" className="bookmark-icon" disabled={busy || !!edit} aria-label={trashAction}
              title={trashAction} onClick={() => void removeOrRestore(item)}>
              {item.trashed ? <RotateCcw size={16}/> : <Trash2 size={15}/>}
            </button>
          </div>}
        </article>;
      })}
    </div>}
    <div className="bookmark-foot">
      <small>
        {onAdd ? <button type="button" className="bookmark-add" disabled={busy || adding || !!edit}
          aria-keyshortcuts="Control+F2" aria-label={t('navigation:addBookmark')} onClick={() => void add()}>
          <BookmarkPlus size={15} aria-hidden="true"/>{t('navigation:addBookmark')} <kbd>Ctrl+F2</kbd>
        </button> : <span><kbd>Ctrl+F2</kbd> {t('navigation:addBookmark')}</span>}
        {onCompare && <span><kbd>Ctrl+Enter</kbd> {t('navigation:compareChapter')}</span>}
      </small>
      {matches.length > PAGE && <div className="bookmark-pages">
        <button type="button" className="bookmark-icon" disabled={page === 0 || !!edit}
          onClick={() => firstRow(first - PAGE)} aria-label={t('editor:previousSearchPage')}><ChevronLeft size={15}/></button>
        <span aria-live="polite">{formatNumber(page + 1)} / {formatNumber(Math.ceil(matches.length / PAGE))}</span>
        <button type="button" className="bookmark-icon" disabled={first + PAGE >= matches.length || !!edit}
          onClick={() => firstRow(first + PAGE)} aria-label={t('editor:nextSearchPage')}><ChevronRight size={15}/></button>
      </div>}
    </div>
  </div>;
}
