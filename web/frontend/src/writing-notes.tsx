import {useMemo, useRef, useState, type ReactNode} from 'react';
import {Pin, Search} from 'lucide-react';
import {knownChapter} from './bookmarks';
import {chapterKey, type ChapterIndex, type Volume} from './chapter-index';
import {formatNumber, t, useUiTranslation} from './i18n';
import {date, useUnsavedChanges} from './library-shared';
import {chapterCaption, type useShelfList, type WritingNote} from './shelf-list';
import './writing-notes.css';

type Props = {
  shelf: ReturnType<typeof useShelfList<WritingNote>>;
  index: ChapterIndex;
  volumes?: Volume[];
  characters: Map<string, string>;
  context?: {path: string; character: string};
  onLink?: (path: string, asReader: boolean) => void;
  onDraftEnd?: () => void;
  children?: ReactNode;
};

const pageSize = 20;
const normalize = (s: string) => s.normalize('NFKC').toLowerCase().trim();

function NoteText({text}: {text: string}) {
  const [expanded, setExpanded] = useState(false);
  // Keep author-entered line breaks and never split a UTF-16 surrogate pair.
  const preview = Array.from(text.split('\n', 4).join('\n')).slice(0, 144).join('');
  if (preview === text) return <p dir="auto">{text}</p>;
  return <div className="note-long">
    <p dir="auto">{expanded ? text : preview.trimEnd() + '…'}</p>
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? t('common:collapse') : t('common:expand')}
    </button>
  </div>;
}

export function WritingNotes({shelf, index, volumes, characters, context, onLink, onDraftEnd, children}: Props) {
  const {i18n} = useUiTranslation(['common', 'navigation', 'references', 'dashboard', 'editor', 'backup']);
  const {data, busy, error, change, refresh} = shelf;
  const [text, setText] = useState('');
  const [path, setPath] = useState('');
  const [character, setCharacter] = useState('');
  const [editing, setEditing] = useState<WritingNote>();
  const [trash, setTrash] = useState(false);
  const [query, setQuery] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const editor = useRef<HTMLTextAreaElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const title = t('dashboard:writingNotes');
  const dirty = editing ? text !== editing.text : !!text.trim();
  useUnsavedChanges(dirty, title);

  const volumeMap = useMemo(() => new Map(volumes?.map(v => [v.id, v])), [volumes]);
  const compact = !!context;
  const choices = useMemo(() => compact ? null : index.written.map(c =>
    <option key={chapterKey(c)} value={c.path!}>{chapterCaption(c, volumeMap)}</option>
  ), [compact, index, volumeMap, i18n.language]);

  // Build the text index once per list revision. The draft never enters it.
  const rows = useMemo(() => (data?.items || []).filter(n => !!n.trashed === trash).reverse().map(note => {
    const linked = note.path && knownChapter(index, {path: note.path, chapter_id: note.chapter_id});
    const caption = linked ? chapterCaption(linked, volumeMap, note.path) : '';
    const who = note.character && characters.get(note.character);
    return {note, caption, who, search: normalize([note.text, caption, who].join(' '))};
  }).sort((a, b) => Number(!!b.note.pinned) - Number(!!a.note.pinned)),
  [data, trash, index, volumeMap, characters, i18n.language]);
  const matches = useMemo(() => {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    return rows.filter(r => (!pinnedOnly || r.note.pinned) && terms.every(term => r.search.includes(term)));
  }, [rows, query, pinnedOnly]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const current = Math.min(page, pages - 1);
  const start = current * pageSize;
  const latest = editing && data?.items.find(n => n.id === editing.id);
  const stale = editing && data && latest?.stamp !== editing.stamp;
  const writable = !!data && !busy && !!text.trim() && dirty;

  function resetDraft() {
    onDraftEnd?.();
    setEditing(undefined);
    setText('');
  }

  function edit(note: WritingNote) {
    setEditing(note);
    setText(note.text);
    requestAnimationFrame(() => {
      editor.current?.focus({preventScroll: true});
      editor.current?.scrollIntoView({block: 'center'});
    });
  }

  function resetFilters() {
    setPage(0);
    setQuery('');
    setPinnedOnly(false);
  }

  async function save(copy = false) {
    if (!writable || (stale && !copy)) return;
    if (editing && !copy) {
      if (await change({action: 'edit', text}, editing)) resetDraft();
      return;
    }
    const link = editing || context || {path, character};
    const chapter = link.path && index.byPath.get(link.path);
    const chapter_id = editing ? editing.chapter_id : chapter ? chapter.chapter_id || chapter.card_id : undefined;
    if (await change({text, path: link.path || '', character: link.character || '', chapter_id})) {
      resetDraft();
      resetFilters();
    }
  }

  function goTo(next: number) {
    setPage(next);
    requestAnimationFrame(() => results.current?.scrollIntoView({block: 'start'}));
  }

  return <div className="writing-notes">
    {!context && <div className="shelf-note-header">
      <h2>{title}</h2>
      <button type="button" aria-pressed={trash} disabled={busy || !!editing || dirty}
        onClick={() => {setTrash(!trash); resetFilters();}}>{t('editor:recycleBin')}</button>
    </div>}
    {error && <p className="bookmark-error" role="alert">{error}
      <button type="button" disabled={busy} onClick={() => void refresh()}>{t('common:refresh')}</button>
    </p>}
    {!data && busy && <p role="status">{t('common:loading')}</p>}
    {!trash && <>
      {editing && <strong className="notes-edit-label">{t('common:edit')} · {date(editing.at)}</strong>}
      <textarea ref={editor} aria-label={context ? t('references:sidebarWritingNotes') : title}
        rows={context ? 6 : 5} maxLength={4000} value={text} readOnly={busy}
        onChange={e => setText(e.target.value)} onKeyDown={e => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          e.stopPropagation();
          void save();
        }} placeholder={context ? t('references:chapterLinkedNotePlaceholder') : t('dashboard:notesPurpose')}/>
      {!editing && !context && <>
        <div className="night-fields">
          <label>{t('dashboard:linkedChapter')}
            <select value={path} disabled={busy} onChange={e => setPath(e.target.value)}>
              <option value="">{t('dashboard:noLink')}</option>{choices}
            </select>
          </label>
          <label>{t('dashboard:linkedCharacter')}
            <select value={character} disabled={busy} onChange={e => setCharacter(e.target.value)}>
              <option value="">{t('dashboard:noLink')}</option>
              {Array.from(characters, ([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        </div>
        {children}
      </>}
      {stale && <div className="note-conflict" role="alert">
        <strong>{t('dashboard:noteChanged')}</strong>
        {latest && !latest.trashed && <blockquote dir="auto">{latest.text}</blockquote>}
      </div>}
      <div className="note-actions">
        {!stale && <button type="button" className="primary" disabled={!writable} title="Ctrl+Enter"
          aria-keyshortcuts="Control+Enter Meta+Enter" onClick={() => void save()}>
          {editing ? t('common:save') : context ? t('references:saveNote') : t('dashboard:saveWritingNote')}
        </button>}
        {stale && <button type="button" className="primary note-copy" disabled={!writable}
          onClick={() => void save(true)}>{t('dashboard:noteSaveCopy')}</button>}
        {(editing || text) && <button type="button" disabled={busy} onClick={resetDraft}>
          {editing ? t('common:cancel') : t('common:clear')}
        </button>}
        {!!text && <small dir="ltr">{text.length} / 4000</small>}
      </div>
    </>}
    <div className="notes-tools" ref={results}>
      <label><Search size={15} aria-hidden="true"/>
        <input className="note-query" type="search" value={query}
          placeholder={t('dashboard:searchNotes')} aria-label={t('dashboard:searchNotes')}
          onChange={e => {setQuery(e.target.value); setPage(0);}}/>
      </label>
      <button type="button" className="notes-pinned" aria-pressed={pinnedOnly}
        onClick={() => {setPinnedOnly(!pinnedOnly); setPage(0);}}>{t('dashboard:pinnedNotes')}</button>
      <small role="status" dir="ltr">{formatNumber(matches.length)} / {formatNumber(rows.length)}</small>
    </div>
    {data && !matches.length && <p className="note-empty">
      {query || pinnedOnly ? t('common:noResults') : t('dashboard:noNewRecords')}
    </p>}
    {matches.slice(start, start + pageSize).map(({note: n, caption, who}) =>
      <article key={n.id} className={context ? 'reference-note' : 'daily-record'}
        data-pinned={!!n.pinned} data-editing={editing?.id === n.id}>
        <div className="note-meta">
          {n.pinned && <Pin size={14} aria-label={t('dashboard:pinnedNotes')}/>}
          <small>{date(n.at)}</small>
          {n.character && <small>{who || t('dashboard:linkedCharacter')}</small>}
          {n.path && (onLink ? <button type="button" className="note-chapter" disabled={!caption}
            onClick={() => onLink(n.path!, false)}>{caption || t('navigation:bookmarkMoved')}</button>
            : <small>{caption || t('navigation:bookmarkMoved')}</small>)}
        </div>
        <NoteText text={n.text}/>
        <div className="note-actions">
          {!trash && <>
            <button type="button" className="note-edit" disabled={busy || !!editing || dirty}
              onClick={() => edit(n)}>{t('common:edit')}</button>
            <button type="button" className="note-pin" disabled={busy || n.id === editing?.id}
              onClick={() => void change({action: n.pinned ? 'unpin' : 'pin'}, n)}>
              {n.pinned ? t('dashboard:unpinNote') : t('dashboard:pinNote')}
            </button>
          </>}
          {!context && <button type="button" disabled={busy || n.id === editing?.id}
            onClick={() => void change({action: trash ? 'restore' : 'trash'}, n)}>
            {trash ? t('backup:restore') : t('dashboard:moveToTrash')}
          </button>}
        </div>
      </article>)}
    {pages > 1 && <div className="note-actions notes-pages">
      <button type="button" disabled={!current} onClick={() => goTo(current - 1)}>{t('references:previousPage')}</button>
      <small dir="ltr">{formatNumber(current + 1)} / {formatNumber(pages)}</small>
      <button type="button" className="notes-next" disabled={current + 1 === pages}
        onClick={() => goTo(current + 1)}>{t('references:nextPage')}</button>
    </div>}
  </div>;
}
