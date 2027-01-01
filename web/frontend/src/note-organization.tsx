import {useId, useState, type KeyboardEvent} from 'react';
import {Tags} from 'lucide-react';
import {formatNumber, t, useUiTranslation} from './i18n';
import {noteStates, type NoteFacets, type NoteState} from './note-page';

const normalize = (s: string) => s.trim().normalize('NFKC').toLowerCase();
const separators = /[,，、،]/u;
const validSize = (s: string) => Array.from(s).length <= 80;

function mergeTags(original: string[], input: string) {
  const tags = [...original];
  const seen = new Set(tags.map(normalize));
  for (const value of input.split(separators)) {
    const name = value.trim();
    if (name && !seen.has(normalize(name))) {
      tags.push(name);
      seen.add(normalize(name));
    }
  }
  return tags;
}

// Keep saved labels separate. A legacy tag containing a comma is a single
// label and should never be silently split on an unrelated text edit.
export function useNoteTags() {
  const [saved, setSaved] = useState<string[]>([]);
  const [chips, setChips] = useState<string[]>([]);
  const [input, type] = useState('');
  const tags = mergeTags(chips, input);
  const dirty = saved.length !== tags.length || tags.some((v, i) => v !== saved[i]);
  const invalid = tags.length > 20 || tags.some(tag => !validSize(tag) || /[\u0000-\u001f\u007f-\u009f]/u.test(tag));
  function reset(next: string[] = []) {
    setSaved(next);
    setChips(next);
    type('');
  }
  return {chips, input, tags, dirty, invalid, reset, type,
    accept() {
      if (input.trim() && !invalid) {setChips(tags); type('');}
    },
    remove(index: number) {setChips(chips.filter((_, i) => i !== index));},
  };
}

export function NoteTagField({draft, disabled, onSave, suggestions}: {
  draft: ReturnType<typeof useNoteTags>; disabled: boolean;
  onSave: (event: KeyboardEvent<HTMLInputElement>) => void;
  suggestions?: NoteFacets['tags'];
}) {
  useUiTranslation(['common', 'dashboard', 'references']);
  const list = useId();
  const error = list + '-limit';
  return <div className="note-tag-field">
    {draft.chips.map((name, i) => <button type="button" key={i} className="note-tag-chip" disabled={disabled}
      aria-label={t('common:clear') + ' · ' + name} onClick={() => draft.remove(i)}>
      <bdi>#{name}</bdi> <span aria-hidden="true">×</span>
    </button>)}
    <label>
      <Tags size={15} aria-hidden="true"/>
      <input className="note-tags" value={draft.input} readOnly={disabled} list={suggestions?.length ? list : undefined}
        aria-label={t('common:tags')} placeholder={t('references:commaSeparatedTags')}
        aria-invalid={draft.invalid} aria-describedby={draft.invalid ? error : undefined}
        onChange={e => draft.type(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault();
            draft.accept();
          } else onSave(e);
        }}/>
    </label>
    {!!suggestions?.length && <datalist id={list}>{suggestions.map(tag =>
      <option key={tag.name} value={tag.name}/>)}</datalist>}
    {draft.invalid && <small id={error} role="alert">{t('dashboard:noteTagLimit')}</small>}
  </div>;
}

export function NoteStateList({value, onSelect, totals, disabled, filter}: {
  value?: NoteState; onSelect: (status?: NoteState) => void; disabled?: boolean;
  totals?: NoteFacets['states']; filter?: boolean;
}) {
  return <select className={filter ? 'notes-state' : 'note-state'} aria-label={t(filter ? 'dashboard:noteAllStates' : 'common:status')}
    disabled={disabled} value={value ?? (filter ? '' : 'OPEN')}
    onChange={e => onSelect((e.target.value || undefined) as NoteState | undefined)}>
    {filter && <option value="">{t('dashboard:noteAllStates')}</option>}
    {noteStates.map(status => <option value={status} key={status}>
      {t('dashboard:noteState_' + status)}{totals ? ' (' + formatNumber(totals[status] || 0) + ')' : ''}
    </option>)}
  </select>;
}

type TagActions = {tag: string; setTag: (tag: string, untagged: boolean) => void};

export function NoteTagFilter({tag, untagged, setTag, facets}: TagActions & {untagged: boolean; facets?: NoteFacets}) {
  const names = facets?.tags || [];
  // Represent special choices separately. A real tag can be named "all",
  // "none", a numeral, or the translated caption for either of those.
  const selected = names.find(x => normalize(x.name) === normalize(tag))?.name ?? tag;
  return <select className="notes-tag-filter" aria-label={t('dashboard:noteAllTags')}
    value={untagged ? 'none' : tag ? '#' + selected : ''}
    onChange={e => setTag(e.target.value.slice(0, 1) === '#' ? e.target.value.slice(1) : '', e.target.value === 'none')}>
    <option value="">{t('dashboard:noteAllTags')}</option>
    <option value="none">{t('dashboard:noteUntagged')} ({formatNumber(facets?.untagged || 0)})</option>
    {tag && !names.some(x => x.name === selected) && <option value={'#' + selected}>#{selected} (0)</option>}
    {names.map(({name, count}) => <option key={name} value={'#' + name}>#{name} ({formatNumber(count)})</option>)}
  </select>;
}

export function NoteTag({name, tag, setTag}: TagActions & {name: string}) {
  if (!validSize(name.trim()) || !name.trim()) return <small dir="auto">#{name}</small>;
  const selected = normalize(tag) === normalize(name);
  return <button type="button" className="note-tag-chip" aria-pressed={selected}
    onClick={() => setTag(selected ? '' : name.trim(), false)}><bdi>#{name}</bdi></button>;
}
