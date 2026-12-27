import {useMemo, type ReactNode} from 'react';
import './book-catalog.css';
import {BookOpen, Search} from 'lucide-react';
import {formatNumber, t} from './i18n';
import {chapterNumber, type Chapter} from './chapter-index';
import {bookMatches} from './navigation-query';
import {LiteraryArt} from './literary-art';
import {CoverArtwork} from './study-components';
import {formNames} from './writing-form';
import {WritingTodayBadge} from './writing-progress-mini';
import type {WritingProgress} from './writing-metrics-events';

export type Book = {
  id: string;
  title: string;
  genre: string;
  author?: string;
  phase?: string;
  cover_url?: string | null;
  writing?: {form?: string};
  writing_progress?: WritingProgress;
  han: number;
  chapter_count: number;
  collection_count?: number;
  updated_at: string;
  continue_chapter: Pick<Chapter, 'kind' | 'number' | 'display_number' | 'title' | 'status'> | null;
  error?: string;
  error_code?: string;
};

type BookActions = {
  onCover: (book: Book) => void;
  onPage: (id: string, page: string) => void;
  onBackup: (id: string) => void;
  onFolder: (id: string) => void;
  onContinue: (id: string) => void;
};

type CatalogProps = BookActions & {
  books: Book[];
  status: 'waiting' | 'ready' | 'failed';
  loadingView: ReactNode;
  animations: boolean;
  query: string;
  form: string;
  onQuery: (query: string) => void;
  onForm: (form: string) => void;
  onRefresh: () => void;
};

const phases: Record<string, string> = {
  IDEA: '构思中', FOUNDATION: '完善设定', OUTLINING: '规划中', WRITING: '写作中',
  REVISION: '修订中', COMPLETED: '已完成', ARCHIVED: '已归档',
};
const pages = [['outline', '查看大纲'], ['characters', '查看人物'], ['world', '查看设定']];

function progressLabel(book: Book, form: string, continuous: boolean) {
  if (form === 'anthology') return t('navigation:organizeWorkByEntries');
  const chapter = book.continue_chapter;
  if (!chapter) return continuous ? t('navigation:openBlankManuscriptDirectly') : t('navigation:awaitingFirstChapter');
  if (chapter.kind === 'story') return '连续正文 · ' + (chapter.status === 'FINAL' ? '正式稿' : '写作中');
  return '第 ' + chapterNumber(chapter) + ' 章 · ' + chapter.title;
}

type CardProps = {book: Book; index: number; animations: boolean; actions: BookActions};

function BookCard({book, index, animations, actions}: CardProps) {
  const form = book.writing?.form || 'novel';
  const continuous = form === 'short' || form === 'undecided';
  const date = book.updated_at ? new Date(book.updated_at).toLocaleString('zh-CN', {
    month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : '—';
  return <article className="book-card" data-fade={animations}>
    <div className={'book-cover cover-' + index % 3}>
      {book.cover_url ? <img loading="lazy" src={book.cover_url} alt={book.title + '封面'}/>
        : <CoverArtwork identity={book.id}/>}
      <span>{book.genre || '长篇小说'}</span><div>{book.title}</div>
    </div>
    <div className="book-info">
      <details className="book-more">
        <summary aria-label={book.title + '更多操作'}>···</summary>
        <div>
          <button onClick={() => actions.onCover(book)}>{t('navigation:editCover')}</button>
          {pages.map(([key, label]) => <button key={key} onClick={() => actions.onPage(book.id, key)}>{label}</button>)}
          <button onClick={() => actions.onBackup(book.id)}>{t('navigation:backUpNovel')}</button>
          <button disabled={!window.pywebview?.api.open_project_folder} onClick={() => actions.onFolder(book.id)}>
            {t('navigation:openProjectDirectory')}
          </button>
        </div>
      </details>
      <div className="book-card-tags">
        <span className="form-badge">{formNames[form]}</span><WritingTodayBadge progress={book.writing_progress}/>
      </div>
      <h2>{book.title}</h2><small className="muted">{book.author || '作者未署名'}</small>
      <p>{progressLabel(book, form, continuous)}</p>
      <div className="book-metrics">
        <span><b>{formatNumber(book.han ?? 0)}</b> {t('navigation:chineseCharacters')}</span>
        <span>{continuous ? t('navigation:continuousManuscript') : form === 'anthology'
          ? (book.collection_count || 0) + ' 篇'
          : <><b>{book.chapter_count || 0}</b> {t('navigation:chaptersWrittenSuffix')}</>}</span>
      </div>
      <small className="muted">{phases[book.phase || 'IDEA']} {t('navigation:recentlyEditedSeparator')}{date}</small>
      {book.error ? <>
        <p className="studio-alert">{book.error}</p>
        {book.error_code === 'STATE_TRANSACTION_PENDING' &&
          <button className="primary data-recovery" onClick={() => actions.onPage(book.id, 'data')}>{t('navigation:dataBackup')}</button>}
      </> : <button className="primary continue-writing" onClick={() => actions.onContinue(book.id)}>
        {t('dashboard:continueWriting')}<span>→</span>
      </button>}
    </div>
  </article>;
}

export function BookCatalog({
  books, status, loadingView, animations, query, form, onQuery, onForm, onRefresh, ...actions
}: CatalogProps) {
  const filtered = useMemo(() => books.filter(book => bookMatches(book, query, form)), [books, query, form]);

  function catalog() {
    if (books.length) return <div className="book-grid">
      {filtered.map((book, index) =>
        <BookCard key={book.id} book={book} index={index} animations={animations} actions={actions}/>)}
    </div>;
    if (status === 'waiting') return loadingView;
    if (status === 'failed') return <div className="studio-empty" role="alert">
      {t('navigation:shelfUnavailable')}<button onClick={onRefresh}>{t('common:refresh')}</button>
    </div>;
    return <div className="studio-empty">
      <LiteraryArt kind="books"/><h2>{t('dashboard:emptyHeading')}</h2><p>{t('dashboard:emptyNextStep')}</p>
    </div>;
  }

  return <>
    <div className="library-filter">
      <div className="library-catalog-title">
        <span aria-hidden="true"><BookOpen size={19}/></span>
        <div>
          <h2>{t('navigation:bookshelf')}</h2>
          <small>{query.trim() || form ? t('dashboard:filteredCount', {count: filtered.length, total: books.length})
            : books.length + ' ' + t('dashboard:worksUnit')}</small>
        </div>
      </div>
      <div className="library-search-field">
        <Search size={15} aria-hidden="true"/>
        <input aria-label={t('dashboard:searchNovels')} placeholder={t('dashboard:searchPlaceholder')}
          value={query} onChange={event => onQuery(event.target.value)}/>
      </div>
      <select aria-label={t('dashboard:filterForm')} value={form} onChange={event => onForm(event.target.value)}>
        <option value="">{t('dashboard:allWorks')}</option>
        {Object.entries(formNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
      <button onClick={onRefresh}>{t('common:refresh')}</button>
    </div>
    {catalog()}
    {books.length > 0 && !filtered.length && <section className="library-no-results" role="status">
      <Search size={27}/><h2>{t('dashboard:noMatchingBooks')}</h2><p>{t('dashboard:noMatchingBooksHelp')}</p>
      <button onClick={() => { onQuery(''); onForm(''); }}>{t('dashboard:clearFilters')}</button>
    </section>}
  </>;
}
