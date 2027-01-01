import {useEffect, useMemo, useState} from 'react';
import {api} from './api';
import {BookmarkPanel, type BookmarkProps} from './bookmark-panel';
import {knownChapter, type ReadingPosition} from './bookmarks';
import {WritingNotes} from './writing-notes';
import {t, useUiTranslation} from './i18n';
import {base, date} from './library-shared';
import {chapterCaption} from './shelf-list';

type Character = {id?: string; name?: string; canonical?: {id: string; name: string}};
type Props = BookmarkProps & {editLong: (id: string) => void; onLink: (path: string, asReader: boolean) => void};

export function ReadingShelf({onLink, editLong, ...props}: Props) {
  useUiTranslation(['dashboard', 'navigation', 'common', 'editor', 'backup']);
  const {project, index, volumes} = props;
  const [last, setLast] = useState<ReadingPosition | null>(null);
  const [characters, setCharacters] = useState(new Map<string, string>());
  const [characterError, setCharacterError] = useState('');
  const [reload, setReload] = useState(0);
  const volumeMap = useMemo(() => new Map(volumes?.map(v => [v.id, v])), [volumes]);
  const chapter = last && knownChapter(index, last);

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
        <WritingNotes project={project} onLastRead={setLast} passages={{open: props.onOpen, compare: props.onCompare, editLong}}
           index={index} volumes={volumes} characters={characters} onLink={onLink}>
          {characterError && <p role="alert" className="bookmark-error">{characterError}
            <button type="button" onClick={() => setReload(n => n + 1)}>{t('common:retry')}</button>
          </p>}
        </WritingNotes>
      </section>
    </div>
  </div>;
}
