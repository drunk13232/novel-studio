import {t,useUiTranslation} from './i18n';
import {BookOpen,Users,Globe,ScanText,Layers,FileDiff,Search,CheckCircle2,AlertCircle,Clock,MessageSquare,PauseCircle} from 'lucide-react';
type D=Record<string,any>;
export const consoleText=(key:string)=>t('assistant:console'+key);
export function ConsoleStart({context,disabled,onAction,onPrompt,onPermissions}:{context:D;disabled:boolean;onAction:(tool:string,args:D,label:string)=>void;onPrompt:(text:string)=>void;onPermissions:()=>void}){
 useUiTranslation('assistant');
 const chapter=!!context.project&&!!context.path;
 const actions=[
  {icon:BookOpen,key:'Status',tool:'get_project_status',args:{},ready:!!context.project},
  {icon:Users,key:'Characters',tool:'search_characters',args:{query:''},ready:!!context.project},
  {icon:Globe,key:'World',tool:'search_world_bible',args:{query:''},ready:!!context.project},
  {icon:ScanText,key:'Proofread',tool:'start_literary_review',args:{path:context.path,mode:'proofread',engine:'local'},ready:chapter},
  {icon:Layers,key:'Director',tool:'open_writing_tool',args:{tool:'director'},ready:chapter},
  {icon:FileDiff,key:'Candidates',tool:'open_writing_tool',args:{tool:'candidates'},ready:chapter},
 ];
 return <section className="console-start" aria-label={consoleText('QuickTitle')}>
  <h3>{consoleText('QuickTitle')}</h3><p>{consoleText('QuickHelp')}</p>
  <div className="console-action-grid">{actions.map(a=><button key={a.key} aria-label={consoleText(a.key)} disabled={disabled||!a.ready} onClick={()=>onAction(a.tool,a.args,consoleText(a.key))}><a.icon size={19} aria-hidden="true"/><span><strong>{consoleText(a.key)}</strong><small>{consoleText(a.key+'Help')}</small></span></button>)}</div>
  {!context.project&&<p>{consoleText('PickProject')}</p>}
  <details className="console-examples"><summary>{consoleText('AskTitle')}</summary>{['AskReview','AskWorld','AskPlan'].map(k=><button key={k} disabled={disabled} onClick={()=>onPrompt(consoleText(k))}>{consoleText(k)}</button>)}<p>{consoleText('AskHelp')}</p><button onClick={onPermissions}>{consoleText('Permissions')}</button></details>
 </section>;
}
export function ConsoleScope({context,selectionAllowed,manuscriptAllowed,onPermissions,title}:{title?:string;context:D;selectionAllowed:boolean;manuscriptAllowed:boolean;onPermissions:()=>void}){
 useUiTranslation('assistant');
 return <div className="console-scope"><span>{consoleText('Scope')} · {context.project?consoleText('CurrentProject'):consoleText('Bookshelf')}</span><strong title={context.path||''}>{title||context.path||consoleText('NoChapter')}</strong><small>{consoleText(manuscriptAllowed?'ChapterAllowed':'ChapterNotAllowed')} · {context.selection?consoleText(selectionAllowed?'SelectionAllowed':'SelectionNotAllowed'):consoleText('NoSelection')}</small><button onClick={onPermissions}>{consoleText('Permissions')}</button></div>;
}
/** Prose never establishes execution: display only observed task and receipt state. */
export function consoleStatus(s:D,childStatus?:string){
 const execution=s.execution_status,task=childStatus||s.task?.status;
 if(execution==='REJECTED')return 'rejected';
 if(execution==='CANCELLED'||task==='CANCELLED')return 'cancelled';
 if(s.pending?.kind==='confirm'||execution==='WAITING_CONFIRMATION'||task==='WAITING_CONFIRMATION')return 'confirmation';
 if(s.pending?.kind==='frontend')return 'interface';
 if(execution==='PARTIAL_FAILURE'||task==='FAILED')return 'failed';
 if(task==='INTERRUPTED')return 'interrupted';
 if(task==='QUEUED')return 'queued';
 if(task==='RUNNING'||task==='WAITING')return 'running';
 if(task==='SUCCEEDED')return s.steps?.some((r:D)=>r.status==='已完成')?'executed':'reply';
 return 'ready';
}
export function ConsoleResultStatus({session,childStatus,taskOnly=false}:{session:D;childStatus?:string;taskOnly?:boolean}){
 const state=taskOnly&&session.task?.status==='SUCCEEDED'?'taskDone':consoleStatus(session,childStatus),wait=['confirmation','queued','running','interface'].includes(state);
 const Icon=state==='failed'?AlertCircle:wait?Clock:['cancelled','interrupted','rejected'].includes(state)?PauseCircle:state==='executed'?CheckCircle2:MessageSquare;
 return <div className="assistant-source console-result-status" data-task-status={childStatus||session.task?.status||''} data-execution-status={session.execution_status||''} data-state={state}>
  <span className="console-status-badge"><Icon size={14} aria-hidden="true"/>{consoleText('State_'+state)}</span>
  <small>{session.model==='LOCAL_ACTION'?consoleText('LocalAction'):[session.provider,session.model].filter(Boolean).join(' · ')}</small>
 </div>;
}
export function consoleLevel(level:number){return [1,2,3].includes(level)?consoleText('Risk_'+level):'';}
function historyDate(row:D){
 const date=row.at||row.session?.task?.created_at;if(!date)return '';
 const value=new Date(date);
 return Number.isNaN(value.getTime())?'':value.toLocaleString(document.documentElement.lang||undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
}
export function ConsoleHistory({rows,query,loading,hasMore,loadingMore,onQuery,onOpen,onReuse,onMore,onTask}:{rows:D[];query:string;loading:boolean;hasMore:boolean;loadingMore:boolean;onQuery:(v:string)=>void;onOpen:(id:string)=>void;onReuse:(text:string)=>void;onMore:()=>void;onTask:()=>void}){
 useUiTranslation('assistant');
 return <section className="console-history">
  <div className="console-history-search"><label><Search size={16} aria-hidden="true"/><input type="search" aria-label={consoleText('HistorySearch')} placeholder={consoleText('HistorySearch')} maxLength={200} value={query} onChange={e=>onQuery(e.target.value)}/></label><p>{consoleText('HistoryPrivacy')}</p></div>
  {loading?<p role="status" className="console-empty">{consoleText('HistoryLoading')}</p>:rows.length?<div className="console-history-list">
   <small className="console-list-count">{consoleText('HistoryShown')} {rows.length}</small>
   {rows.slice().reverse().map(r=><article className="console-history-row" key={r.id} data-history-id={r.id}>
    <div className="console-history-title"><strong>{r.instruction}</strong><time>{historyDate(r)}</time></div>
    <ConsoleResultStatus session={r.session}/>
    <div className="console-history-actions"><button onClick={()=>onOpen(r.id)}>{consoleText('ViewResult')}</button><button onClick={()=>onReuse(r.instruction)}>{consoleText('Reuse')}</button></div>
   </article>)}
  </div>:<div className="console-empty"><MessageSquare size={28} aria-hidden="true"/><h3>{consoleText(query?'HistoryNoMatch':'HistoryEmpty')}</h3><p>{consoleText(query?'HistoryNoMatchHelp':'HistoryEmptyHelp')}</p><button onClick={query?()=>onQuery(''):onTask}>{consoleText(query?'ClearSearch':'BackToTasks')}</button></div>}
  {hasMore&&!loading&&<button className="console-history-more" disabled={loadingMore} onClick={onMore}>{consoleText(loadingMore?'HistoryLoading':'HistoryMore')}</button>}
 </section>;
}

export function consoleActionTitle(tool:string,fallback:string){return t('assistant:consoleToolTitle_'+tool,{defaultValue:fallback});}
export function consoleResultText(result:D){
 const value=[result.name,result.title,result.status,result.recovery].find(v=>typeof v==='string'&&v);
 if(!value)return consoleText('ReceiptReturned');
 const labels:Record<string,string>={SUCCEEDED:'TaskSucceeded',QUEUED:'State_queued',RUNNING:'State_running',FAILED:'State_failed',CANCELLED:'State_cancelled',INTERRUPTED:'State_interrupted'};
 return labels[value]?consoleText(labels[value]):value;
}
