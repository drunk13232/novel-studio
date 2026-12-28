import {t as translateUI,useUiTranslation} from './i18n';
import {useEffect,useState} from 'react';
import {chapterNumber, type Chapter, type Volume} from './chapter-index';
import {chineseChapterNumber as chinese} from './navigation-query';
import {indexCommands} from './command-groups';
import {Command} from 'cmdk';
import * as Dialog from '@radix-ui/react-dialog';
import {Search} from 'lucide-react';
import {ListActions} from './object-actions';
import type {DeskTab} from './desk-tabs';
import {studioToolsFor} from './studio-navigation';
import {api} from './api';
import {useDialogFocusReturn} from './studio-dialog';
type Row = {
  id: string;
  label: string;
  group: string;
  keywords?: string[];
  disabled?: boolean;
  run: () => void;
  side?: DeskTab;
};
const knowledgeGroups: Record<string, string> = {
  event: '事件', clue: '伏笔', location: '地点', faction: '势力',
  item: '道具', term: '术语', chapter: '关联章节', asset: '图片',
};
type Entity = {id: string; type: string; name: string; summary?: string};
type Reference = {id: string; name?: string; title?: string; author?: string; metadata?: {title?: string; author?: string}};
type LibraryResponse = {documents?: Reference[]; profiles?: Reference[]};
type PaletteReference = Reference & {kind: 'reference' | 'style'; profile?: boolean};

type CommandProps = {
  project: string | null;
  books: {id: string; title: string; genre?: string; writing?: {form?: string}}[];
  chapters: Chapter[];
  volumes?: Volume[];
  localActions?: Omit<Row, 'group'>[];
  onSideReference: (tab: DeskTab) => void;
  onNewNovel: () => void;
  onImport: () => void;
  onKnowledge: (target: {type: string; id: string}) => void;
  onClose: () => void;
  onNavigate: (page: string) => void;
  onBook: (id: string) => void;
  onChapter: (path: string) => void;
  onCharacter: (id: string) => void;
  onEntity: (id: string) => void;
  onReference: (kind: 'reference' | 'style', id: string, profile?: boolean) => void;
  onSettings: () => void;
  onContinue: () => void;
  onNewChapter: () => void;
  onNewCharacter: () => void;
  onBackup: () => void;
};

function libraryRows(data: LibraryResponse, kind: PaletteReference['kind']): PaletteReference[] {
  const rows: PaletteReference[] = (data.documents || []).map(doc => ({
    ...doc, kind, title: doc.metadata?.title || doc.title, author: doc.metadata?.author,
  }));
  for (const profile of data.profiles || []) rows.push({...profile, kind: 'style', profile: true});
  return rows;
}

// Each project gets a fresh palette. One unavailable source must not hide the others.
function useCommandSources(project: string | null) {
  const [sources, setSources] = useState<{
    references: PaletteReference[]; entities: Entity[]; knowledge: Entity[]; incomplete: boolean;
  }>({references: [], entities: [], knowledge: [], incomplete: false});
  useEffect(() => {
    let active = true;
    const library = '/api/references/' + (project || 'public');
    const base = '/api/projects/' + project;
    void Promise.allSettled([
      api<LibraryResponse>(library + '?kind=reference'),
      api<LibraryResponse>(library + '?kind=style'),
      project ? api<{targets: Entity[]}>(base + '/bible') : null,
      project ? api<{entities: Entity[]}>(base + '/knowledge') : null,
    ]).then(results => {
      if (!active) return;
      const [references, styles, bible, knowledge] = results;
      setSources({
        references: [
          ...(references.status === 'fulfilled' ? libraryRows(references.value, 'reference') : []),
          ...(styles.status === 'fulfilled' ? libraryRows(styles.value, 'style') : []),
        ],
        entities: bible.status === 'fulfilled' ? bible.value?.targets || [] : [],
        knowledge: knowledge.status === 'fulfilled' ? knowledge.value?.entities || [] : [],
        incomplete: results.some(result => result.status === 'rejected'),
      });
    });
    return () => { active = false; };
  }, [project]);
  return sources;
}

export function CommandPalette({
  project, books, chapters, volumes = [], localActions = [], onSideReference, onNewNovel, onImport, onClose,
  onNavigate, onBook, onChapter, onCharacter, onEntity, onReference, onSettings, onContinue,
  onNewChapter, onNewCharacter, onBackup, onKnowledge,
}: CommandProps) {
 useUiTranslation(['creative','experiments','navigation','editor','interaction']);
 const focusReturn=useDialogFocusReturn();

 const recentKey='novel-studio:recent-commands:'+(project||'home');
 const [recent, setRecent] = useState<string[]>(() => {
   try {
     const stored: unknown = JSON.parse(localStorage.getItem(recentKey) || '[]');
     return Array.isArray(stored) ? stored.filter(id => typeof id === 'string').slice(0, 8) : [];
   } catch { return []; }
 });
 const {references, entities, knowledge, incomplete} = useCommandSources(project);
 const volumeNames = new Map(volumes.map(v => [v.id,{
   label:translateUI('navigation:volumeLabel',{number:v.number}), number:v.number, title:v.title,
 }]));
 const error = incomplete ? translateUI('navigation:someIndexesTemporarilyUnavailable') : '';
 const routes = project
   ? studioToolsFor(books.find(book => book.id === project)?.writing?.form || 'novel')
       .filter(tool => tool.id !== 'import')
   : [];
 const rows: Row[] = [
   ...localActions.map(row => ({...row, group: '常用操作'})),
   {id: 'new-novel', label: translateUI('navigation:commandNewNovel'), group: '常用操作', run: onNewNovel},
   ...(project ? [{id: 'import-manuscript', label: translateUI('navigation:commandImport'), group: '常用操作', run: onImport}] : []),
   {id: 'continue', label: translateUI('navigation:commandContinue'), group: '常用操作', run: onContinue},
   {id: 'settings', label: translateUI('navigation:commandSettings'), group: '常用操作', run: onSettings},
   ...(project ? [
     {id: 'new-chapter', label: translateUI('navigation:commandNewChapter'), group: '常用操作', run: onNewChapter},
     {id: 'new-character', label: translateUI('navigation:commandNewCharacter'), group: '常用操作', run: onNewCharacter},
     {id: 'backup', label: translateUI('navigation:commandBackup'), group: '常用操作', run: onBackup},
   ] : []),
   ...routes.map(tool => ({
     id: 'page:' + tool.id, label: tool.label, group: '常用操作', run: () => onNavigate(tool.id),
   })),
   ...books.map(book => ({
     id: 'book:' + book.id, label: book.title, group: '小说', keywords: [book.genre || ''], run: () => onBook(book.id),
   })),
   ...chapters.filter((chapter): chapter is Chapter & {path: string} => !!chapter.path).map((chapter): Row => {
     const {path, title, number} = chapter;
     const story = path.startsWith('chapters/story/');
     const display = chapterNumber(chapter);
     const volume = !story && volumeNames.get(chapter.volume_id);
     const keywords = story ? ['单篇', '短篇'] : [`第${display}章`, `第${chinese(display)}章`];
     if (!story && number !== display) keywords.push(`第${number}章`, `第${chinese(number)}章`);
     if (volume) keywords.push(volume.title, volume.number + '/' + display, `第${chinese(volume.number)}卷`);
     const label = story ? translateUI('navigation:standaloneManuscript') :
       translateUI('navigation:chapterLabel', {number:display});
     const prefix = volume && volumes.length > 1 ? volume.label + ' · ' : '';
     return {
       id: 'chapter:' + path, group: '正文', keywords,
       label: prefix + label + ' · ' + title,
       run: () => onChapter(path),
       side: {key: 'write:' + path, page: 'write', path, title},
     };
   }),
   ...entities.filter(entity => ['character', 'location', 'faction', 'world', 'entity'].includes(entity.type)
     || entity.id?.startsWith('entity_')).map((entity): Row => {
     const {id, name, type} = entity;
     const character = type === 'character';
     return {
       id: 'entity:' + id, label: name, group: character ? '人物' : '世界 / 地点 / 势力',
       run: () => character ? onCharacter(id) : onEntity(id),
       side: {key: type + ':' + id, page: character ? 'characters' : 'world', target: id, entityType: type, title: name},
     };
   }),
   ...knowledge.filter(item => Object.hasOwn(knowledgeGroups, item.type)).map(item => ({
     id: 'knowledge:' + item.type + ':' + item.id, label: item.name,
     group: knowledgeGroups[item.type], keywords: item.summary ? [item.summary] : [], run: () => onKnowledge(item),
   })),
   ...references.map((ref): Row => {
     const {kind, id, title, name, author, profile} = ref;
     const key = 'ref:' + kind + ':' + id;
     return {
       id: key, label: title || name || '未命名资料', group: kind === 'style' ? '文风' : '文献',
       keywords: [author || ''], run: () => onReference(kind, id, !!profile),
       side: {key, page: kind === 'style' ? 'styles' : 'references', target: (profile ? 'profile:' : '') + id, title: title || name || '未命名资料'},
     };
   }),
 ];
 const {groups, byId} = indexCommands(rows, recent);

 function option(row: Row) {
   return <Command.Item key={row.id} data-command-key={project && row.side ? row.id : undefined}
     disabled={row.disabled} value={row.id + ' ' + row.label}
     keywords={row.keywords} onSelect={() => select(row)}>
     <span>{row.label}</span><small>{commandGroupLabel(row.group)}</small>
   </Command.Item>;
 }

 function actionsFor(id: string) {
   const row = byId.get(id);
   if (!project || !row?.side) return;
   const tab = row.side;
   return {label: row.label, actions: [
     {id: 'open', label: translateUI('interaction:openDocument'), run: () => select(row)},
     {id: 'side', label: translateUI('editor:openRight'), run: () => { onClose(); onSideReference(tab); }},
   ]};
 }

 function select(row: Row) {
   if (row.disabled) return;
   const next = [row.id, ...recent.filter(id => id !== row.id)].slice(0, 8);
   setRecent(next);
   try { localStorage.setItem(recentKey, JSON.stringify(next)); } catch {}
   onClose();
   row.run();
 }

 return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
   <Dialog.Portal container={document.querySelector('.studio') as HTMLElement}>
     <Dialog.Overlay className="studio-overlay"/>
     <Dialog.Content className="studio-dialog night-dialog command-dialog" aria-describedby="command-help" {...focusReturn}>
       <Dialog.Title className="sr-only">{translateUI('navigation:globalQuickActions')}</Dialog.Title>
       <Command label={translateUI('navigation:globalQuickActions')} loop>
         <div className="command-input">
           <Search size={19}/>
           <Command.Input placeholder={translateUI('navigation:searchContentOrActions')}/>
           <Dialog.Close asChild><button aria-label={translateUI('navigation:closeQuickActions')}>Esc</button></Dialog.Close>
         </div>
         <ListActions attribute="data-command-key" resolve={actionsFor}>
           <Command.List>
             <Command.Empty>{translateUI('navigation:noMatchingContentHelp')}</Command.Empty>
             {Array.from(groups, ([group, items]) =>
               <Command.Group heading={commandGroupLabel(group)} key={group}>{items.map(option)}</Command.Group>
             )}
           </Command.List>
         </ListActions>
         <p id="command-help" className="command-help">
           {translateUI('navigation:quickActionsKeyboardHelp')} · {translateUI('interaction:commandSideHelp')}
           {error ? ' · ' + error : ''}
         </p>
       </Command>
     </Dialog.Content>
   </Dialog.Portal>
 </Dialog.Root>;
}

const groupLabels: Record<string, string> = {
  "最近使用": "navigation:groupRecent",
  "常用操作": "navigation:groupActions",
  "小说": "navigation:groupNovels",
  "正文": "navigation:groupManuscripts",
  "人物": "navigation:groupCharacters",
  "世界 / 地点 / 势力": "navigation:groupWorld",
  "事件": "navigation:groupEvents",
  "伏笔": "navigation:groupClues",
  "地点": "navigation:groupLocations",
  "势力": "navigation:groupFactions",
  "道具": "navigation:groupItems",
  "术语": "navigation:groupTerms",
  "关联章节": "navigation:groupChapters",
  "图片": "navigation:groupImages",
  "文风": "navigation:groupStyles",
  "文献": "navigation:groupReferences"
};

function commandGroupLabel(value: string) {
  return groupLabels[value] ? translateUI(groupLabels[value]) : value;
}
