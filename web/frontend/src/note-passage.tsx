import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {t, useUiTranslation} from './i18n';
import {useUnsavedChanges} from './library-shared';
import {writeNote, type PassageTarget, type WritingNote} from './note-page';
import {StudioDialog} from './studio-dialog';
import {NoteTagField, useNoteTags} from './note-organization';
import './writing-notes.css';

export function saveShortcut(e: KeyboardEvent, save: () => void) {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
  e.preventDefault();
  e.stopPropagation();
  save();
}

export function PassageDialog({project, target, title, onClose, onSaved}: {
  project: string;
  target: PassageTarget;
  title: string;
  onClose: () => void;
  onSaved: (item: WritingNote) => void;
}) {
  useUiTranslation(['common', 'dashboard', 'navigation', 'errors']);
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [discard, setDiscard] = useState(false);
  const [failure, setFailure] = useState('');
  const [allowPlain, setAllowPlain] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const tags = useNoteTags();
  useUnsavedChanges(!!text.trim() || tags.dirty, t('dashboard:writingNotes'));
  useEffect(() => {input.current?.focus();}, []);

  function close() {
    if (lock.current) return;
    if (!text.trim() && !tags.dirty) onClose();
    else setDiscard(true);
  }

  async function save(plain = false) {
    if (lock.current || !text.trim() || discard || tags.invalid) return;
    lock.current = true;
    setSaving(true);
    setFailure('');
    setAllowPlain(false);
    try {
      // Sending just the note is an explicit recovery option after a failed link.
      const item = await writeNote(project, {text, tags: tags.tags, ...(plain ? {} : target)});
      onSaved(item);
    } catch (e) {
      const code = (e as {code?: string}).code;
      setAllowPlain(code === 'READING_REVISION' || code === 'BOOKMARK_POSITION');
      setFailure((e as Error).message);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return <StudioDialog title={t('dashboard:passageNote')} className="passage-dialog" onClose={close}>
    <div className="writing-notes">
      <strong dir="auto">{title}</strong>
      <blockquote className="passage-quote" dir="auto">{target.passage.exact}</blockquote>
      <textarea ref={input} rows={5} maxLength={4000} value={text} readOnly={saving || discard}
        aria-label={t('dashboard:writingNotes')} placeholder={t('dashboard:notesPurpose')}
        onChange={e => setText(e.target.value)} onKeyDown={e => saveShortcut(e, () => void save())}/>
      <NoteTagField draft={tags} disabled={saving || discard} onSave={e => saveShortcut(e, () => void save())}/>
      {failure && <p className="bookmark-error" role="alert">{failure}</p>}
      {discard ? <div className="note-actions" role="alert">
        <strong>{t('common:unsaved')}</strong>
        <button type="button" className="primary" onClick={() => {
          setDiscard(false);
          requestAnimationFrame(() => input.current?.focus());
        }}>{t('common:cancel')}</button>
        <button type="button" className="passage-discard" onClick={onClose}>{t('navigation:discardDraft')}</button>
      </div> : <div className="note-actions">
        <button type="button" className="primary" title="Ctrl+Enter" aria-keyshortcuts="Control+Enter Meta+Enter"
          disabled={saving || !text.trim() || tags.invalid} onClick={() => void save()}>{t('dashboard:saveWritingNote')}</button>
        {allowPlain && <button type="button" className="note-plain" disabled={saving || !text.trim() || tags.invalid}
          onClick={() => void save(true)}>{t('dashboard:plainNote')}</button>}
        <button type="button" disabled={saving} onClick={close}>{t('common:cancel')}</button>
        <small dir="ltr">{text.length} / 4000</small>
      </div>}
    </div>
  </StudioDialog>;
}

type Change = {item: WritingNote; target?: PassageTarget};
export function PassageChangeDialog({pending, saving, error, onApply, onClose}: {
  pending: Change;
  error: string;
  saving: boolean;
  onApply: (body: Record<string, unknown>, note: WritingNote) => Promise<boolean>;
  onClose: () => void;
}) {
  const {item, target} = pending;
  const title = t(target ? 'dashboard:passageLink' : 'dashboard:passageUnlink');
  const quote = target?.passage.exact || item.passage?.exact;
  const [failed, setFailed] = useState(false);
  async function confirm() {
    if (saving || failed) return;
    const body = target ? {action: 'link_passage', ...target} : {action: 'unlink_passage'};
    if (await onApply(body, item)) onClose();
    else setFailed(true);
  }
  return <StudioDialog title={title} className="passage-dialog" onClose={() => {if (!saving) onClose();}}>
    <div className="writing-notes">
      <p className="passage-summary" dir="auto">{item.text}</p>
      <blockquote className="passage-quote" dir="auto">{quote}</blockquote>
      {failed && <strong role="alert">{error || t('dashboard:passageMissing')}</strong>}
      <div className="note-actions">
        <button type="button" className="primary" disabled={saving || failed}
          onClick={() => void confirm()}>{t('common:confirm')}</button>
        <button type="button" disabled={saving} onClick={onClose}>{t('common:cancel')}</button>
      </div>
    </div>
  </StudioDialog>;
}
