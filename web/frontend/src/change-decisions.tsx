import {useState} from 'react';
import {Check, ChevronLeft, ChevronRight} from 'lucide-react';
import {t, formatNumber} from './i18n';
import {composeChoices, type DraftChoice, type ReviewPlan} from './revision-hunks';
import {countText} from './manuscript-text';

type Props = {
  plan: ReviewPlan;
  onApply: (text: string) => Promise<void>;
  onRetry: () => void;
  onBack: () => void;
};

function contextLine(lines:string[], before:boolean) {
  let line: string | undefined;
  if (before) {
    for (let i=lines.length-1;i>=0;i--) if (lines[i].trim()) {line=lines[i]; break;}
  } else {
    line = lines.find(value => value.trim());
  }
  if (!line) return '';
  if (line.length<=120) return line;
  return before ? '…'+line.slice(-120) : line.slice(0,120)+'…';
}

/** Deliberately separate from the live editor. Switching sides and reading
 * the final preview change only component state, never the manuscript. */
export function ChangeDecisions({plan,onApply,onRetry,onBack}: Props) {
  const {sections,tail} = plan;
  const [choices, setChoices] = useState<(DraftChoice|null)[]>(() => sections.map(() => null));
  const [index, setIndex] = useState(0);
  const [result, setResult] = useState<string|null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const section = sections[index];
  const decided = choices.filter(Boolean).length;
  const final = result !== null;
  const before = contextLine(section.before,true);
  const after = contextLine(sections[index+1]?.before ?? tail,false);

  function choose(side: DraftChoice) {
    setChoices(previous => previous.map((value,i) => i===index ? side : value));
  }

  function proceed() {
    if (decided===sections.length) {
      setResult(composeChoices(plan,choices));
      return;
    }
    const next = choices.findIndex((value,i) => i>index && !value);
    setIndex(next<0 ? choices.indexOf(null) : next);
  }

  async function apply() {
    if (busy || result===null) return;
    setBusy(true);
    try {
      await onApply(result);
    } catch (reason) {
      setError(String(reason).replace(/^Error: /,''));
      setBusy(false);
    }
  }

  return <>
    <div className="decision-progress">
      <strong>{final ? t('navigation:decisionPreview') : t('navigation:decisionIndex',{
        current:formatNumber(index+1),total:formatNumber(sections.length),
      })}</strong>
      <span>{final ? t('navigation:versionCharacters',{total:formatNumber(countText(result).characters)}) :
        t('navigation:decidedChanges',{done:formatNumber(decided),total:formatNumber(sections.length)})}</span>
      {!final && <>
        <button type="button" disabled={!index} aria-label={t('navigation:previousChange')} onClick={() => setIndex(index-1)}><ChevronLeft size={16}/></button>
        <button type="button" disabled={index===sections.length-1} aria-label={t('navigation:nextChange')} onClick={() => setIndex(index+1)}><ChevronRight size={16}/></button>
      </>}
    </div>
    {final ? <div className="review-body">
      <pre tabIndex={0} dir="auto" className="version-preview decision-result">{result}</pre>
      {!result && <span className="decision-blank">{t('navigation:emptyDecision')}</span>}
    </div> : <div className="decision-block" key={index}>
      <div className="decision-context" dir="auto">{before}</div>
      <div className="decision-sides" role="group" aria-label={t('navigation:pickOneVersion')}>
        {(['editor','disk'] as const).map(side => {
          const lines = section[side];
          const line = side==='editor' ? section.editorAt : section.diskAt;
          const selected = choices[index]===side;
          return <button key={side} data-choice={side} type="button" aria-pressed={selected} onClick={() => choose(side)}>
            <span className="decision-label">
              <strong>{t(side==='editor'?'navigation:editorVersion':'navigation:diskVersionName')}</strong>
              <span>{t('navigation:startingLine',{line:formatNumber(line)})}</span>
              {selected && <Check size={17} aria-hidden="true"/>}
            </span>
            <span className="decision-text" dir="auto">{lines.length ? lines.join('\n') : ''}</span>
            {!lines.some(line => line.trim()) && <span className="decision-blank">
              {lines.length ? t('navigation:blankLines',{total:formatNumber(lines.length)}) : t('navigation:absentLines')}
            </span>}
          </button>;
        })}
      </div>
      <div className="decision-context" dir="auto">{after}</div>
    </div>}
    {error && <div className="review-warning" role="alert">
      {error} <button type="button" className="decision-retry" onClick={onRetry}>{t('navigation:reloadDiskReview')}</button>
    </div>}
    <div className="review-actions dialog-actions">
      <span>{t(final ? 'navigation:applyDecisionHint' : 'navigation:pickOneVersion')}</span>
      <button type="button" disabled={busy} onClick={() => final ? setResult(null) : onBack()}>
        {t(final ? 'navigation:backToChoices' : 'navigation:backToComparison')}
      </button>
      {final
        ? <button type="button" disabled={busy||!!error} className="primary decision-apply" onClick={apply}>
            {t(busy?'navigation:readingDiskVersion':'navigation:applyToEditor')}
          </button>
        : <button type="button" disabled={!choices[index]} className="primary decision-proceed" onClick={proceed}>
            {t(decided===sections.length ? 'navigation:decisionPreview':'navigation:nextUnresolved')}
          </button>}
    </div>
  </>;
}
