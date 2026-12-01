import {useEffect,useRef,useState} from 'react';
import {api} from './api';
import {StudioDialog} from './studio-dialog';
import {t,useUiTranslation} from './i18n';
import './ai-center.css';

type D=Record<string,any>;
const text=(key:string,options?:D)=>t('ai:'+key,options);

export function parseModelIds(value:string):string[]{
 const ids=[...new Set(value.split(/[\n\r,;，；]+/).map(id=>id.trim()).filter(Boolean))];
 if(ids.some(id=>id.length>160||/[\s\x00-\x1f]/.test(id)||id.includes('::')))throw new Error(text('invalidModelIds'));
 return ids;
}

/** Add model records to one provider. Existing model settings and credentials stay owned by that provider. */
export function appendProviderModels(provider:D,ids:string[],discovered:D[]=[]):D{
 const models=[...(provider.available_models||[])],existing=new Set(models.map(m=>m.id));
 for(const id of ids){
  if(existing.has(id))continue;
  const configuration=discovered.find(m=>m.id===id)?.configuration||{};
  models.push({display_name:'',protocol:provider.protocol,capabilities:Object.fromEntries(['streaming','structured','tools','vision','reasoning','temperature','top_p'].map(k=>[k,null])),parameters:{temperature:null,top_p:null,max_output_tokens:null,reasoning_effort:null,streaming:true,timeout:120},chat_token_parameter:null,context_length:null,output_limit:null,input_price:null,output_price:null,currency:'USD',...configuration,id});
  existing.add(id);
 }
 if(models.length>2000)throw new Error(text('tooManyModels'));
 return {...provider,available_models:models,default_model:provider.default_model||models[0]?.id||null};
}

export default function ProviderModelsDialog({initialProvider='',onClose,onSaved,onSettings}:{initialProvider?:string;onClose:()=>void;onSaved:(settings:D)=>void;onSettings:()=>void}){
 useUiTranslation('ai');
 const [settings,S]=useState<D|null>(null),[providerId,P]=useState(initialProvider),[manual,M]=useState(''),[discovered,D]=useState<D[]>([]),[picked,K]=useState<string[]>([]),[query,Q]=useState(''),[busy,B]=useState(false),[saving,V]=useState(false),[error,E]=useState(''),[notice,N]=useState('');
 const active=useRef(true),providerNow=useRef(providerId);providerNow.current=providerId;
 useEffect(()=>{active.current=true;void api<D>('/api/ai/settings').then(value=>{if(!active.current)return;S(value);P(id=>value.providers.some((p:D)=>p.provider_id===id)?id:value.providers[0]?.provider_id||'');}).catch(e=>active.current&&E(String(e)));return()=>{active.current=false;};},[]);
 useEffect(()=>{M('');D([]);K([]);Q('');E('');N('');},[providerId]);
 const provider=settings?.providers.find((p:D)=>p.provider_id===providerId),existing=new Set<string>(provider?.available_models.map((m:D)=>m.id)||[]);
 const visible=discovered.filter(m=>!query||[m.id,m.configuration?.display_name].join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase()));
 async function discover(){
  const id=providerId;B(true);E('');N('');
  try{const result=await api<D>('/api/ai/providers/'+encodeURIComponent(id)+'/models',{},'POST');if(!active.current||providerNow.current!==id)return;D(result.models||[]);N(result.status==='MODELS_OK'?text('modelListReady',{count:result.models.length}):result.message||text('manualModelsFallback'));}
  catch(e){if(active.current&&providerNow.current===id)E(String(e));}finally{if(active.current)B(false);}
 }
 async function save(){
  E('');V(true);
  try{
   const ids=[...new Set([...picked,...parseModelIds(manual)])];
   if(!ids.length)throw new Error(text('chooseModelsFirst'));
   // Re-read before merging so another settings view cannot lose its recent models or parameters.
   const latest=await api<D>('/api/ai/settings'),current=latest.providers.find((p:D)=>p.provider_id===providerId);
   if(!current)throw new Error(text('providerRemoved'));
   const updated=appendProviderModels(current,ids,discovered);
   if(updated.available_models.length===current.available_models.length){N(text('modelsAlreadyAdded'));return;}
   const {credential_status,agent_status,...payload}=updated;
   const saved=await api<D>('/api/ai/providers',payload,'PUT');
   window.dispatchEvent(new Event('ai-settings-changed'));
   onSaved(saved);onClose();
  }catch(e){if(active.current)E(String(e));}finally{if(active.current)V(false);}
 }
 return <StudioDialog title={text('manageConversationModels')} onClose={()=>{if(!saving)onClose();}} className="provider-model-dialog">
  <p className="provider-model-help">{text('oneKeyManyModels')}</p>
  {!settings?<p role="status">{error||text('loadingProviders')}</p>:!settings.providers.length?<div className="provider-model-empty"><p>{text('addProviderFirst')}</p><button onClick={()=>{onClose();onSettings();}}>{text('openApiSettings')}</button></div>:<>
   <label>{text('modelProvider')}<select aria-label={text('modelProvider')} value={providerId} disabled={saving||busy} onChange={e=>P(e.target.value)}>{settings.providers.map((p:D)=><option key={p.provider_id} value={p.provider_id}>{p.display_name}{p.enabled?'':' · '+text('providerDisabled')}</option>)}</select></label>
   {provider&&<p className="muted">{provider.credential_status?.configured?text('sharedKeyConfigured'):text('sharedKeyMissing')} · {text('configuredModelCount',{count:provider.available_models.length})}</p>}
   <div className="provider-model-actions"><button disabled={!provider||busy||saving} onClick={()=>void discover()}>{text(busy?'readingModelList':'readProviderModels')}</button><button disabled={saving} onClick={()=>{onClose();onSettings();}}>{text('openApiSettings')}</button></div>
   <small>{text('modelListNotEntitlement')}</small>
   {notice&&<p role="status">{notice}</p>}
   {discovered.length>0&&<section className="provider-model-results"><label>{text('filterModelList')}<input type="search" aria-label={text('filterModelList')} value={query} onChange={e=>Q(e.target.value)}/></label><div className="provider-model-actions"><button disabled={saving} onClick={()=>K(ids=>[...new Set([...ids,...visible.filter(m=>!existing.has(m.id)).map(m=>m.id)])])}>{text('selectVisibleModels')}</button><button disabled={saving} onClick={()=>K([])}>{text('clearModelSelection')}</button><span>{text('selectedModelCount',{count:picked.length})}</span></div><div className="provider-model-list">{visible.map(m=><label key={m.id}><input type="checkbox" disabled={saving||existing.has(m.id)} checked={existing.has(m.id)||picked.includes(m.id)} onChange={e=>K(ids=>e.target.checked?[...ids,m.id]:ids.filter(id=>id!==m.id))}/><span>{m.configuration?.display_name||m.id}<small>{m.id}{existing.has(m.id)?' · '+text('modelAlreadyAdded'):''}</small></span></label>)}{!visible.length&&<p>{text('noMatchingModels')}</p>}</div></section>}
   <label>{text('batchModelIds')}<textarea aria-label={text('batchModelIds')} rows={4} maxLength={20000} value={manual} disabled={saving} onChange={e=>M(e.target.value)} placeholder={text('batchModelIdsPlaceholder')}/></label>
   <small>{text('batchModelIdsHelp')}</small>
   {error&&<p role="alert" className="studio-alert">{error}</p>}
   <div className="provider-model-actions"><button className="primary" disabled={saving||busy||!provider||!picked.length&&!manual.trim()} onClick={()=>void save()}>{text(saving?'savingModels':'addSelectedModels')}</button><button disabled={saving} onClick={onClose}>{text('closeModelManager')}</button></div>
  </>}
 </StudioDialog>;
}
