import {useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Pin, Search} from 'lucide-react';
import {knownChapter, type ReadingPosition, type Bookmark} from './bookmarks';
import {chapterKey, type ChapterIndex, type Volume} from './chapter-index';
import {formatNumber, t, useUiTranslation} from './i18n';
import {date, useUnsavedChanges} from './library-shared';
import {chapterCaption} from './shelf-list';
import {NoteStateList, NoteTag, NoteTagField, NoteTagFilter, useNoteTags} from './note-organization';
import {noNoteFilters, useNotePage, type PassageActions, type PassageTarget, type WritingNote} from './note-page';
import {PassageChangeDialog, saveShortcut} from './note-passage';
import {NoteText} from './note-text';
import './writing-notes.css';

type Props = {
  project: string;
  passages: PassageActions;
  locate?: string;
  onLastRead?: (last: ReadingPosition | null) => void;
  index: ChapterIndex;
  volumes?: Volume[];
  characters: Map<string, string>;
  context?: {path: string; character: string};
  onLink?: (path: string, asReader: boolean) => void;
  onDraftEnd?: () => void;
  children?: ReactNode;
};

function NotePages({page, pages, busy, goTo}: {
  page: number; pages: number; busy: boolean; goTo: (n: number) => void;
}) {
  const [value, setValue] = useState(String(page));
  useEffect(() => {setValue(String(page));}, [page]);
  function jump() {
    const next = Number(value);
    if (!busy && Number.isInteger(next) && next >= 1 && next <= pages && next !== page) goTo(next);
    else setValue(String(page));
  }
  return <div className="note-actions notes-pages">
    <button type="button" disabled={busy || page === 1} onClick={() => goTo(page - 1)}>{t('references:previousPage')}</button>
    <label dir="ltr">
      <input type="text" value={value} inputMode="numeric" maxLength={6} className="notes-jump"
        aria-label={t('editor:jumpSearchPage')} title={t('editor:jumpSearchHint')} disabled={busy}
        onChange={e => setValue(e.target.value)} onBlur={() => setValue(String(page))}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') {e.preventDefault(); jump();}
          else if (e.key === 'Escape') {e.preventDefault(); setValue(String(page));}
        }}/>
      <small> / {formatNumber(pages)}</small>
    </label>
    <button type="button" className="notes-next" disabled={busy || page === pages}
      onClick={() => goTo(page + 1)}>{t('references:nextPage')}</button>
  </div>;
}

export function WritingNotes({project, passages, locate, onLastRead, index, volumes, characters, context, onLink, onDraftEnd, children}: Props) {
  const {i18n} = useUiTranslation(['common', 'navigation', 'references', 'dashboard', 'editor', 'backup']);
  const [text, setText] = useState('');
  const [path, setPath] = useState('');
  const [character, setCharacter] = useState('');
  const [editing, setEditing] = useState<WritingNote>();
  const [pending, setPending] = useState<{item: WritingNote; target?: PassageTarget}>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const created = useRef<HTMLElement>(null);
  const title = t('dashboard:writingNotes');
  const tags = useNoteTags();
  const dirty = tags.dirty || (editing ? text !== editing.text : !!text.trim());
  useUnsavedChanges(dirty, title);

  const volumeMap = useMemo(() => new Map(volumes?.map(v => [v.id, v])), [volumes]);
  const compact = !!context;
  const choices = useMemo(() => compact ? null : index.written.map(c =>
    <option key={chapterKey(c)} value={c.path!}>{chapterCaption(c, volumeMap)}</option>
  ), [compact, index, volumeMap, i18n.language]);

  const {data, saving, loading, filters, filter, change, refresh, readError, writeError, latest} =
    useNotePage(project, context?.path, {index, volumes: volumeMap, characters, language: i18n.language}, editing, locate);
  const {query, trash, pinned_only: pinnedOnly, quoted_only: quotedOnly} = filters;
  const {status, tag, untagged} = filters;
  const filtered = !!(query || pinnedOnly || quotedOnly || status || tag || untagged);
  function setTag(tag: string, untagged: boolean) {filter({tag, untagged});}
  const busy = loading || saving;
  useEffect(() => {if (data) onLastRead?.(data.last_read ?? null);}, [onLastRead, data]);
  useEffect(() => {
    if (!filters.locate_id || loading || readError || !data) return;
    // A pinned group may fill several pages. Reveal the new card while keeping
    // pinned records at the top, and keep keyboard focus where the writer left it.
    const frame = requestAnimationFrame(() => created.current?.scrollIntoView({block: 'nearest'}));
    return () => cancelAnimationFrame(frame);
  }, [data, filters.locate_id, loading, readError]);
  const stale = editing && data && latest?.stamp !== editing.stamp;
  const writable = !!data && !saving && !!text.trim() && dirty && text.length <= 4000 && !(tags.invalid && (tags.dirty || stale));

  function resetDraft() {
    onDraftEnd?.();
    setEditing(undefined);
    tags.reset();
    setText('');
  }

  function edit(note: WritingNote) {
    tags.reset(note.tags || []);
    setEditing(note);
    setText(note.text);
    requestAnimationFrame(() => {
      editor.current?.focus({preventScroll: true});
      editor.current?.scrollIntoView({block: 'center'});
    });
  }

  async function save(copy = false, plain = false) {
    if (!writable || (stale && !copy)) return;
    if (editing && !copy) {
      if (await change({action: 'edit', text, tags: tags.dirty ? tags.tags : undefined}, editing)) resetDraft();
      return;
    }
    const link = editing || context || {path, character};
    const chapter = link.path && index.byPath.get(link.path);
    const chapter_id = editing ? editing.chapter_id : chapter ? chapter.chapter_id || chapter.card_id : undefined;
    const p = editing?.passage;
    const passage = p && {exact: p.exact, revision: p.revision, start: p.start};
    const detail = plain ? {} : {path: link.path || '', character: link.character || '', chapter_id, passage};
    if (await change({text, tags: tags.tags, ...detail})) {
      resetDraft();
    }
  }

  function goTo(page: number) {
    filter({page});
    requestAnimationFrame(() => results.current?.scrollIntoView({block: 'start'}));
  }

  return <div className="writing-notes" aria-busy={busy}>
    {!context && <div className="shelf-note-header">
      <h2>{title}</h2>
      <button type="button" aria-pressed={trash} disabled={busy || !!editing || dirty}
        onClick={() => filter({...noNoteFilters, trash: !trash})}>{t('editor:recycleBin')}</button>
    </div>}
    {writeError && <p className="bookmark-error" role="alert">{writeError}</p>}
    {readError && <p className="bookmark-error" role="alert">{readError}
      <button type="button" disabled={busy} onClick={() => void refresh()}>{t('common:refresh')}</button>
    </p>}
    {!data && busy && <p role="status">{t('common:loading')}</p>}
    {!trash && <>
      {editing && <strong className="notes-edit-label">{t('common:edit')} · {date(editing.at)}</strong>}
      <textarea ref={editor} aria-label={context ? t('references:sidebarWritingNotes') : title}
        rows={context ? 6 : 5} maxLength={4000} value={text} readOnly={saving}
        onChange={e => setText(e.target.value)} onKeyDown={e => saveShortcut(e, () => void save())} placeholder={context ? t('references:chapterLinkedNotePlaceholder') : t('dashboard:notesPurpose')}/>
      <NoteTagField draft={tags} disabled={saving} suggestions={data?.facets?.tags}
        onSave={e => saveShortcut(e, () => void save())}/>
      {!editing && !context && <>
        <div className="night-fields">
          <label>{t('dashboard:linkedChapter')}
            <select value={path} disabled={saving} onChange={e => setPath(e.target.value)}>
              <option value="">{t('dashboard:noLink')}</option>{choices}
            </select>
          </label>
          <label>{t('dashboard:linkedCharacter')}
            <select value={character} disabled={saving} onChange={e => setCharacter(e.target.value)}>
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
        {stale && (editing.path || editing.character) && <button type="button" className="note-plain" disabled={!writable}
          onClick={() => void save(true, true)}>{t('dashboard:plainNote')}</button>}
        {(editing || text || tags.dirty) && <button type="button" disabled={busy} onClick={resetDraft}>
          {editing ? t('common:cancel') : t('common:clear')}
        </button>}
        {!!text && <small dir="ltr">{text.length} / 4000</small>}
      </div>
    </>}
    <div className="notes-tools" ref={results}>
      <label><Search size={15} aria-hidden="true"/>
        <input className="note-query" type="search" value={query} maxLength={512}
          placeholder={t('dashboard:searchNotes')} aria-label={t('dashboard:searchNotes')}
          onChange={e => filter({query: e.target.value})}/>
      </label>
      <button type="button" className="notes-pinned" aria-pressed={pinnedOnly}
        onClick={() => filter({pinned_only: !pinnedOnly})}>{t('dashboard:pinnedNotes')}</button>
      <button type="button" className="notes-quoted" aria-pressed={quotedOnly}
        onClick={() => filter({quoted_only: !quotedOnly})}>{t('dashboard:passageNotes')}</button>
      <small role="status" dir="ltr">{loading ? t('common:loading') : data && !readError
        ? formatNumber(data.matched) + ' / ' + formatNumber(data.total) : ''}</small>
    </div>
    <div className="notes-filters">
      <NoteStateList filter value={status} totals={data?.facets?.states} onSelect={status => filter({status})}/>
      <NoteTagFilter tag={tag} untagged={untagged} setTag={setTag} facets={data?.facets}/>
      {filtered && <button type="button" className="notes-clear" onClick={() => filter(noNoteFilters)}>
        {t('common:clear')}
      </button>}
    </div>
    {data && !loading && !readError && !data.matched && <p className="note-empty">
      {filtered ? t('common:noResults') : t('dashboard:noNewRecords')}
    </p>}
    {data && !readError && data.pages > 1 &&
      <NotePages page={data.page} pages={data.pages} busy={busy} goTo={goTo}/>}
    {!readError && data?.items.map(n => {
      const chapter = n.path && knownChapter(index, {path: n.path, chapter_id: n.chapter_id});
      const caption = chapter ? chapterCaption(chapter, volumeMap, n.path) : '';
      const who = n.character && characters.get(n.character);
      const long = n.text.length > 4000;
      const destination: Bookmark | undefined = n.path && n.passage && chapter ? {
        id: n.id, stamp: n.stamp, at: n.at, path: n.path, chapter_id: n.chapter_id, ratio: 0,
        text: caption, fromNote: true, ...n.passage,
      } : undefined;
      return <article key={n.id} className={context ? 'reference-note' : 'daily-record'}
        ref={filters.locate_id === n.id ? created : undefined} data-located={filters.locate_id === n.id}
        data-status={n.status || 'OPEN'} data-pinned={!!n.pinned} data-editing={editing?.id === n.id}>
        <div className="note-meta">
          {n.pinned && <Pin size={14} aria-label={t('dashboard:pinnedNotes')}/>}
          <small>{date(n.at)}</small>
          {n.character && <small>{who || t('dashboard:linkedCharacter')}</small>}
          <NoteStateList value={n.status} disabled={busy || trash || n.id === editing?.id}
            onSelect={status => status && void change({action: 'status', status}, n)}/>
          {Array.isArray(n.tags) && n.tags.map((name, i) =>
            typeof name === 'string' && <NoteTag key={i} name={name} tag={tag} setTag={setTag}/>)}
          {n.path && (onLink ? <button type="button" className="note-chapter" disabled={!caption || busy}
            onClick={() => onLink(n.path!, false)}>{caption || t('dashboard:passageMissing')}</button>
            : <small>{caption || t('dashboard:passageMissing')}</small>)}
        </div>
        {n.passage && <NoteText text={n.passage.exact} query={query} quote/>}
        <NoteText text={n.text} query={query}/>
        {!trash && n.passage && <div className="note-actions passage-actions">
          <button type="button" className="passage-return" disabled={!destination || busy}
            onClick={() => destination && passages.open(destination)}>{t('dashboard:passageReturn')}</button>
          {passages.compare && <button type="button" className="passage-compare" disabled={!destination || busy}
            onClick={() => destination && passages.compare?.(destination)}>{t('navigation:compareChapter')}</button>}
          <button type="button" className="passage-unlink" disabled={busy || n.id === editing?.id}
            onClick={() => setPending({item: n})}>{t('dashboard:passageUnlink')}</button>
        </div>}
        <div className="note-actions">
          {!trash && <>
            <button type="button" className="note-edit" disabled={busy || !!editing || dirty}
              onClick={() => long ? passages.editLong(n.id) : edit(n)}>
              {long ? t('common:edit') + ' · ' + t('navigation:inspiration') : t('common:edit')}
            </button>
            <button type="button" className="note-pin" disabled={busy || n.id === editing?.id}
              onClick={() => void change({action: n.pinned ? 'unpin' : 'pin'}, n)}>
              {n.pinned ? t('dashboard:unpinNote') : t('dashboard:pinNote')}
            </button>
            {passages.capture && chapter && n.path === context?.path &&
              <button type="button" className="passage-link" disabled={busy || n.id === editing?.id}
                onClick={() => {
                  const target = passages.capture?.();
                  if (target && target.path === n.path) setPending({item: n, target});
                }}>{t('dashboard:passageLink')}</button>}
          </>}
          {!context && <button type="button" disabled={busy || n.id === editing?.id}
            onClick={() => void change({action: trash ? 'restore' : 'trash'}, n)}>
            {trash ? t('backup:restore') : t('dashboard:moveToTrash')}
          </button>}
        </div>
      </article>;
    })}
    {data && !readError && data.pages > 1 && data.items.length > 4 && <div className="note-actions notes-pages">
      <button type="button" disabled={busy || data.page === 1} onClick={() => goTo(data.page - 1)}>
        {t('references:previousPage')}
      </button>
      <small dir="ltr">{formatNumber(data.page)} / {formatNumber(data.pages)}</small>
      <button type="button" disabled={busy || data.page === data.pages} onClick={() => goTo(data.page + 1)}>
        {t('references:nextPage')}
      </button>
    </div>}
    {pending && <PassageChangeDialog pending={pending} saving={saving} error={writeError} onApply={change} onClose={() => setPending(undefined)}/>}
  </div>;
}
