import {lazy, Suspense, useEffect, useState} from 'react';
import {t, useUiTranslation} from './i18n';
import {api, type Content} from './api';
import {base, ErrorNote, Empty, imageUrl, type Data} from './library-shared';
import {EntityReferences} from './knowledge-center';
import type {ChapterIndex, Volume} from './chapter-index';
import type {DeskTab} from './desk-tabs';
import type {Bookmark} from './bookmarks';
import type {PassageActions} from './note-page';
import {normalized} from './manuscript-text';
import {PinnedManuscript} from './pinned-manuscript';

const WritingReference = lazy(() => import('./writing-reference').then(m => ({default:m.WritingReference})));
const DocumentReader = lazy(() => import('./reference-library').then(m => ({default:m.DocumentReader})));

type Props = {
  project: string;
  index: ChapterIndex;
  volumes?: Volume[];
  liveDocument?: Content | null;
  bookmark?: Bookmark;
  passages: PassageActions;
  liveText?: string;
  tab: DeskTab;
  theme: 'light' | 'dark';
  onClose: () => void;
  onOpen: (n: Data) => void;
};
type Details = Pick<Props, 'project' | 'tab' | 'onClose' | 'onOpen'>;

export function PinnedReference({project, passages, index, volumes, tab, theme, onClose, onOpen, liveDocument, liveText, bookmark}: Props) {
  useUiTranslation(['editor','interaction']);
  const manuscript = tab.page === 'write' && tab.path;
  const mirror = liveDocument && liveDocument.path === tab.path ? liveText ?? liveDocument.content : undefined;
  return <aside className={'pinned-reference' + (manuscript ? ' is-manuscript' : '')}>
    <header>
      <strong title={tab.title}>◆ {tab.title}</strong>
      <button type="button" onClick={onClose}>{t('editor:collapseSplit')}</button>
    </header>
    <small>{t('editor:pinnedReferenceWriterNotice')}</small>
    {manuscript ?
      <PinnedManuscript project={project} path={manuscript} liveText={mirror} theme={theme}
        bookmark={bookmark} liveRevision={bookmark && liveDocument && mirror === normalized(liveDocument) ? liveDocument.etag : undefined}
        onOpen={() => onOpen({type:'chapter', path:manuscript})}/> :
      tab.page === 'card' ?
        <Suspense fallback={<p>{t('editor:openingChapterPlan')}</p>}>
          <WritingReference project={project} passages={passages} index={index} volumes={volumes} chapterId={tab.target} path={tab.path} currentText=""
            onClose={onClose} tabRequest={{tab:'chapter',request:1}}/>
        </Suspense> :
        <ReferenceDetails key={JSON.stringify([project,tab.key,tab.target,tab.entityType])}
          project={project} tab={tab} onOpen={onOpen} onClose={onClose}/>}
  </aside>;
}

type Reference = {entity?: Data; scope?: string};

// A reference from the shared library must be explicitly enabled for this project.
async function loadReference(project: string, tab: DeskTab): Promise<Reference> {
  const {page, target} = tab;
  if (!target) return {};
  const refs = '/api/references/' + project;
  if (page === 'gallery') {
    const item = await api<Data>(base(project) + '/assets/' + target);
    return {entity:{...item, type:'asset'}};
  }
  if (target.startsWith('profile:')) {
    const id = target.slice(8);
    let profile: Data;
    try {
      profile = await api<Data>(refs + '/profiles/' + id);
    } catch {
      const enabled = await api<Data>(refs + '/enabled');
      profile = enabled.profiles.find((v:Data) => v.id === id);
      if (!profile) throw new Error('文风档案未明确关联当前作品');
    }
    return {entity:{...profile, type:'profile', name:profile.title}};
  }
  if (page === 'references' || page === 'styles') {
    try {
      await api<Data>(refs + '/documents/' + target);
      return {scope:project};
    } catch {
      const enabled = await api<Data>(refs + '/enabled');
      const doc = enabled.documents.find((d:Data) => d.id === target);
      if (!doc || doc.source_scope !== 'public') throw new Error('文献未明确关联当前作品');
      return {scope:'public'};
    }
  }
  if (page === 'characters') {
    return {entity:await api<Data>(base(project) + '/characters/' + target)};
  }
  const type = tab.entityType || (page === 'timeline' ? 'event' : 'entity');
  const result = await api<Data>(base(project) + '/knowledge/entity?type=' + type + '&id=' + encodeURIComponent(target));
  return {entity:result.entity};
}

function ReferenceDetails({project, tab, onClose, onOpen}: Details) {
  const [reference, setReference] = useState<Reference>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void loadReference(project,tab).then(value => { if (active) setReference(value); })
      .catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [project,tab.key,tab.page,tab.target,tab.entityType]);
  if (error) return <ErrorNote text={error}/>;
  const loading = <p>{t('editor:openingReferenceMaterials')}</p>;
  if (!reference) return loading;
  const {entity, scope} = reference;
  if (scope && tab.target) return <Suspense fallback={loading}>
    <DocumentReader scope={scope} project={project} embedded id={tab.target} onClose={onClose}/>
  </Suspense>;
  if (!entity) return <Empty text="从标签操作选择正文、人物、设定、事件或文献，可固定到右侧。其他页面请使用案头参考。"/>;
  if (entity.type === 'asset') return <>
    <img style={{maxWidth:'100%',objectFit:'contain'}} src={imageUrl(project,entity.id)} alt={entity.name}/>
    <p>{entity.notes}</p>
  </>;
  if (entity.type === 'profile') return <>
    <h2>{entity.name}</h2>
    <p>{t('editor:confirmedStyleReferenceWriterNotice')}</p>
    {entity.directives?.map((text:string,i:number) => <p key={i}>{text}</p>)}
  </>;
  const target = {type:entity.canonical ? 'character' : entity.type || 'entity', id:entity.canonical?.id || entity.id};
  const knowledge: Record<string,string> = {knows:'知道',suspects:'怀疑',false_beliefs:'错误认知',does_not_know:'明确不知道'};
  return <>
    <h2>{entity.canonical?.name || entity.name}</h2>
    <p>{entity.canonical?.identity?.summary || entity.summary}</p>
    <p>{entity.canonical?.identity?.occupation || entity.identity}</p>
    {entity.canonical && <>
      <p>{entity.canonical.personality?.core_traits?.join('、')}</p>
      <details><summary>{t('editor:currentCharacterStateAuthorView')}</summary>
        {(entity.runtime?.writer_view || []).map((v:Data,i:number) => <p key={i}>{v.text}</p>)}
      </details>
      <details><summary>{t('editor:currentKnowledgeHistoryHint')}</summary>
        {Object.entries(entity.knowledge || {}).map(([k,v]) => <div key={k}>
          <strong>{knowledge[k]}</strong>
          {(v as Data[]).map((x:Data) => <p key={x.id}>{x.text}</p>)}
        </div>)}
      </details>
    </>}
    <EntityReferences project={project} target={target} onOpen={onOpen}/>
    <button type="button" onClick={() => onOpen(target)}>{t('editor:openFullDetails')}</button>
  </>;
}
