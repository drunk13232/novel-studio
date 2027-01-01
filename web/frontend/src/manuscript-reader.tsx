import {t as translateUI,useUiTranslation} from './i18n';
import type {EntityTarget} from './knowledge-center';
import {useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {LiteraryArt} from './literary-art';
import {Annotorious,useAnnotator} from '@annotorious/react';
import {TextAnnotator,TextAnnotationPopup} from '@recogito/react-text-annotator';
import {W3CTextFormat,serializeW3CTextAnnotation,type TextAnnotation} from '@recogito/text-annotator';
import '@recogito/react-text-annotator/react-text-annotator.css';
import {useReadingProgress, type ReaderBindings} from './reading-progress';
import {api} from './api';
import {Data, base, useUnsavedChanges} from './library-shared';
import {ReaderControls, type ReadingRoute} from './reader-controls';
import './studio-tools.css';
type Props = ReaderBindings & {notesHidden: RefObject<boolean | undefined>; route: ReadingRoute; onEntity?: (target: EntityTarget) => void};
const kinds=['普通笔记','待修改','情节问题','人物问题','伏笔记录'];
type Draft = {
 id: string;
 original?: Data;
 selection?: TextAnnotation;
 comment: string;
 kind: string;
 tags: string;
 author: boolean;
 inSidebar?: boolean;
};
function ReadingContent(props: Props & {hidden: boolean; toggle: () => void; defaultHidden: (value: boolean) => void}){
 const {project, file, onEntity} = props;
 useUiTranslation(["backup","common","editor"]);

 const [entityAnchors,setEntityAnchors]=useState<Data[]>([]);
 useEffect(()=>{let active=true;void api<Data[]>(base(project)+'/knowledge/anchors?path='+encodeURIComponent(file.path)).then(v=>{if(active)setEntityAnchors(v);}).catch(()=>{});return()=>{active=false;};},[project,file.path,file.etag]);
 const scroll = useRef<HTMLDivElement>(null), prose = useRef<HTMLElement>(null);
 const noteRequest = useRef(0);
 // An open reference panel can leave a narrow reading column on a wide display.
 // Prefer its actual width until the reader explicitly chooses a layout.
 const {notesHidden, defaultHidden} = props;
 useLayoutEffect(() => {
  const width = scroll.current?.clientWidth;
  if (notesHidden.current === undefined && width) defaultHidden(width < 800);
 }, [notesHidden, defaultHidden]);
 const anno=useAnnotator<any>(),[notes,setNotes]=useState<Data[]>([]),[error,setError]=useState(''),[author,setAuthor]=useState(false),[unresolved,setUnresolved]=useState(false),[trash,setTrash]=useState(false);
 const [draft, setDraft] = useState<Draft>();
 const [saving, setSaving] = useState(false);
 const lock = useRef(false);
 const original = draft?.original;
 const formRef = useRef<HTMLTextAreaElement>(null);
 useEffect(() => {
   if (!draft?.inSidebar || props.hidden) return;
   formRef.current?.scrollIntoView({block: 'nearest'});
   formRef.current?.focus({preventScroll:true});
 }, [draft?.id, draft?.inSidebar, props.hidden]);
 const dirty = !!draft && (draft.comment !== (original?.comment ?? '') ||
   draft.kind !== (original?.kind ?? kinds[0]) || draft.tags !== (original?.tags || []).join('、'));
 const busy = dirty || saving;
 useUnsavedChanges(busy, translateUI('editor:annotationContent'));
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
 function begin(id: string, selection?: TextAnnotation): Draft {
  const item = notes.find(n => n.id === id);
  return {id, selection, original: item, comment: item?.comment ?? '', kind: item?.kind ?? kinds[0],
    tags: (item?.tags || []).join('、'), author: item ? item.audience === 'AUTHOR' : author};
 }
 function discard() {
  if (lock.current) return;
  anno?.cancelSelected();
  setDraft(undefined);
  if (error) void load();
  setError('');
 }
 async function submit(body: () => Data, row?: Data) {
  if (lock.current) return;
  lock.current = true;
  setSaving(true);
  setError('');
  try {
   await api(url + (row ? '/' + row.id : ''), body(), row ? 'PUT' : 'POST');
   anno?.cancelSelected();
   setDraft(undefined);
   await load();
  } catch (error) {
   // A stale or failed save must leave the draft and original revision intact.
   setError((error as Error).message);
  } finally {
   lock.current = false;
   setSaving(false);
  }
 }
 function change(note: Data, delta: Data) {
  return submit(() => ({
   path: file.path, document_revision: note.document_revision, annotation: note.annotation,
   comment: note.comment, kind: note.kind, tags: note.tags, audience: note.audience,
   resolved: note.resolved, trashed: note.trashed, etag: note.etag, ...delta,
  }), note);
 }
 function save() {
  if (!draft || !draft.comment.trim() || !dirty || saving) return;
  const fields = {comment: draft.comment, kind: draft.kind,
    tags: original && draft.tags === (original.tags || []).join('、') ? original.tags
      : draft.tags.split(/[,，、،]/).map(v => v.trim()).filter(Boolean)};
  if (original) return change(original, fields);
  if (draft.selection) return submit(() => ({
   path: file.path, document_revision: file.etag, ...fields,
   annotation: serializeW3CTextAnnotation(draft.selection!, file.path),
   audience: draft.author ? 'AUTHOR' : 'PUBLIC', resolved: false, trashed: false,
  }));
 }
 function showEditor(value: Draft) {
  if (lock.current) return;
  anno?.cancelSelected();
  if (props.hidden) props.toggle();
  setDraft({...value, inSidebar: true});
 }
 function select(n: Data) {
  if (busy) return;
  showEditor(begin(n.id));
  if (n.located) anno?.scrollIntoView(n.id);
 }
 function buttons() {
  return <div className="reader-draft-bar">
    <button type="button" className="primary reader-save" disabled={saving || !dirty || !draft?.comment.trim()}
      onClick={() => void save()}>{translateUI(original ? 'editor:saveEdits' : 'editor:saveAnnotation')}</button>
    <button type="button" className="reader-cancel" disabled={saving} onClick={discard}>{translateUI('common:cancel')}</button>
  </div>;
 }
 function form(value: Draft, inline = false) {
  return <div className={inline ? 'reader-edit' : 'reader-popup-form'}>
   <label>{translateUI(inline ? 'editor:editAnnotation' : 'editor:annotationContent')}
    <textarea ref={inline ? formRef : undefined} maxLength={10000} readOnly={saving} value={value.comment}
      aria-label={translateUI(inline ? 'editor:editAnnotation' : 'editor:annotationContent')}
      onChange={e => setDraft({...value, comment: e.target.value})}/></label>
   <label>{translateUI('common:type')}
    <select value={value.kind} disabled={saving} onChange={e => setDraft({...value, kind: e.target.value})}>
     {kinds.map(k => <option key={k}>{k}</option>)}
    </select>
   </label>
   <input aria-label={translateUI('editor:annotationTags')} readOnly={saving}
    placeholder={translateUI('editor:customTagsCommaSeparated')} value={value.tags}
    onChange={e => setDraft({...value, tags: e.target.value})}/>
   {buttons()}
  </div>;
 }
 function popup(annotation: TextAnnotation) {
  // Clicking a different quote while typing must not move the draft onto it.
  if ((draft?.inSidebar && draft.id === annotation.id) || (busy && draft?.id !== annotation.id)) return null;
  return form(draft?.id === annotation.id ? draft : begin(annotation.id, annotation));
 }
 const anchoredText=()=>{const output:React.ReactNode[]=[];let at=0;for(const a of entityAnchors.filter(a=>a.located).sort((a,b)=>a.start-b.start)){if(a.start<at)continue;output.push(text.slice(at,a.start));output.push(<span className="entity-mention" role="button" tabIndex={0} key={a.id} onClick={()=>onEntity?.({type:a.target_type,id:a.target_id})} onKeyDown={e=>{if(e.key==='Enter')onEntity?.({type:a.target_type,id:a.target_id});}} title={translateUI("editor:viewLinkedMaterials")}>{text.slice(a.start,a.end)}</span>);at=a.end;}output.push(text.slice(at));return output;};
 return <>
  <div ref={scroll} className="reader-layout" tabIndex={0} data-notes={props.hidden ? 'hidden' : 'shown'}
    aria-label={translateUI('editor:readOnlyChapterText')}>
   <section className="reader-prose">
    <LiteraryArt kind="reading"/>
    <TextAnnotator adapter={container => W3CTextFormat<TextAnnotation>(file.path, container)}>
     <article ref={prose} aria-label={translateUI('editor:readOnlyChapterText')} style={{whiteSpace: 'pre-wrap'}}>
      {anchoredText()}
     </article>
     <TextAnnotationPopup popup={({annotation}) => popup(annotation)}/>
    </TextAnnotator>
   </section>
   <aside className="reader-notes" aria-hidden={props.hidden}>
    <h3>{translateUI('editor:chapterAnnotations')}</h3>
    <p>{translateUI('editor:readOnlyTextAnnotationHint')}</p>
    <label><input type="checkbox" checked={author} disabled={busy}
      onChange={e => {discard();setAuthor(e.target.checked);}}/>{translateUI('editor:authorMaterialAnnotationsExplicitSwitch')}</label>
    <label><input type="checkbox" checked={unresolved} onChange={e => setUnresolved(e.target.checked)}/>{translateUI('editor:unresolvedOnly')}</label>
    <label><input type="checkbox" checked={trash} disabled={busy}
      onChange={e => {discard();setTrash(e.target.checked);}}/>{translateUI('editor:recycleBin')}</label>
    {draft?.inSidebar && !props.hidden && form(draft, true)}
    {notes.filter(n => !!n.trashed === trash && (!unresolved || !n.resolved)).map(n =>
     <section key={n.id} className="annotation-card">
      <button type="button" disabled={busy || trash} onClick={() => select(n)}>
        {n.kind} · {n.resolved ? translateUI('editor:resolvedStatus') : translateUI('editor:pendingStatus')}
      </button>
      <blockquote>{n.anchor.exact}</blockquote><p>{n.comment}</p><small>{n.tags.join(' · ')}</small>
      {!trash && !n.located && <p role="status">{translateUI('editor:annotationLocationNeedsConfirmation')}</p>}
      <div>
       {!trash && <button type="button" disabled={busy} onClick={() => void change(n, {resolved: !n.resolved})}>
        {n.resolved ? translateUI('editor:reopenAnnotation') : translateUI('editor:markResolved')}</button>}
       <button type="button" disabled={busy} onClick={() => void change(n, {trashed: !n.trashed})}>
        {trash ? translateUI('backup:restore') : translateUI('editor:moveToRecycleBin')}</button>
      </div>
     </section>)}
   </aside>
  </div>
  {position.hint && <p role="status" className="reading-position-hint">{position.hint}
    {position.retry && <button type="button" onClick={position.retry}>{translateUI('common:retry')}</button>}
  </p>}
  {error && <p className="reading-position-hint" role="alert">{error}
    {!busy && <button type="button" onClick={() => void load()}>{translateUI('common:retry')}</button>}
  </p>}
  {dirty && <div className="reader-pending">
    <strong>{translateUI('editor:annotationContent')}</strong>
    <span dir="auto">{draft.comment}</span>
    {!draft.inSidebar && <button type="button" disabled={saving} className="reader-continue"
      onClick={() => showEditor(draft)}>{translateUI('editor:editAnnotation')}</button>}
    {buttons()}
  </div>}
  <ReaderControls {...props.route} area={scroll} article={prose} text={text} flush={position.flush}
    editing={busy} hidden={props.hidden} toggle={props.toggle}/>
 </>;
}
export function ManuscriptReader(props: Props){
 useUiTranslation(["backup","common","editor"]);
 const [hidden, setHidden] = useState(() => props.notesHidden.current ?? window.matchMedia('(max-width: 1100px)').matches);
 function toggle() {
  props.notesHidden.current = !hidden;
  setHidden(!hidden);
 }
 return <Annotorious><ReadingContent key={props.project+':'+props.file.path+':'+props.file.etag}
   {...props} hidden={hidden} defaultHidden={setHidden} toggle={toggle}/></Annotorious>;
}
