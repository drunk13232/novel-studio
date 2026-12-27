import {useEffect, useRef, useState, type RefObject} from 'react';
import type {Content} from './api';
import {t} from './i18n';
import {MANUSCRIPT_READ_MS, readManuscript} from './manuscript-io';
import {isManuscriptPath} from './writing-metrics-events';

type Scope = {project:string|null; file:Content|null; text:string; page:string; saving:boolean; recovery:unknown};
export type DiskPreview = {
  project:string; path:string; title:string; editorText:string; generation:number; original:Content;
  status:'loading'|'ready'|'failed'; document?:Content; error:string;
};

const timeoutMessage = () => t('navigation:diskPreviewTimedOut',{seconds:MANUSCRIPT_READ_MS/1000});

export function useDiskReview(
  live: RefObject<Scope>,
  generation: RefObject<number>,
  title: string | null | undefined,
  onApply: (disk:Content, result:string, previousFile:Content, previousText:string) => void,
) {
  const [preview,setPreview] = useState<DiskPreview|null>(null);
  const pending = useRef<AbortController|null>(null);
  const {project,file} = live.current;

  function closeDiskPreview() {
    pending.current?.abort();
    pending.current = null;
    setPreview(null);
  }

  useEffect(() => {
    closeDiskPreview();
    return () => {pending.current?.abort(); pending.current=null;};
  }, [project,file?.path]);

  function inScope(scope: DiskPreview) {
    const now = live.current;
    return scope.generation===generation.current && scope.project===now.project && scope.path===now.file?.path;
  }

  async function viewDiskVersion() {
    const snapshot = live.current;
    if (!snapshot.project || !snapshot.file) return;
    closeDiskPreview();
    const request = pending.current = new AbortController();
    const scope: DiskPreview = {
      project:snapshot.project, path:snapshot.file.path, title:title || snapshot.file.name,
      original:snapshot.file, editorText:snapshot.text, generation:generation.current,
      status:'loading', error:'',
    };
    setPreview(scope);
    const timer = window.setTimeout(() => request.abort(), MANUSCRIPT_READ_MS);
    try {
      const document = await readManuscript(scope.project,scope.path,request.signal);
      if (pending.current===request && inScope(scope)) setPreview({...scope,status:'ready',document});
    } catch (error) {
      if (pending.current===request && inScope(scope)) {
        setPreview({...scope,status:'failed',error:request.signal.aborted ? timeoutMessage() : String(error).replace(/^Error: /,'')});
      }
    } finally {
      window.clearTimeout(timer);
      if (pending.current===request) pending.current=null;
    }
  }

  function canApply(snapshot: DiskPreview) {
    const now = live.current, disk = snapshot.document;
    return inScope(snapshot) && now.page==='write' && now.file===snapshot.original && now.text===snapshot.editorText
      && !now.saving && !now.recovery && isManuscriptPath(snapshot.path)
      && now.file.editable && now.file.line_ending!=='MIXED' && disk?.editable && disk.line_ending!=='MIXED'
      && now.file.etag!==disk.etag;
  }

  async function applyReviewedText(result: string) {
    const snapshot = preview;
    if (!snapshot?.document || !canApply(snapshot) || pending.current) throw new Error(t('navigation:reviewContextChanged'));
    const request = pending.current = new AbortController();
    const timer = window.setTimeout(() => request.abort(), MANUSCRIPT_READ_MS);
    try {
      const fresh = await readManuscript(snapshot.project, snapshot.path, request.signal);
      if (pending.current!==request) return;
      if (!canApply(snapshot) || fresh.etag!==snapshot.document.etag || fresh.content!==snapshot.document.content ||
          !fresh.editable || fresh.line_ending==='MIXED' || fresh.bom!==snapshot.document.bom) {
        throw new Error(t('navigation:reviewContextChanged'));
      }
      // Only the editor baseline changes. A future manual save must submit this
      // fresh etag, so another external edit will still be rejected by the server.
      onApply(fresh,result,snapshot.original,snapshot.editorText);
      closeDiskPreview();
    } catch (error) {
      if (pending.current!==request) return;
      throw request.signal.aborted ? new Error(timeoutMessage()) : error;
    } finally {
      window.clearTimeout(timer);
      if (pending.current===request) pending.current=null;
    }
  }

  return {preview, closeDiskPreview, viewDiskVersion,
    applyReviewedText:preview && canApply(preview) ? applyReviewedText : undefined};
}
