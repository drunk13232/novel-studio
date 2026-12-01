import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from './api';
import {StudioDialog} from './studio-dialog';
import {saveJSON,useUnsavedChanges} from './library-shared';
import {t,useUiTranslation} from './i18n';
import './writing-knowledge.css';

const base='/api/studio/writing-knowledge';
type Progress={schemaVersion:1;saved:string[];read:string[];notes:Record<string,string>};
type Status={available:boolean;reason?:string;source_path?:string;articles?:number;sources?:number;days?:number;latest_date?:string;revision?:string};
type Writes={etag:string;latest:Progress|null;version:number;saved:number;running:Promise<void>|null;failed:boolean};
const fresh=():Writes=>({etag:'',latest:null,version:0,saved:0,running:null,failed:false});
const message=(error:unknown)=>String((error as {technicalDetail?:string})?.technicalDetail||error).replace(/^Error: /,'');

export default function WritingKnowledge({onClose}:{onClose:()=>void}){
 useUiTranslation(['knowledge','common']);
 const frame=useRef<HTMLIFrameElement>(null),writes=useRef<Writes>(fresh()),alive=useRef(true),loadId=useRef(0);
 const [status,setStatus]=useState<Status|null>(null),[generation,setGeneration]=useState(0),[ready,setReady]=useState(false);
 const [error,setError]=useState(''),[saveError,setSaveError]=useState(''),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[savedOnce,setSavedOnce]=useState(false);
 useUnsavedChanges(dirty,t('knowledge:publicUnsaved'));

 const flush=useCallback(():Promise<void>=>{
  const queue=writes.current;
  if(queue.running)return queue.running;
  if(queue.saved===queue.version)return Promise.resolve();
  queue.failed=false;setBusy(true);setSaveError('');
  const operation=(async()=>{
   try{
    while(queue.saved<queue.version){
     const version=queue.version,progress=queue.latest;
     const receipt=await api<{etag:string}>(base+'/progress',{etag:queue.etag,progress},'PUT');
     queue.etag=receipt.etag;queue.saved=version;
    }
    if(alive.current)setSavedOnce(true);
   }catch(error){queue.failed=true;if(alive.current)setSaveError(message(error));throw error;}
   finally{queue.running=null;if(alive.current){setBusy(false);setDirty(queue.saved<queue.version);}}
  })();
  queue.running=operation;
  return operation;
 },[]);

 const load=useCallback(async()=>{
  const id=++loadId.current;
  try{
   await flush();
   setError('');
   const next=await api<Status>(base);
   if(!alive.current||id!==loadId.current)return;
   // Check damaged reader files before displaying an unusable embedded page.
   if(next.available)await api(base+'/progress');
   await flush();
   if(!alive.current||id!==loadId.current)return;
   writes.current=fresh();setDirty(false);setSavedOnce(false);setReady(false);setStatus(next);setGeneration(n=>n+1);
  }catch(error){if(alive.current&&id===loadId.current)setError(message(error));}
 },[flush]);

 useEffect(()=>{
  alive.current=true;void load();
  const receive=(event:MessageEvent)=>{
   if(event.source!==frame.current?.contentWindow||event.origin!=='null'||event.data?.channel!=='cijian-reader-v1')return;
   const data=event.data,queue=writes.current;
   if(data.type==='init'&&typeof data.etag==='string'&&!queue.etag){queue.etag=data.etag;return;}
   if(data.type==='ready'){setReady(true);setError('');return;}
   if(data.type==='error'){setError(t('knowledge:publicLoadFailed'));return;}
   if(data.type!=='change'||!queue.etag||!data.progress||data.progress.schemaVersion!==1)return;
   queue.latest=data.progress;queue.version++;setDirty(true);
   if(!queue.failed)void flush().catch(()=>{});
  };
  window.addEventListener('message',receive);
  return()=>{alive.current=false;loadId.current++;window.removeEventListener('message',receive);};
 },[flush,load]);

 useEffect(()=>{
  if(!status?.available||ready)return;
  const timer=window.setTimeout(()=>setError(t('knowledge:publicLoadFailed')),12000);
  return()=>window.clearTimeout(timer);
 },[status,generation,ready]);

 async function close(){
  try{await flush();if(writes.current.saved===writes.current.version)onClose();}catch{/* Keep the frame and its export controls available. */}
 }
 function exportPending(){
  if(writes.current.latest)saveJSON('词间-阅读记录-'+new Date().toISOString().slice(0,10)+'.json',{...writes.current.latest,exportedAt:new Date().toISOString(),title:'词间阅读记录'});
 }

 return <StudioDialog title={t('knowledge:publicTitle')} className="writing-knowledge-dialog" onClose={()=>void close()}>
  <div className="writing-knowledge-toolbar">
   <div className="writing-knowledge-summary"><p>{status?.available?t('knowledge:publicCounts',{articles:status.articles,days:status.days,sources:status.sources}):t('knowledge:publicDescription')}</p>{status?.latest_date&&<small>{t('knowledge:publicLatest',{date:status.latest_date})}</small>}</div>
   <div className="writing-knowledge-actions">
    <span role="status" data-reader-save-state={saveError?'error':dirty?'pending':'saved'}>{saveError?t('knowledge:publicSaveFailed'):dirty?t('knowledge:publicSaving'):savedOnce?t('knowledge:publicSaved'):t('knowledge:publicLocal')}</span>
    <button disabled={busy} onClick={()=>void load()}>{t('knowledge:publicRefresh')}</button>
   </div>
   <details className="writing-knowledge-import"><summary>{t('knowledge:publicMigrationTitle')}</summary><p>{t('knowledge:publicMigrationHelp')}</p></details>
  </div>
  {saveError&&<div className="writing-knowledge-error" role="alert"><span>{saveError}</span><button disabled={busy} onClick={()=>void flush().catch(()=>{})}>{t('knowledge:publicRetrySave')}</button><button onClick={exportPending}>{t('knowledge:publicExportPending')}</button></div>}
  {error&&<div className="writing-knowledge-error" role="alert">{error}<button disabled={busy} onClick={()=>void load()}>{t('common:retry',{defaultValue:'重试'})}</button></div>}
  {!status&&!error&&<p className="writing-knowledge-loading" role="status">{t('knowledge:publicOpening')}</p>}
  {status&&!status.available&&<div className="writing-knowledge-missing"><h3>{t('knowledge:publicUnavailable')}</h3><p>{status.reason}</p><code>{status.source_path}</code><button onClick={()=>void load()}>{t('common:retry',{defaultValue:'重试'})}</button></div>}
  {status?.available&&<div className="writing-knowledge-content" aria-busy={!ready}>{!ready&&!error&&<p className="writing-knowledge-loading" role="status">{t('knowledge:publicOpening')}</p>}<iframe key={generation} ref={frame} title={t('knowledge:publicTitle')} src={base+'/page?v='+generation} sandbox="allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer"/></div>}
 </StudioDialog>;
}
