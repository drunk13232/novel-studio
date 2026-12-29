import React,{memo,useCallback,useEffect,useMemo,useRef} from 'react';
import {t,useUiTranslation} from './i18n';
import CodeMirror from '@uiw/react-codemirror';
import {EditorView,keymap,ViewPlugin,Decoration,type DecorationSet,type ViewUpdate} from '@codemirror/view';
import {EditorState,Compartment,StateEffect,StateField} from '@codemirror/state';
import {openSearchPanel} from '@codemirror/search';
import {indentWithTab,undo,redo,historyField} from '@codemirror/commands';
import {TypingAudio,notifyEditorActivity,type ActivityScope} from './focus-runtime';
import {findPhrases,manuscriptFind,selectionFromFind} from './manuscript-find';

const editorSetup = {
 lineNumbers:false, foldGutter:false, highlightActiveLine:false, highlightActiveLineGutter:false,
 autocompletion:false, closeBrackets:false, bracketMatching:false, highlightSelectionMatches:false,
};

function editorLanguage() {
 return [
  EditorView.contentAttributes.of({'aria-label':t('editor:manuscript'),spellcheck:'false',dir:'auto'}),
  findPhrases(),
 ];
}
// CodeMirror owns Undo/Redo. Keep at most eight small document states in this process.
const editorStates=new Map<string,{json:any;top:number;size:number}>();
function retainEditor(key:string,view:EditorView){if(view.state.doc.length>120000)return;const json=view.state.toJSON({history:historyField}),size=JSON.stringify(json).length;if(size>500000)return;editorStates.delete(key);editorStates.set(key,{json,top:view.scrollDOM.scrollTop,size});while(editorStates.size>8||Array.from(editorStates.values()).reduce((n,v)=>n+v.size,0)>1500000)editorStates.delete(editorStates.keys().next().value!);}
const reviewMark=StateEffect.define<{from:number;to:number}|null>();
const reviewMarks=StateField.define<DecorationSet>({
 create:()=>Decoration.none,
 update(value,tr){let next=tr.docChanged||tr.selection?Decoration.none:value;for(const e of tr.effects)if(e.is(reviewMark))next=e.value&&e.value.to>e.value.from?Decoration.set([Decoration.mark({class:'cm-revision-return'}).range(e.value.from,e.value.to)]):Decoration.none;return next;},
 provide:f=>EditorView.decorations.from(f)
});
export type RevisionLocate=(from:number,to:number,expectedBody?:string,mode?:'select'|'mark'|'preview')=>boolean;

function editorLocator(view:EditorView,timer:React.RefObject<number|undefined>):RevisionLocate {
  return (from,to,expectedBody,mode=expectedBody===undefined?'select':'mark')=>{
    if (!view.dom.isConnected || view.composing) return false;
    if (expectedBody!==undefined && view.state.doc.toString()!==expectedBody) return false;
    const clamp = (offset:number)=>Math.min(view.state.doc.length,Math.max(0,offset));
    const start = clamp(from), end = clamp(to);
    // A review uses a temporary decoration and leaves the caret at its end.
    // Search selects the actual range, even when it checks the current body.
    const mark = mode!=='select';
    view.dispatch({
      selection:{anchor:mark?end:start,head:end},
      effects:[EditorView.scrollIntoView(start,{y:'center'}),reviewMark.of(mark?{from:start,to:end}:null)],
    });
    // A side-by-side preview must leave the writer's focus in the draft.
    if (mode!=='preview') view.focus();
    window.clearTimeout(timer.current);
    if (mark) timer.current=window.setTimeout(()=>{
      if (view.dom.isConnected) view.dispatch({effects:reviewMark.of(null)});
    },2500);
    return true;
  };
}
// Opening a reference wraps the draft into a narrower column. Only follow a
// caret the author could see before the split. Never reset intentional scrolling.
function keepWritingLine(view:EditorView) {
  if (!view.dom.isConnected || view.composing) return;
  const {doc,selection} = view.state;
  const {head} = selection.main;
  const line = view.coordsAtPos(head);
  const area = view.scrollDOM.getBoundingClientRect();
  if (!line || line.top < area.top - 1 || line.bottom > area.bottom + 1) return;
  requestAnimationFrame(() => {
    if (!view.dom.isConnected || view.composing || view.state.doc !== doc || !view.state.selection.eq(selection)) return;
    if (!view.hasFocus) {
      const owner = view.dom.ownerDocument;
      if (owner.activeElement !== owner.body) return;
      view.focus();
    }
    view.dispatch({effects:EditorView.scrollIntoView(head, {y:'nearest'})});
  });
}

export type ReadSelection=(expectedBody:string)=>{from:number;to:number}|null;
export type WritingSelection={text:string;from:number;to:number;userInitiated?:boolean;fromFind?:boolean};
export type EditorPosition={anchor:number;head:number;top:number;revision?:string};
/** A stable compartment changes presentation without replacing the editor/history. */
const typewriterTheme=EditorView.theme({'.cm-content':{paddingTop:'var(--novel-typewriter-pad,4px)',paddingBottom:'var(--novel-typewriter-pad,4px)'}});
const typewriterPadding=ViewPlugin.fromClass(class {
 constructor(readonly view:EditorView){this.measure();}
 measure(){this.view.requestMeasure({read:view=>Math.max(4,view.scrollDOM.clientHeight/2-view.defaultLineHeight/2),write:(height,view)=>{const value=Math.round(height)+'px';if(view.dom.style.getPropertyValue('--novel-typewriter-pad')!==value)view.dom.style.setProperty('--novel-typewriter-pad',value);}});}
 update(update:ViewUpdate){if(update.geometryChanged)this.measure();}
 destroy(){this.view.dom.style.removeProperty('--novel-typewriter-pad');}
});
export function userTyped(update:Pick<ViewUpdate,'docChanged'|'transactions'>){return update.docChanged&&update.transactions.some(transaction=>transaction.isUserEvent('input')||transaction.isUserEvent('delete'));}
function WritingEditor({documentKey='',value,editable,theme,onChange,onSave,onSelection,onComposition,onReady,onLocate,initialPosition,onPosition,onRestore,typewriter=false,typingSound=false,typingVolume=0.25,onActivity,activityScope}:{documentKey?:string;value:string;editable:boolean;theme:'light'|'dark';onChange:(s:string,head?:number)=>void;onSave:()=>void;onSelection:(s:WritingSelection)=>void;onComposition:(v:boolean)=>void;onReady:(search:()=>void,selection:ReadSelection,keepLine:()=>void)=>void;onLocate?:(locate:RevisionLocate)=>void;initialPosition?:EditorPosition;onPosition?:(position:EditorPosition)=>void;onRestore?:(restore:()=>void)=>void;typewriter?:boolean;typingSound?:boolean;typingVolume?:number;onActivity?:(scope?:ActivityScope)=>void;activityScope?:ActivityScope;}){
 const {i18n,ready}=useUiTranslation('editor');
 const editorRef=useRef<EditorView|null>(null);
 const attributes=useMemo(()=>new Compartment(),[]),typewriterCompartment=useMemo(()=>new Compartment(),[]);
 const clearMark=useRef<number|undefined>(undefined);
 const typingFrame=useRef<number|null>(null),compositionEdited=useRef(false);
 const audio=useRef<TypingAudio|null>(null);
 const restoring=useRef(false);
 const handlers={onChange,onSave,onSelection,onComposition,onReady,onPosition,onActivity,activityScope,typewriter,typingSound,typingVolume,editable};
 const callbacks=useRef(handlers);
 callbacks.current=handlers;
 // React CodeMirror reconfigures the whole view if this function or basicSetup changes.
 const handleChange=useCallback((next:string,update:ViewUpdate)=>{
  const edited=userTyped(update)||update.transactions.some(tr=>tr.isUserEvent('undo')||tr.isUserEvent('redo')||tr.isUserEvent('move'));
  callbacks.current.onChange(next,edited?update.state.selection.main.head:undefined);
 },[]);
 useEffect(()=>{editorRef.current?.dispatch({effects:attributes.reconfigure(editorLanguage())});},[i18n.language,ready,attributes]);
 useEffect(()=>{editorRef.current?.dispatch({effects:typewriterCompartment.reconfigure(typewriter?[typewriterTheme,typewriterPadding]:[])});},[typewriter,typewriterCompartment]);
 useEffect(()=>{audio.current?.configure(typingSound,typingVolume);},[typingSound,typingVolume]);
 const cached=useMemo(()=>{const entry=editorStates.get(documentKey);return entry?.json.doc===value?entry:undefined;},[documentKey]);
 useEffect(()=>()=>{window.clearTimeout(clearMark.current);if(documentKey&&editorRef.current)retainEditor(documentKey,editorRef.current);if(typingFrame.current!==null)cancelAnimationFrame(typingFrame.current);audio.current?.dispose();audio.current=null;},[documentKey]);
 const presentTyping=(view:EditorView)=>{
  if(typingFrame.current!==null)return;
  typingFrame.current=requestAnimationFrame(()=>{
   typingFrame.current=null;
   if(editorRef.current!==view||!view.dom.isConnected||view.composing||restoring.current)return;
   const options=callbacks.current;
   if(options.typewriter)view.dispatch({effects:EditorView.scrollIntoView(view.state.selection.main.head,{y:'center'})});
   if(options.typingSound){if(!audio.current)audio.current=new TypingAudio(import.meta.env.BASE_URL+'sounds/typewriter-soft.wav');audio.current.configure(options.typingSound,options.typingVolume);audio.current.play();}
  });
 };
 const extensions=useMemo(()=>[reviewMarks,manuscriptFind,EditorView.lineWrapping,EditorState.lineSeparator.of('\n'),keymap.of([
  {key:'Mod-s',run:view=>{if(!view.composing)callbacks.current.onSave();return true;}},{key:'Mod-z',run:undo},{key:'Mod-y',run:redo},{key:'Mod-Shift-z',run:redo},{key:'Mod-f',run:openSearchPanel},{key:'Mod-h',run:openSearchPanel},indentWithTab]),
  attributes.of(editorLanguage()),
  typewriterCompartment.of(typewriter?[typewriterTheme,typewriterPadding]:[]),
  EditorView.domEventHandlers({compositionstart:()=>{compositionEdited.current=false;callbacks.current.onComposition(true);},compositionend:(_event,view)=>{callbacks.current.onComposition(false);if(compositionEdited.current){compositionEdited.current=false;presentTyping(view);}},scroll:(_event,view)=>{if(restoring.current)return;const selection=view.state.selection.main;callbacks.current.onPosition?.({anchor:selection.anchor,head:selection.head,top:view.scrollDOM.scrollTop});}}),
  EditorView.updateListener.of(update=>{
   if(update.selectionSet&&!restoring.current){
    const selection=update.state.selection.main;
    const fromFind=selectionFromFind(update);
    callbacks.current.onSelection({text:update.state.sliceDoc(selection.from,selection.to),from:selection.from,to:selection.to,
      fromFind,userInitiated:update.transactions.some(tr=>tr.isUserEvent('select')||tr.isUserEvent('input'))});
    callbacks.current.onPosition?.({anchor:selection.anchor,head:selection.head,top:update.view.scrollDOM.scrollTop});
   }
   if(callbacks.current.editable&&!restoring.current&&userTyped(update)){
    notifyEditorActivity(callbacks.current.activityScope);callbacks.current.onActivity?.(callbacks.current.activityScope);
    if(update.view.composing)compositionEdited.current=true;
    else if(callbacks.current.typewriter||callbacks.current.typingSound)presentTyping(update.view);
   }
  })],[]);
 return <CodeMirror initialState={cached?{json:cached.json,fields:{history:historyField}}:undefined}
   value={value} height="100%" editable={editable} readOnly={!editable} theme={theme}
   extensions={extensions} onChange={handleChange} basicSetup={editorSetup} onCreateEditor={view=>{
    editorRef.current=view;
    callbacks.current.onReady(()=>openSearchPanel(view),expectedBody=>{
      // Read the current caret on demand, even after restoring a cached editor.
      // Moving the caret alone should not re-render the whole studio.
      if(!view.dom.isConnected||view.composing||view.state.doc.toString()!==expectedBody)return null;
      const {from,to}=view.state.selection.main;
      return {from,to};
    },()=>keepWritingLine(view));
    const restore=()=>{
      const selection=view.state.selection.main;
      const position=cached?{anchor:selection.anchor,head:selection.head,top:initialPosition?.top??cached.top}:initialPosition;
      if (!position) return;
      restoring.current=true;
      const clamp=(offset:number)=>Math.min(view.state.doc.length,Math.max(0,offset));
      view.dispatch({selection:{anchor:clamp(position.anchor),head:clamp(position.head)}});
      requestAnimationFrame(()=>{
        if (editorRef.current===view && view.dom.isConnected) view.scrollDOM.scrollTop=position.top;
        restoring.current=false;
      });
    };
    onRestore?.(restore);
    restore();
    onLocate?.(editorLocator(view,clearMark));
  }}/>;
}
export default memo(WritingEditor);
