import {EditorState} from '@codemirror/state';
import {getSearchQuery, search, SearchQuery, setSearchQuery} from '@codemirror/search';
import {ViewPlugin, type ViewUpdate} from '@codemirror/view';
import {t} from './i18n';
import './manuscript-find.css';

export function findPhrases() {
  return EditorState.phrases.of({
    Find:t('editor:cmFind'), Replace:t('editor:cmReplace'),
    next:t('editor:cmNext'), previous:t('editor:cmPrevious'), all:t('editor:cmSelectAll'),
    'match case':t('editor:cmMatchCase'), regexp:t('editor:cmRegex'), 'by word':t('editor:cmWord'),
    replace:t('editor:cmReplace'), 'replace all':t('editor:cmReplaceAll'), close:t('common:close'),
    'current match':t('editor:cmMatch'), 'on line':t('editor:cmLine'),
    'replaced match on line $':t('editor:cmReplacedAt'), 'replaced $ matches':t('editor:cmReplacements'),
  });
}

export function selectionFromFind(update: ViewUpdate) {
  return update.transactions.some(tr => tr.isUserEvent('select.search') || tr.isUserEvent('input.replace'));
}

function searchField(event: Event) {
  const el = event.target;
  if (!(el instanceof Element) || el.tagName !== 'INPUT' || !el.closest('.cm-search')) return null;
  const input = el as HTMLInputElement;
  return input.name === 'search' || input.name === 'replace' ? input : null;
}

// Keep query state local to each view. The stock panel commits on keyup/change,
// which can leave a pasted term one event behind a quick Enter.
const searchInput = ViewPlugin.define(view => {
  let composing: HTMLInputElement | null = null;
  function start(event: CompositionEvent) {
    composing = searchField(event);
  }
  function end(event: Event) {
    if (event.target === composing) composing = null;
  }
  function guard(event: KeyboardEvent) {
    if (!composing && !event.isComposing && event.keyCode !== 229) return;
    const input = searchField(event);
    // Let the OS finish the candidate. The panel otherwise interprets keyCode 13
    // as Replace, even when the browser marks the key as composing.
    if (input && (input === composing || event.isComposing || event.keyCode === 229)) event.stopPropagation();
  }
  function sync(event: Event) {
    const input = searchField(event);
    if (!input || (event as InputEvent).isComposing) return;
    if (event.type === 'compositionend') end(event);
    if (input === composing) return;
    const query = getSearchQuery(view.state);
    const key = input.name === 'search' ? 'search' : 'replace';
    if (query[key] !== input.value) {
      const next = new SearchQuery({...query, [key]:input.value});
      view.dispatch({effects:setSearchQuery.of(next)});
    }
  }
  const {dom} = view;
  dom.addEventListener('keydown', guard, true);
  dom.addEventListener('keyup', guard, true);
  dom.addEventListener('compositionstart', start);
  dom.addEventListener('compositionend', sync);
  dom.addEventListener('focusout', end);
  dom.addEventListener('input', sync);
  return {
    destroy() {
      dom.removeEventListener('keydown', guard, true);
      dom.removeEventListener('keyup', guard, true);
      dom.removeEventListener('compositionstart', start);
      dom.removeEventListener('compositionend', sync);
      dom.removeEventListener('focusout', end);
      dom.removeEventListener('input', sync);
    },
  };
});

export const manuscriptFind = [search(), searchInput];
