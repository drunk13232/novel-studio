import {t as translateUI,useUiTranslation} from './i18n';
import type {EntityTarget} from './knowledge-center';
import {useEffect,useRef,useState} from 'react';
import {LiteraryArt} from './literary-art';
import {Annotorious,useAnnotator} from '@annotorious/react';
import {TextAnnotator,TextAnnotationPopup} from '@recogito/react-text-annotator';
import {W3CTextFormat,serializeW3CTextAnnotation,type TextAnnotation} from '@recogito/text-annotator';
import '@recogito/react-text-annotator/react-text-annotator.css';
import {useReadingProgress, type ReaderBindings} from './reading-progress';
import {api} from './api';
import {Data,base} from './library-shared';
import './studio-tools.css';
type Props = ReaderBindings & {onEntity?: (target: EntityTarget) => void};
const kinds=['普通笔记','待修改','情节问题','人物问题','伏笔记录'];
function ReadingContent(props: Props){
 const {project, file, onEntity} = props;
 useUiTranslation(["backup","common","editor"]);

 const [entityAnchors,setEntityAnchors]=useState<Data[]>([]);
 useEffect(()=>{let active=true;void api<Data[]>(base(project)+'/knowledge/anchors?path='+encodeURIComponent(file.path)).then(v=>{if(active)setEntityAnchors(v);}).catch(()=>{});return()=>{active=false;};},[project,file.path,file.etag]);
 const scroll = useRef<HTMLDivElement>(null), prose = useRef<HTMLElement>(null);
 const noteRequest = useRef(0);
 const anno=useAnnotator<any>(),[notes,setNotes]=useState<Data[]>([]),[error,setError]=useState(''),[author,setAuthor]=useState(false),[unresolved,setUnresolved]=useState(false),[trash,setTrash]=useState(false),[editing,setEditing]=useState<Data|null>(null),[comment,setComment]=useState(''),[kind,setKind]=useState(kinds[0]),[tags,setTags]=useState('');
 const url=base(project)+'/studio-tools/annotations',text=file.line_ending==='CRLF'?file.content.replace(/\r\n/g,'\n'):file.content;
 const position = useReadingProgress(props, scroll, prose, text);
 async function load(){
  const id = ++noteRequest.current;
  try {
   const rows = await api<Data[]>(url+'?path='+encodeURIComponent(file.path)+'&author='+author);
   if(id === noteRequest.current){setNotes(rows);setError('');}
  } catch(error) {
   if(id === noteRequest.current)setError(String(error));
  }
 }
 useEffect(()=>{
  setNotes([]);
  void load();
  return ()=>{noteRequest.current++;};
 },[project,file.path,file.etag,author]);
 useEffect(()=>{if(!anno)return;const rows=notes.filter(n=>!n.trashed&&n.located).map(n=>{const a=structuredClone(n.annotation);a.id=n.id;a.body=[{type:'TextualBody',purpose:'commenting',value:n.comment}];for(const target of (Array.isArray(a.target)?a.target:[a.target]))target.selector=target.selector.map((s:Data)=>s.type==='TextPositionSelector'?{...s,start:n.located.start,end:n.located.end}:s);return a;});anno.setAnnotations(rows);},[anno,notes]);
 async function save(annotation:any){try{const old=notes.find(n=>n.id===annotation.id);const native=serializeW3CTextAnnotation(annotation,file.path);await api(url+(old?'/'+old.id:''),{path:file.path,document_revision:file.etag,annotation:native,comment,kind,tags:tags.split(/[,，、]/).filter(Boolean),audience:author?'AUTHOR':'PUBLIC',resolved:old?.resolved||false,trashed:false,etag:old?.etag},old?'PUT':'POST');anno?.cancelSelected();setComment('');setEditing(null);await load();}catch(e){setError(String(e));}}
 async function change(note:Data,delta:Data){try{await api(url+'/'+note.id,{path:file.path,document_revision:note.document_revision,annotation:note.annotation,comment:note.comment,kind:note.kind,tags:note.tags,audience:note.audience,resolved:note.resolved,trashed:note.trashed,etag:note.etag,...delta},'PUT');await load();}catch(e){setError(String(e));}}
 function select(n:Data){setEditing(n);setComment(n.comment);setKind(n.kind);setTags(n.tags.join('、'));if(n.located){anno?.setSelected(n.id);anno?.scrollIntoView(n.id);}}
 const anchoredText=()=>{const output:React.ReactNode[]=[];let at=0;for(const a of entityAnchors.filter(a=>a.located).sort((a,b)=>a.start-b.start)){if(a.start<at)continue;output.push(text.slice(at,a.start));output.push(<span className="entity-mention" role="button" tabIndex={0} key={a.id} onClick={()=>onEntity?.({type:a.target_type,id:a.target_id})} onKeyDown={e=>{if(e.key==='Enter')onEntity?.({type:a.target_type,id:a.target_id});}} title={translateUI("editor:viewLinkedMaterials")}>{text.slice(a.start,a.end)}</span>);at=a.end;}output.push(text.slice(at));return output;};
 return <div ref={scroll} className="reader-layout"><section className="reader-prose"><LiteraryArt kind="reading"/><TextAnnotator adapter={container=>W3CTextFormat<TextAnnotation>(file.path,container)}><article ref={prose} aria-label={translateUI("editor:readOnlyChapterText")} style={{whiteSpace:'pre-wrap'}}>{anchoredText()}</article><TextAnnotationPopup popup={({annotation})=><div className="annotation-popup"><label>{translateUI("editor:annotationContent")}<textarea aria-label={translateUI("editor:annotationContent")} value={comment} onChange={e=>setComment(e.target.value)}/></label><label>{translateUI("common:type")}<select value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label><input aria-label={translateUI("editor:annotationTags")} placeholder={translateUI("editor:customTagsCommaSeparated")} value={tags} onChange={e=>setTags(e.target.value)}/><button disabled={!comment.trim()} onClick={()=>void save(annotation)}>{translateUI("editor:saveAnnotation")}</button></div>}/></TextAnnotator></section><aside className="reader-notes">
   {position.hint&&<p role="status" className="reading-position-hint">{position.hint}
    {position.retry&&<button type="button" onClick={position.retry}>{translateUI('common:retry')}</button>}
   </p>}
   <h3>{translateUI("editor:chapterAnnotations")}</h3><p>{translateUI("editor:readOnlyTextAnnotationHint")}</p><label><input type="checkbox" checked={author} onChange={e=>setAuthor(e.target.checked)}/>{translateUI("editor:authorMaterialAnnotationsExplicitSwitch")}</label><label><input type="checkbox" checked={unresolved} onChange={e=>setUnresolved(e.target.checked)}/>{translateUI("editor:unresolvedOnly")}</label><label><input type="checkbox" checked={trash} onChange={e=>setTrash(e.target.checked)}/>{translateUI("editor:recycleBin")}</label>{error&&<p role="alert">{error}</p>}{notes.filter(n=>!!n.trashed===trash&&(!unresolved||!n.resolved)).map(n=><section key={n.id} className="annotation-card"><button onClick={()=>select(n)}>{n.kind} · {n.resolved?translateUI("editor:resolvedStatus"):translateUI("editor:pendingStatus")}</button><blockquote>{n.anchor.exact}</blockquote><p>{n.comment}</p><small>{n.tags.join(' · ')}</small>{!n.located&&<p role="status">{translateUI("editor:annotationLocationNeedsConfirmation")}</p>}<div><button onClick={()=>void change(n,{resolved:!n.resolved})}>{n.resolved?translateUI("editor:reopenAnnotation"):translateUI("editor:markResolved")}</button><button onClick={()=>void change(n,{trashed:!n.trashed})}>{n.trashed?translateUI("backup:restore"):translateUI("editor:moveToRecycleBin")}</button></div></section>)}{editing&&<section><h4>{translateUI("editor:editAnnotation")}</h4><textarea aria-label={translateUI("editor:editAnnotation")} value={comment} onChange={e=>setComment(e.target.value)}/><button onClick={()=>void change(editing,{comment,kind,tags:tags.split(/[,，、]/).filter(Boolean)}).then(()=>setEditing(null))}>{translateUI("editor:saveEdits")}</button><button onClick={()=>setEditing(null)}>{translateUI("common:cancel")}</button></section>}</aside></div>;
}
export function ManuscriptReader(props: Props){
 useUiTranslation(["backup","common","editor"]);
return <Annotorious><ReadingContent key={props.project+':'+props.file.path+':'+props.file.etag} {...props}/></Annotorious>;}
