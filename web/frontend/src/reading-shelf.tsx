import {useEffect, useMemo, useState} from 'react';
import {api} from './api';
import {BookmarkPanel, type BookmarkProps} from './bookmark-panel';
import {knownChapter} from './bookmarks';
import {chapterKey} from './chapter-index';
import {t, useUiTranslation} from './i18n';
import {base, date, useUnsavedChanges} from './library-shared';
import {chapterCaption, useShelfList, type WritingNote} from './shelf-list';

type Character = {id?: string; name?: string; canonical?: {id: string; name: string}};
type Props = BookmarkProps & {onLink: (path: string, asReader: boolean) => void};

export function ReadingShelf({onLink, ...props}: Props) {
  useUiTranslation(['dashboard', 'navigation', 'common', 'editor', 'backup']);
  const {project, index, volumes} = props;
  const {data, busy, error, change, refresh} = useShelfList<WritingNote>(project, 'notes');
  const [text, setText] = useState('');
  const [path, setPath] = useState('');
  const [character, setCharacter] = useState('');
  const [characters, setCharacters] = useState(new Map<string, string>());
  const [characterError, setCharacterError] = useState('');
  const [reload, setReload] = useState(0);
  const [trash, setTrash] = useState(false);
  const [limit, setLimit] = useState(20);
  const volumeMap = useMemo(() => new Map(volumes?.map(v => [v.id, v])), [volumes]);
  const notes = useMemo(() => (data?.items || []).filter(n => !!n.trashed === trash).reverse(), [data, trash]);
  const last = data?.last_read;
  const chapter = last && knownChapter(index, last);
  useUnsavedChanges(!!text.trim(), t('dashboard:writingNotes'));

  useEffect(() => {
    const controller = new AbortController();
    setCharacterError('');
    void api<Character[] | {characters: Character[]}>(base(project) + '/characters', undefined, 'GET',
      {signal: controller.signal}).then(value => {
      if (controller.signal.aborted) return;
      const names = new Map<string, string>();
      for (const item of Array.isArray(value) ? value : value.characters || []) {
        const who = item.canonical ?? item;
        if (who.id && who.name) names.set(who.id, who.name);
      }
      setCharacters(names);
    }).catch(error => {if (!controller.signal.aborted) setCharacterError(error.message);});
    return () => controller.abort();
  }, [project, reload]);

  async function addNote() {
    if (!text.trim() || busy || !data) return;
    if (await change({text, path, character})) {
      setText('');
      setTrash(false);
      setLimit(20);
    }
  }

  return <div className="reading-shelf">
    <div className="page-title">
      <p className="overline">MARGINALIA</p><h1>{t('navigation:bookmarksNotes')}</h1>
      <p>{t('dashboard:readingNotesDescription')}</p>
    </div>
    {last && <section className="night-panel shelf-latest">
      <div>
        <h2>{t('dashboard:lastReadingPosition')}</h2>
        <p>{chapter ? chapterCaption(chapter, volumeMap, last.path) : t('navigation:bookmarkMoved')}</p>
        <small>{date(last.at)} · {Math.round(last.ratio * 100)}%</small>
      </div>
      <button type="button" className="primary" disabled={!chapter}
        onClick={() => onLink(last.path, true)}>{t('dashboard:resumeLastReading')}</button>
    </section>}
    <div className="shelf-columns">
      <section className="night-panel shelf-bookmarks">
        <h2>{t('navigation:bookmarks')} <kbd>Alt+B</kbd></h2>
        <BookmarkPanel {...props}/>
      </section>
      <section className="night-panel shelf-notes">
        <div className="shelf-note-header">
          <h2>{t('dashboard:writingNotes')}</h2>
          <button type="button" aria-pressed={trash} onClick={() => {setTrash(!trash); setLimit(20);}}>
            {t('editor:recycleBin')}
          </button>
        </div>
        {error && <p className="bookmark-error" role="alert">{error}
          <button type="button" disabled={busy} onClick={() => void refresh()}>{t('common:refresh')}</button>
        </p>}
        {!data && busy && <p role="status">{t('common:loading')}</p>}
        {!trash && <>
          <textarea aria-label={t('dashboard:writingNotes')} rows={5} maxLength={4000}
            disabled={busy} value={text} onChange={e => setText(e.target.value)} placeholder={t('dashboard:notesPurpose')}/>
          <div className="night-fields">
            <label>{t('dashboard:linkedChapter')}
              <select value={path} disabled={busy} onChange={e => setPath(e.target.value)}>
                <option value="">{t('dashboard:noLink')}</option>
                {index.written.map(c => <option key={chapterKey(c)} value={c.path!}>
                  {chapterCaption(c, volumeMap)}
                </option>)}
              </select>
            </label>
            <label>{t('dashboard:linkedCharacter')}
              <select value={character} disabled={busy} onChange={e => setCharacter(e.target.value)}>
                <option value="">{t('dashboard:noLink')}</option>
                {Array.from(characters, ([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          {characterError && <p role="alert" className="bookmark-error">{characterError}
            <button type="button" onClick={() => setReload(n => n + 1)}>{t('common:retry')}</button>
          </p>}
          <button type="button" className="primary" disabled={busy || !data || !text.trim()}
            onClick={() => void addNote()}>{t('dashboard:saveWritingNote')}</button>
          {text && <button type="button" disabled={busy} onClick={() => setText('')}>{t('common:clear')}</button>}
        </>}
        {notes.slice(0, limit).map(n => {
          const linked = n.path && knownChapter(index, {path: n.path, chapter_id: n.chapter_id});
          return <article className="daily-record" key={n.id}>
            <p dir="auto">{n.text}</p>
            {n.path && <button type="button" disabled={!linked} onClick={() => onLink(n.path!, false)}>
              {linked ? chapterCaption(linked, volumeMap, n.path) : t('navigation:bookmarkMoved')}
            </button>}
            {n.character && <small>{characters.get(n.character) || t('dashboard:linkedCharacter')}</small>}
            <small>{date(n.at)}</small>
            <button type="button" disabled={busy}
              onClick={() => void change({action: n.trashed ? 'restore' : 'trash'}, n)}>
              {n.trashed ? t('backup:restore') : t('dashboard:moveToTrash')}
            </button>
          </article>;
        })}
        {notes.length > limit && <button type="button" onClick={() => setLimit(limit + 20)}>{t('navigation:more')}</button>}
      </section>
    </div>
  </div>;
}
