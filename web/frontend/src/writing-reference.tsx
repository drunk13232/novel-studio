import i18n from './i18n';
import {t as translateUI,useUiTranslation} from './i18n';
import {ChapterKnowledge,type EntityTarget} from './knowledge-center';
import {ReferenceShelf} from './reference-library';
import {useEffect,useState,type PointerEvent} from 'react';
import {useShelfList, type WritingNote} from './shelf-list';
import {useRemote,useUnsavedChanges,unsavedMessage,Data,base,imageUrl,ErrorNote,Empty} from './library-shared';
const tabs=[['knowledge','本章关联'],['chapter','章纲'],['characters','人物'],['world','设定'],['reference','文献'],['style','文风'],['clues','伏笔'],['plotlines','剧情线'],['assets','素材'],['notes','便笺']];
export function WritingReference({project,chapterId,path,currentText,onClose,width=420,tabRequest,recentCharacters=[],onKnowledge,onCharacterUsed,onResize,onWidth}:{onKnowledge?:(target:EntityTarget)=>void;width?:number;tabRequest?:{tab:string;request:number};recentCharacters?:string[];onCharacterUsed?:(id:string)=>void;onResize?:(e:PointerEvent)=>void;onWidth?:(width:number)=>void;project:string;chapterId?:string;path?:string;currentText:string;onClose:()=>void}){
 useUiTranslation(["common","references"]);

 const chars=useRemote<Data[]>(base(project)+'/characters',[]),assets=useRemote<Data>(base(project)+'/assets',{assets:[]}),board=useRemote<Data>(base(project)+'/studio-tools/board',{chapters:[]}),bible=useRemote<Data>(base(project)+'/bible',{entities:[],targets:[],relations:[]});
 const knowledge=useRemote<Data>(base(project)+'/knowledge',{entities:[],labels:{}});
 const [tab,setTab]=useState('chapter'),[id,setId]=useState(''),[entityId,setEntityId]=useState(''),[note,setNote]=useState(''),[navigationHint,setNavigationHint]=useState('');
 const notes=useShelfList<WritingNote>(project,'notes',tab==='notes',path||'');
 const visibleNotes=notes.data?.items.filter(n=>!n.trashed).reverse()||[];
 useEffect(()=>{if(tabRequest)setTab(tabRequest.tab);},[tabRequest?.request]);
 function chooseCharacter(id:string){setId(id);onCharacterUsed?.(id);}
 const recent=recentCharacters.map(id=>chars.value.find(x=>x.canonical.id===id)).filter((x):x is Data=>!!x);
 useUnsavedChanges(!!note.trim(),translateUI('references:sidebarWritingNotes'));
 const card=board.value.chapters.find((x:Data)=>x.id===chapterId),character=chars.value.find(x=>x.canonical.id===id),entity=bible.value.entities.find((x:Data)=>x.id===entityId);
 const names=Object.fromEntries([...bible.value.targets,...chars.value.map(x=>({id:x.canonical.id,name:x.canonical.name}))].map((x:Data)=>[x.id,x.name]));
 const roster=chars.value.filter(x=>card?.characters?.includes(x.canonical.id)||card?.pov?.character===x.canonical.id);
 const related=bible.value.relations.filter((r:Data)=>(r.source_id===chapterId||r.target_id===chapterId)&&r.source_type!=='character'&&r.target_type!=='character');
 const images=assets.value.assets.filter((x:Data)=>x.links.some((l:Data)=>(l.type==='chapter'&&l.id===chapterId)||(l.type==='character'&&l.id===id)));
 async function saveNote(){
  if(note.trim()&&await notes.change({text:note,path:path||'',character:id}))setNote('');
 }
 return <aside className="writing-reference" style={{width}}><div role="separator" aria-label={translateUI("references:adjustDeskReferenceWidth")} aria-orientation="vertical" tabIndex={0} className="reference-resizer" onPointerDown={onResize} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();onWidth?.(Math.min(640,Math.max(320,width+(e.key==='ArrowLeft'?20:-20))));}}}/><div className="v12-heading"><h3>{translateUI("references:deskReference")}</h3><button onClick={onClose} disabled={!!note.trim()} title={note.trim()?'先保存或清空便笺':'收起参考侧栏'}>{translateUI("common:collapse")}</button></div><div className="reference-tabs" role="tablist" aria-label={translateUI("references:writingReferenceCategory")}>{tabs.map(([key,label])=><button role="tab" aria-selected={tab===key} key={key} className={tab===key?'active':''} onClick={()=>{if(unsavedMessage().includes('文献摘录或元数据')){setNavigationHint('先保存或清空文献摘录与编辑，再切换参考类别。');return;}setNavigationHint('');setTab(key);}}>{label}</button>)}</div><ErrorNote text={navigationHint||chars.error||assets.error||board.error||bible.error||notes.error}/>
 {tab==='knowledge'&&<section className="reference-section"><ChapterKnowledge project={project} chapterId={chapterId} onSelect={target=>onKnowledge?.(target)}/></section>}
 {tab==='chapter'&&<section className="reference-section">{card?<><small>{translateUI("references:chapterPlanFactStatusNotice")}</small><h3>{card.title}</h3><dl>{[['POV',names[card.pov?.character]||'未指定'],['地点',names[card.location]||'未指定'],['本章目标',card.chapter_goal||card.purpose],['冲突',card.conflict]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value||'尚未规划'}</dd></div>)}</dl>{card.scenes?.map((s:Data,i:number)=><details key={s.id}><summary>{translateUI("references:referenceSceneLabel")}{i+1} · {names[s.location]||'未指定地点'}</summary><p>{translateUI("references:sceneGoalPrefix")}{s.purpose||'未规划'}</p><p>{translateUI("references:sceneConflictPrefix")}{s.conflict||'未规划'}</p></details>)}</>:chapterId?.startsWith('story_')?<StoryConceptReference project={project}/>:<Empty text="当前章节尚未关联 Chapter Card。"/>}</section>}
 {tab==='characters'&&<section className="reference-section"><small>{translateUI("references:plannedCharactersAppearanceNotice")}</small><div className="reference-chips">{roster.map(x=><button key={x.canonical.id} onClick={()=>chooseCharacter(x.canonical.id)}>{x.canonical.name}</button>)}</div>{recent.length>0&&<><small>{translateUI("references:recentlyUsed")}</small><div className="reference-chips">{recent.map(x=><button key={x.canonical.id} onClick={()=>chooseCharacter(x.canonical.id)}>{x.canonical.name}</button>)}</div></>}<label>{translateUI("references:characterQuickReference")}<select value={id} onChange={e=>chooseCharacter(e.target.value)}><option value="">{translateUI("references:selectCharacter")}</option>{chars.value.map(x=><option key={x.canonical.id} value={x.canonical.id}>{x.canonical.name}</option>)}</select></label>{character&&<><h3>{character.canonical.name}</h3><p>{character.canonical.identity?.summary}</p><p>{character.canonical.identity?.occupation}</p><p>{character.canonical.personality?.core_traits?.join('、')}</p><p>{character.canonical.speech?.tone}</p><small>{translateUI("references:publicCharacterSummaryPrivacyHelp")}</small></>}{images.map((x:Data)=><figure key={x.id}><img src={imageUrl(project,x.id,true)} alt={x.name}/><figcaption>{x.name}</figcaption></figure>)}</section>}
 {tab==='world'&&<section className="reference-section"><div className="reference-chips">{related.map((r:Data)=>{const target=r.source_id===chapterId?r.target_id:r.source_id;return bible.value.entities.some((x:Data)=>x.id===target)?<button key={r.id} onClick={()=>setEntityId(target)}>{names[target]}</button>:null;})}</div><label>{translateUI("references:locationsAndSettings")}<select value={entityId} onChange={e=>setEntityId(e.target.value)}><option value="">{translateUI("references:selectSetting")}</option>{bible.value.entities.map((x:Data)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>{entity?<><h3>{entity.name}</h3><p>{entity.summary||'尚未填写简介'}</p><small>{translateUI("references:authorReferenceContextHelp")}</small></>:<Empty text="从现有设定中选择一项，无需离开正文。"/>}</section>}
 {(tab==='reference'||tab==='style')&&<ReferenceShelf embedded project={project} currentText={currentText} view={tab==='style'?'style':'reference'}/>}
 {['clues','plotlines'].includes(tab)&&<section className="reference-section"><small>{translateUI("references:authorReferenceSourceNotice")}</small>{knowledge.value.entities.filter((n:Data)=>n.type===(tab==='clues'?'clue':'plotline')).map((n:Data)=><article className="reference-note" key={n.id}><button onClick={()=>onKnowledge?.({type:n.type,id:n.id})}>{n.name}</button><p>{n.summary}</p><small>{n.path||'来源未设置'}</small></article>)}</section>}
 {tab==='assets'&&<section className="reference-section">{assets.value.assets.filter((x:Data)=>!x.trashed).map((x:Data)=><figure key={x.id}><img loading="lazy" src={imageUrl(project,x.id,true)} alt={x.name}/><figcaption>{x.name}</figcaption></figure>)}</section>}
 {tab==='notes'&&<section className="reference-section">
  <textarea aria-label={translateUI('references:sidebarWritingNotes')} value={note} maxLength={4000} rows={6}
   disabled={notes.busy} onChange={e=>setNote(e.target.value)} placeholder={translateUI('references:chapterLinkedNotePlaceholder')}/>
  <button className="primary" disabled={!note.trim()||!notes.data||notes.busy} onClick={()=>void saveNote()}>
   {translateUI('references:saveNote')}
  </button>
  {notes.error&&<button disabled={notes.busy} onClick={()=>void notes.refresh()}>{translateUI('common:retry')}</button>}
  {visibleNotes.map(n=><article className="reference-note" key={n.id}>
   <p>{n.text}</p><small>{new Date(n.at).toLocaleString(i18n.language)}</small>
  </article>)}
  {notes.data&&!visibleNotes.length&&<Empty text="这里保存灵感，不会更新故事事实。"/>}
 </section>}
 </aside>;
}

function StoryConceptReference({project}:{project:string}){
 useUiTranslation(["common","references"]);
const r=useRemote<Data>(base(project)+'/writing/card',{value:{fields:{}},labels:{}});return <><small>{translateUI("references:storyConceptAuthorReferenceNotice")}</small><h3>{translateUI("references:individualStoryCard")}</h3>{r.error&&<ErrorNote text={r.error}/>}<dl>{Object.entries(r.value.labels).map(([k,n])=><div key={k}><dt>{String(n)}</dt><dd>{r.value.value.fields[k]||'暂时留白'}</dd></div>)}</dl>{r.value.value.scenes?.map((s:Data,i:number)=><details key={s.id}><summary>{translateUI("references:referenceSceneLabel")}{i+1}</summary><p>{s.beat||s.purpose||'可留白'}</p></details>)}</>;}
