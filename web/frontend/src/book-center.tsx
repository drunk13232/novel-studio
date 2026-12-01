import {t as translateUI,useUiTranslation} from './i18n';
import {lazy,Suspense,useEffect,useRef,useState} from 'react';
const PrintEdition=lazy(()=>import('./print-edition'));
import {api} from './api';
import {BookOpen,Download,Eye} from 'lucide-react';
const entryTitle=(c:Record<string,any>)=>['story','anthology','paratext'].includes(c.kind)?c.title:'第 '+c.number+' 章 · '+c.title;
const volumeTitle=(c:Record<string,any>)=>(c.volume_title?c.volume_title+' · ':'')+entryTitle(c);
type D=Record<string,any>;
const demo=()=>document.documentElement.dataset.novelDemo==='true';
const initial:D={format:'txt',author:'',description:'',volume:'',chapters:[],versions:{},edition_id:'',first:null,last:null,drafts:false,bom:false,cover:'official',preset:'literary',font:'SimSun',size:12,spacing:10,indent:2,leading:1.8,margin:2.5,page_break:true,toc:true,title_style:'center',directory:'',confirm_warnings:false};

function VersionChoices({rows,form,onChange}:{rows:D[];form:D;onChange:(value:D)=>void}){
 const choices=rows.filter(row=>row.working_versions?.length&&(row.formal_version||row.working_versions.some((version:D)=>version.source==='REVISION')));
 if(!form.drafts||!choices.length)return null;
 return <details className="edition-chapters">
  <summary>{translateUI('export:selectManuscriptVersions')}</summary>
  {choices.map(row=><label key={row.id}>
   {volumeTitle(row)}
   <select value={form.versions[row.id]||''} onChange={event=>{
    const versions={...form.versions};
    if(event.target.value)versions[row.id]=event.target.value;else delete versions[row.id];
    onChange({versions});
   }}>
    <option value="">{translateUI(row.final?'export:currentFormalVersion':'export:defaultManuscriptVersion')}</option>
    {row.working_versions.map((version:D,index:number)=><option key={version.id} value={version.id}>
     {translateUI(version.source==='REVISION'?'export:trialRevisionVersion':'export:trialDraftVersion',{number:index+1})}
    </option>)}
   </select>
  </label>)}
 </details>;
}
function EditionChoice({rows,selected,disabled,onChange}:{
 rows:D[];selected:string;disabled:boolean;onChange:(id:string)=>void;
}){
 if(!rows.length)return null;
 return <label>{translateUI('export:formalEdition')}
  <select value={selected} disabled={disabled} onChange={event=>onChange(event.target.value)}>
   <option value="">{translateUI('export:activeFormalEdition')}</option>
   {rows.map(row=><option key={row.id} value={row.id} disabled={!row.available}>
    {row.available?translateUI('export:archivedEdition_'+row.kind,{revision:row.state_revision,count:row.chapter_count}):translateUI('export:archivedEditionUnavailable')}
   </option>)}
  </select>
  {selected&&<small>{translateUI('export:archivedEditionScope')}</small>}
 </label>;
}

export function BookCenter({project,onOpen}:{project:string;onOpen?:(path:string,location?:Record<string,any>)=>void}){
 useUiTranslation(["export","navigation","projects","settings","print"]);

 const url='/api/projects/'+project+'/book', [catalog,setCatalog]=useState<D|null>(null),[form,setForm]=useState<D>(initial),[range,setRange]=useState('all'),[preview,setPreview]=useState<D|null>(null),[chapter,setChapter]=useState(0),[result,setResult]=useState<D|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[pandoc,setPandoc]=useState('');
 const activeProject=useRef(project);
 activeProject.current=project;
 useEffect(()=>{
  let cancelled=false;
  setCatalog(null);setPreview(null);setResult(null);setError('');setBusy(false);setRange('all');
  void api<D>(url).then(c=>{
   if(cancelled)return;
   setCatalog(c);
   setForm({...initial,toc:c.writing?.form!=='short',description:c.description||'',...c.preferences,directory:c.preferences.directory||c.capabilities.default_directory,edition_id:'',confirm_warnings:false});
   setPandoc(c.capabilities.pandoc_path);
  }).catch(e=>{if(!cancelled)setError(String(e));});
  return()=>{cancelled=true;};
 },[project]);
 function change(delta:D){setForm(f=>({...f,...delta,confirm_warnings:false}));setPreview(null);setResult(null);}
 const names=new Map<string,string>((catalog?.volumes||[]).map((volume:D)=>[volume.id,volume.title]));
 const manuscriptRows=(catalog?.chapters||[]).map((row:D)=>({...row,volume_title:names.get(row.volume)}));
 const scopedRows=manuscriptRows.filter((row:D)=>{
  const position=row.reading_order??row.number;
  if(range==='volume')return row.volume===form.volume;
  if(range==='selected')return form.chapters.includes(row.id);
  if(range==='numbers')return (!form.first||position>=form.first)&&(!form.last||position<=form.last);
  return true;
 });
 const payload=()=>({...form,
  volume:range==='volume'?form.volume:'',chapters:range==='selected'?form.chapters:[],
  first:range==='numbers'?form.first:null,last:range==='numbers'?form.last:null,
  versions:form.drafts&&!form.edition_id?Object.fromEntries(scopedRows.filter((row:D)=>form.versions[row.id]).map((row:D)=>[row.id,form.versions[row.id]])):{}
 });
 async function run(action:string){
  setBusy(true);setError('');
  try{
   if(action==='preview'){
    const [manuscript,updated]=await Promise.all([api<D>(url+'/preview',payload(),'POST'),api<D>(url)]);
    if(activeProject.current!==project)return;
    setCatalog(updated);setPreview(manuscript);setChapter(0);
   }else if(action==='preferences'){
    await api(url+'/preferences',payload(),'PUT');
    if(activeProject.current===project)setResult({message:'导出偏好已保存'});
   }else{
    const exported=await api<D>(url+'/export',{...payload(),snapshot_sha256:preview?.snapshot_sha256},'POST');
    if(activeProject.current===project)setResult(exported);
   }
  }catch(e){if(activeProject.current===project)setError(String(e));}
  finally{if(activeProject.current===project)setBusy(false);}
 }
 async function importCover(file:File){setBusy(true);try{const token=(await api<{request_token:string}>('/api/session')).request_token;const response=await fetch('/api/projects/'+project+'/covers/import?name='+encodeURIComponent(file.name),{method:'POST',headers:{'X-Novel-Request':token,'Content-Type':file.type},body:file});if(!response.ok)throw new Error(await response.text());const a=await response.json();const c=await api<D>(url);setCatalog(c);change({cover:a.id});}catch(e){setError(String(e));}finally{setBusy(false);}}
 if(!catalog)return <p role="status">{error||'正在整理正式章节…'}</p>;
 const unit=catalog.writing?.form==='anthology'?'篇':catalog.writing?.form==='short'?'份稿件':'章';
 const c=preview?.chapters[chapter], formatted=form.format!=='txt';
 return <div className="book-center"><div className="page-title"><p className="overline">MANUSCRIPT & EDITION</p><h1>{translateUI("navigation:publication")}</h1><p>{catalog.title} · {catalog.writing?.form==='short'?translateUI("export:singlePieceText"):catalog.writing?.form==='anthology'?translateUI("export:inContentsOrder"):catalog.writing?.form==='novella'?translateUI("export:completeNovellaManuscript"):translateUI("projects:novel")} · {catalog.chapters.filter((c:D)=>c.status==='FINAL').length} {unit}{translateUI("export:completedCountPrefix")}{catalog.chapters.length} {unit} · {catalog.chapters.reduce((n:number,c:D)=>n+c.han,0).toLocaleString()} {translateUI("export:chineseCharactersOnly")}</p></div>{error&&<p role="alert" className="studio-alert">{error}</p>}<div className="edition-layout"><section className="night-panel edition-options"><h2><BookOpen size={20}/> {translateUI("export:createBook")}</h2><label>{translateUI("export:author")}<input value={form.author} maxLength={100} onChange={e=>change({author:e.target.value})}/></label><label>{translateUI("export:workSynopsis")}<textarea rows={3} maxLength={4000} value={form.description} onChange={e=>change({description:e.target.value})}/></label><EditionChoice rows={catalog.editions||[]} selected={form.edition_id} disabled={busy} onChange={edition_id=>{
  setRange('all');change({edition_id,drafts:false,versions:{},chapters:[],volume:'',first:null,last:null});
 }}/><div className="night-fields"><label>{translateUI("export:format")}<select value={form.format} onChange={e=>change({format:e.target.value})}><option value="txt">TXT · UTF-8</option><option value="pdf" disabled={!catalog.capabilities.pdf_available}>{translateUI("print:format")}</option><option value="docx">{translateUI("export:editableWordFormat")}</option><option value="epub" disabled={!catalog.capabilities.epub_available}>EPUB3{!catalog.capabilities.epub_available?translateUI("export:requiresPandocSuffix"):''}</option></select></label><label>{translateUI("export:scope")}<select value={range} disabled={!!form.edition_id} onChange={e=>{setRange(e.target.value);change({});}}><option value="all">{translateUI("export:exportEntireBook")}</option><option value="volume" disabled={!catalog.volumes.length}>{translateUI("export:specificVolumesOrSections")}</option><option value="numbers" disabled={catalog.writing?.form==='short'}>{translateUI("export:chapterRange")}</option><option value="selected">{translateUI("export:selectedManuscriptsOrPieces")}</option></select></label></div>{range==='volume'&&<label>{translateUI("export:selectedPieceVolume")}<select value={form.volume} onChange={e=>change({volume:e.target.value})}><option value="">{translateUI("export:selectVolume")}</option>{catalog.volumes.map((v:D)=><option key={v.id} value={v.id}>{v.title}</option>)}</select></label>}{range==='numbers'&&<div className="night-fields">{[['first','起始章'],['last','结束章']].map(([key,label])=><label key={key}>{label}<input type="number" min={1} value={form[key]??''} onChange={e=>change({[key]:e.target.value?+e.target.value:null})}/></label>)}</div>}{range==='selected'&&<div className="edition-chapters">{manuscriptRows.map((c:D)=><label className="check" key={c.id}><input type="checkbox" checked={form.chapters.includes(c.id)} onChange={e=>change({chapters:e.target.checked?[...form.chapters,c.id]:form.chapters.filter((id:string)=>id!==c.id)})}/>{volumeTitle(c)} · {({FINAL:'正式稿',DRAFT:'草稿',UNWRITTEN:'未完成',CONFLICT:'正式稿需核对'} as D)[c.status]}</label>)}</div>}<label className="check"><input type="checkbox" checked={form.drafts} disabled={!!form.edition_id} onChange={e=>change({drafts:e.target.checked})}/>{translateUI("export:allowDraftsWithoutFinal")}</label><VersionChoices rows={scopedRows} form={form} onChange={change}/>{form.format==='txt'&&<label className="check"><input type="checkbox" checked={form.bom} onChange={e=>change({bom:e.target.checked})}/>{translateUI("export:utfEightBomCompatibility")}</label>}{formatted&&<><label>{translateUI("export:cover")}<select value={form.cover} onChange={e=>change({cover:e.target.value})}><option value="official">{translateUI("export:useOfficialCover")}</option><option value="none">{translateUI("export:useNoCover")}</option>{(catalog.assets||[]).map((a:D)=><option value={a.id} key={a.id}>{a.name}</option>)}{(catalog.cover_assets||[]).map((a:D)=><option value={'cover:'+a.id} key={a.id}>{a.name}</option>)}</select></label><label className="cover-upload">{translateUI("export:importCoverCopy")}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(e.target.files?.[0])void importCover(e.target.files[0]);e.target.value='';}}/></label><label>{translateUI("export:layoutPreset")}<select value={form.preset} onChange={e=>change({preset:e.target.value,...catalog.capabilities.presets[e.target.value]})}><option value="web">{translateUI("export:standardWebNovelLayout")}</option><option value="literary">{translateUI("export:literaryNovelLayout")}</option><option value="submission">{translateUI("export:simpleSubmissionLayout")}</option></select></label><div className="night-fields"><label>{translateUI("export:font")}<select value={form.font} onChange={e=>change({font:e.target.value})}>{['SimSun','Microsoft YaHei','KaiTi','FangSong'].map(f=><option key={f}>{f}</option>)}</select></label>{[['size','字号（pt）',8,28],['spacing','段落间距（pt）',0,30],['indent','首行缩进（字）',0,4],['leading',translateUI("settings:lineHeight"),1,3]].map(([key,label,min,max])=><label key={key}>{label}<input type="number" min={min} max={max} step={.1} value={form[key]} onChange={e=>change({[key]:+e.target.value})}/></label>)}<label>{translateUI("export:titleStyle")}<select value={form.title_style} onChange={e=>change({title_style:e.target.value})}><option value="center">{translateUI("export:alignCenter")}</option><option value="left">{translateUI("export:alignLeft")}</option></select></label>{['docx','pdf'].includes(form.format)&&<label>{translateUI("export:pageMarginsCentimeters")}<input type="number" min={1} max={5} step={.1} value={form.margin} onChange={e=>change({margin:+e.target.value})}/></label>}</div>{form.format==='docx'&&<label className="check"><input type="checkbox" checked={form.page_break} onChange={e=>change({page_break:e.target.checked})}/>{translateUI("export:chapterPageBreaks")}</label>}</>}<label className="check"><input type="checkbox" checked={form.toc} onChange={e=>change({toc:e.target.checked})}/>{translateUI("export:showTableOfContents")}</label><label>{translateUI("export:outputFolder")}<input value={demo()?'独立演示导出目录':form.directory} readOnly={demo()} onChange={e=>change({directory:e.target.value})}/></label>{window.pywebview&&<button onClick={()=>void window.pywebview?.api.choose_export_directory().then(v=>{if(v.path)change({directory:v.path});}).catch(e=>setError(String(e)))}>{translateUI("export:selectOutputFolder")}</button>}<small>{translateUI("export:exportLocationAndOriginalText")}</small><details><summary>{translateUI("export:epubConversionService")}</summary><p>{catalog.capabilities.pandoc_version||'没有可用 Pandoc；EPUB 已禁用'}</p><label>{translateUI("export:pandocExecutable")}<input value={demo()&&pandoc?'已配置本机 Pandoc':pandoc} readOnly={demo()} onChange={e=>setPandoc(e.target.value)}/></label><button onClick={()=>void api<D>(url+'/service',{pandoc},'PUT').then(cap=>setCatalog({...catalog,capabilities:cap})).catch(e=>setError(String(e)))}>{translateUI("export:checkAndSavePath")}</button><small>{translateUI("export:pandocPortableExecutableHelp")}</small></details>{form.format!=='pdf'&&<div className="edition-actions"><button disabled={busy||range==='selected'&&!form.chapters.length||range==='volume'&&!form.volume} onClick={()=>void run('preview')}><Eye size={16}/> {translateUI("export:previewBook")}</button><button disabled={busy} onClick={()=>void run('preferences')}>{translateUI("export:savePreferences")}</button><button className="primary" disabled={busy||!preview||!!preview.warnings.length&&!form.confirm_warnings} onClick={()=>void run('export')}><Download size={16}/> {translateUI("export:exportNovel")}</button></div>}{form.format==='pdf'&&<p className="muted">{translateUI("print:leftHelp")}</p>}{result&&<div className="studio-notice">{result.message||'书稿已导出'}{result.path&&<p>{demo()?translateUI("export:demoExportDirectorySaved"):result.path}</p>}{result.download_url&&<a href={result.download_url} download>{translateUI("export:downloadExportedFile")}</a>}</div>}</section>{form.format==='pdf'?<Suspense fallback={<p role="status">{translateUI("print:loadingPdf")}</p>}><PrintEdition project={project} selection={payload()} onOpen={onOpen}/></Suspense>:<section className="night-panel edition-preview"><h2>{translateUI("export:bookPreview")}</h2>{!preview?<div className="studio-empty"><p>{translateUI("export:selectRangeToPreviewBook")}</p></div>:<>{preview.warnings.length>0&&<div className="studio-notice"><ul>{preview.warnings.map((w:string)=><li key={w}>{w}</li>)}</ul><label className="check"><input type="checkbox" checked={form.confirm_warnings} onChange={e=>setForm({...form,confirm_warnings:e.target.checked})}/>{translateUI("export:acknowledgeWarningsAndExport")}</label></div>}{preview.cover_url&&<img className="edition-cover" src={preview.cover_url} alt={translateUI("export:bookCover")}/>}<h1>{preview.title}</h1><p>{form.author}</p><p>{form.description}</p><small>{translateUI("export:totalCountPrefix")}{preview.chapters.length} {unit} · {preview.han.toLocaleString()} {translateUI("export:chineseCharacterCountAndPagination")}</small>{form.toc&&<ol className="edition-toc">{preview.chapters.map((c:D,i:number)=><li key={c.id}><button onClick={()=>setChapter(i)}>{c.volume_title?c.volume_title+' · ':''}{entryTitle(c)}</button></li>)}</ol>}{c&&<article className="edition-paper" style={formatted?{fontFamily:form.font,fontSize:form.size+'pt',lineHeight:form.leading}:undefined}><h2 style={{textAlign:form.title_style}}>{c.title}</h2>{c.text.split('\n').filter((s:string)=>s.trim()).map((s:string,i:number)=><p key={i} style={formatted?{textIndent:form.indent+'em',marginBottom:form.spacing+'pt'}:undefined}>{s}</p>)}</article>}</>}</section>}</div></div>;
}
