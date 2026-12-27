import {useEffect, useId, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {ChevronLeft, ChevronRight, Search} from 'lucide-react';
import {formatNumber, t} from './i18n';
import {findParagraphs, paragraphAt, paragraphExcerpt, paragraphsOf, type Paragraph} from './paragraph-navigation';
import {StudioDialog} from './studio-dialog';
import './paragraph-dialog.css';

const PAGE = 8;

type Props = {
  body: string;
  head: number;
  onJump: (from:number, to:number) => void;
  onClose: () => void;
};

export function ParagraphDialog({body, head, onJump, onClose}: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const jumping = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => paragraphsOf(body), [body]);
  const current = paragraphAt(rows, head);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(Math.max(0,current));
  const matches = useMemo(() => findParagraphs(rows, query), [rows,query]);
  const start = Math.floor(active/PAGE) * PAGE;
  const end = Math.min(start+PAGE, matches.length);
  const selected = matches[active];

  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus({preventScroll:true}));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});
  }, [active, matches]);

  function jump(row: Paragraph) {
    jumping.current = true;
    const from = row.from + (row.hit ?? 0);
    onJump(from, from + (row.length ?? 0));
  }

  function move(index: number) {
    if (!matches.length) return;
    setActive(Math.min(Math.max(index,0),matches.length-1));
    input.current?.focus({preventScroll:true});
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    switch (event.key) {
      case 'Enter': if (selected) jump(selected); break;
      case 'ArrowDown': move(active+1); break;
      case 'ArrowUp': move(active-1); break;
      case 'PageDown': move(active+PAGE); break;
      case 'PageUp': move(active-PAGE); break;
      case 'Home': if (query) return; move(0); break;
      case 'End': if (query) return; move(rows.length-1); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return <StudioDialog title={t('navigation:paragraphNavigation')} onClose={onClose} className="paragraph-dialog"
    onCloseAutoFocus={event => {
      // Cancel returns to the opener. A completed jump transfers focus to the editor.
      if (jumping.current) event.preventDefault();
    }}>
    <div className="paragraph-query">
      <Search size={17} aria-hidden="true"/>
      <input ref={input} role="combobox" aria-autocomplete="list" aria-expanded={true}
        aria-controls={id} aria-activedescendant={selected ? id+'-'+selected.number : undefined}
        aria-label={t('navigation:paragraphQuery')} placeholder={t('navigation:paragraphQuery')}
        value={query} spellCheck={false} autoComplete="off" maxLength={128}
        onChange={event => {
          const value = event.target.value;
          setQuery(value);
          setActive(value.trim() ? 0 : Math.max(0,current));
        }} onKeyDown={onKeyDown}/>
      <span>{t('navigation:paragraphTotal',{total:formatNumber(rows.length)})}</span>
    </div>
    <div ref={list} className="paragraph-results" role="listbox" id={id} aria-label={t('navigation:paragraphNavigation')}>
      {matches.slice(start,end).map((row,i) => {
        const excerpt = paragraphExcerpt(row);
        return <div key={row.number} id={id+'-'+row.number} role="option" aria-selected={active===start+i}
          aria-posinset={start+i+1} aria-setsize={matches.length} onClick={() => jump(row)}>
          <span className="paragraph-number">{t('navigation:paragraphNumber',{number:row.number})}</span>
          <span className="paragraph-excerpt" dir="auto">{excerpt.before}{excerpt.match && <mark>{excerpt.match}</mark>}{excerpt.after}</span>
          {row.number===current+1 && <span className="paragraph-current">{t('navigation:paragraphCurrent')}</span>}
        </div>;
      })}
    </div>
    {!matches.length && <p className="paragraph-empty" role="status">
      {t(rows.length?'navigation:paragraphNoResults':'navigation:noParagraphs')}
    </p>}
    <div className="paragraph-footer">
      <span className="paragraph-hint">{t('navigation:paragraphKeys')}</span>
      <span className="paragraph-page" aria-live="polite">{matches.length
        ? t('navigation:paragraphRange',{first:formatNumber(start+1),last:formatNumber(end),total:formatNumber(matches.length)}) : ''}</span>
      <button type="button" disabled={!start} onClick={() => move(active-PAGE)}
        aria-label={t('navigation:previousParagraphs')} title={t('navigation:previousParagraphs')}><ChevronLeft size={15}/></button>
      <button type="button" disabled={end>=matches.length} onClick={() => move(active+PAGE)}
        aria-label={t('navigation:nextParagraphs')} title={t('navigation:nextParagraphs')}><ChevronRight size={15}/></button>
      <button type="button" className="primary paragraph-jump" disabled={!selected}
        onClick={() => selected && jump(selected)}>{t('navigation:jumpParagraph')}</button>
    </div>
  </StudioDialog>;
}
