import {useState} from 'react';
import {t} from './i18n';

const tr = (key: string, options?: Record<string, unknown>) => t('reliability:' + key, options);
const bases = ['EXPLICIT', 'CLAIM', 'BELIEF', 'INFERENCE', 'PENDING'] as const;

type Explanation = {interpretation?: string; reason?: string};
type Operation = Explanation & {
  file: string; pointer: string; evidence: string; before: unknown; after: unknown;
};
type Observation = Explanation & {
  text: string; evidence: string; basis?: typeof bases[number];
};
type ReviewFinding = {priority: string; message: string; evidence: string};
export type ProposalEvidence = {
  id: string; proposal_sha256: string; operations: Operation[];
  observations?: Record<string, Observation[]>;
  review?: {result: string; findings: ReviewFinding[]};
  author_correction?: {parent_proposal_id: string; reason: string} | null;
};
export type ProposalEdits = {
  proposal_id: string; proposal_sha256: string; operations: Operation[];
  observations?: Record<string, Observation[]>; reason: string;
};

function ExplanationText({row}: {row: Explanation}) {
  return <>
    {row.interpretation && <p><strong>{tr('candidateInterpretation')}</strong> {row.interpretation}</p>}
    {row.reason && <p><strong>{tr('candidateReason')}</strong> {row.reason}</p>}
  </>;
}

export function ProposalReview({proposal}: {proposal: ProposalEvidence}) {
  return <div className="state-changes">
    <p>{tr('diffHelp')}</p>
    {!!proposal.review?.findings?.length && <ul>
      {proposal.review.findings.map((row, index) => <li key={index}>
        <p><strong>{row.priority}</strong> {row.message}</p>
        {row.evidence && <blockquote>{row.evidence}</blockquote>}
      </li>)}
    </ul>}
    {proposal.author_correction && <p>
      <strong>{tr('authorCorrectionReason')}</strong> {proposal.author_correction.reason}
      {' · '}<code>{proposal.author_correction.parent_proposal_id}</code>
    </p>}
    {proposal.operations.length === 0 && <p>{tr('noOperations')}</p>}
    {proposal.operations.map((op, index) => <details open={index === 0 ? true : undefined} key={op.file + op.pointer + index}>
      <summary>{tr('changeNumber', {count: index + 1})} <code>{op.file} · {op.pointer}</code></summary>
      <blockquote>{op.evidence}</blockquote>
      <ExplanationText row={op}/>
      <div className="state-diff-values">
        <div><strong>{tr('before')}</strong><pre>{JSON.stringify(op.before, null, 2)}</pre></div>
        <div><strong>{tr('after')}</strong><pre>{JSON.stringify(op.after, null, 2)}</pre></div>
      </div>
    </details>)}
    {Object.entries(proposal.observations ?? {}).filter(([, rows]) => rows.length).map(([key, rows]) =>
      <details key={key}>
        <summary>{tr('observation_' + key)} · {rows.length}</summary>
        {rows.map((row, index) => <article key={index}>
          <p>{row.basis && t('writing:epistemic_' + row.basis) + ' · '}{row.text}</p>
          <blockquote>{row.evidence}</blockquote>
          <ExplanationText row={row}/>
        </article>)}
      </details>)}
    <details className="state-receipt"><summary>{tr('receiptDetail')}</summary><code>SHA-256 {proposal.proposal_sha256}</code></details>
  </div>;
}

type EditableOperation = Omit<Operation, 'before' | 'after'> & {before: string; after: string};
const freshOperation: EditableOperation = {file: '', pointer: '', evidence: '', before: 'null', after: 'null'};
const freshObservation: Observation = {text: '', evidence: '', basis: 'PENDING'};

export function ProposalCorrection({proposal, disabled, onSave}: {
  proposal: ProposalEvidence; disabled: boolean; onSave: (changes: ProposalEdits) => void;
}) {
  const [open, setOpen] = useState(false);
  const [operations, setOperations] = useState(() => proposal.operations.map(op => ({
    ...op, before: JSON.stringify(op.before, null, 2) ?? 'null', after: JSON.stringify(op.after, null, 2) ?? 'null',
  })));
  const [observations, setObservations] = useState(proposal.observations);
  const [operationIndex, chooseOperation] = useState(0);
  const [category, chooseCategory] = useState('');
  const [observationIndex, chooseObservation] = useState(0);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const operation = operations[operationIndex];
  const group = observations?.[category] ?? [];
  const observation = group[observationIndex];

  function changeOperation(patch: Partial<EditableOperation>) {
    setOperations(rows => rows.map((row, i) => i === operationIndex
      ? {...row, ...patch, interpretation: undefined, reason: undefined}
      : row));
  }

  function changeObservation(patch: Partial<Observation>) {
    setObservations(prior => ({...prior, [category]: group.map((row, i) => i === observationIndex
      ? {...row, ...patch, interpretation: undefined, reason: undefined}
      : row)}));
  }

  function save() {
    let parsed: Operation[];
    try {
      parsed = operations.map(op => ({...op, before: JSON.parse(op.before), after: JSON.parse(op.after)}));
    } catch {
      setError(tr('correctionInvalidJson'));
      return;
    }
    setError('');
    onSave({proposal_id: proposal.id, proposal_sha256: proposal.proposal_sha256,
            operations: parsed, observations, reason: reason.trim()});
  }

  if (!open) return <button type="button" disabled={disabled} onClick={() => setOpen(true)}>{tr('correctProposal')}</button>;
  return <section className="state-focus-card state-correction">
    <p>{tr('correctProposalHelp')}</p>
    <label>{tr('correctionSection')}
      <select value={category} disabled={disabled} onChange={event => {
        chooseCategory(event.target.value);
        chooseObservation(0);
      }}>
        <option value="">{tr('correctionOperations')}</option>
        {Object.keys(observations ?? {}).map(key => <option key={key} value={key}>{tr('observation_' + key)}</option>)}
      </select>
    </label>
    {category ? <>
      {observation && <>
        <label>{tr('candidateFact')}<select value={observationIndex} disabled={disabled}
          onChange={event => chooseObservation(Number(event.target.value))}>
          {group.map((row, i) => <option key={i} value={i}>{i + 1} · {row.text.slice(0, 45)}</option>)}
        </select></label>
        <label>{tr('candidateBasis')}<select disabled={disabled} value={observation.basis ?? ''}
          onChange={event => changeObservation({basis: (event.target.value || undefined) as Observation['basis']})}>
          <option value="">—</option>
          {bases.map(basis => <option key={basis} value={basis}>{t('writing:epistemic_' + basis)}</option>)}
        </select></label>
        <label>{tr('candidateFact')}<textarea disabled={disabled} rows={2} maxLength={1200}
          value={observation.text} onChange={event => changeObservation({text: event.target.value})}/></label>
        <label>{tr('candidateQuote')}<textarea disabled={disabled} rows={2} maxLength={1600}
          value={observation.evidence} onChange={event => changeObservation({evidence: event.target.value})}/></label>
      </>}
      <div className="state-controls">
        <button type="button" disabled={disabled || group.length >= 40} onClick={() => {
          setObservations(prior => ({...prior, [category]: [...group, freshObservation]}));
          chooseObservation(group.length);
        }}>{tr('addCandidate')}</button>
        {observation && <button type="button" disabled={disabled} onClick={() => {
          setObservations(prior => ({...prior, [category]: group.filter((_, i) => i !== observationIndex)}));
          chooseObservation(Math.max(0, observationIndex - 1));
        }}>{tr('removeCandidate')}</button>}
      </div>
    </> : <>
      {operation && <>
        <label>{tr('correctionOperations')}<select disabled={disabled} value={operationIndex}
          onChange={event => chooseOperation(Number(event.target.value))}>
          {operations.map((row, i) => <option key={i} value={i}>{i + 1} · {row.file}{row.pointer}</option>)}
        </select></label>
        <div className="state-diff-values">
          <label>{tr('operationFile')}<input disabled={disabled} value={operation.file}
            onChange={event => changeOperation({file: event.target.value})}/></label>
          <label>{tr('operationPointer')}<input disabled={disabled} value={operation.pointer}
            onChange={event => changeOperation({pointer: event.target.value})}/></label>
          <label>{tr('before')} JSON<textarea disabled={disabled} rows={4} value={operation.before}
            onChange={event => changeOperation({before: event.target.value})}/></label>
          <label>{tr('after')} JSON<textarea disabled={disabled} rows={4} value={operation.after}
            onChange={event => changeOperation({after: event.target.value})}/></label>
        </div>
        <label>{tr('candidateQuote')}<textarea disabled={disabled} rows={2} maxLength={1600}
          value={operation.evidence} onChange={event => changeOperation({evidence: event.target.value})}/></label>
      </>}
      <div className="state-controls">
        <button type="button" disabled={disabled || operations.length >= 80} onClick={() => {
          setOperations(rows => [...rows, freshOperation]);
          chooseOperation(operations.length);
        }}>{tr('addCandidate')}</button>
        {operation && <button type="button" disabled={disabled} onClick={() => {
          setOperations(rows => rows.filter((_, i) => i !== operationIndex));
          chooseOperation(Math.max(0, operationIndex - 1));
        }}>{tr('removeCandidate')}</button>}
      </div>
    </>}
    <label>{tr('authorCorrectionReason')}<textarea disabled={disabled} rows={2} maxLength={1600}
      value={reason} onChange={event => setReason(event.target.value)}/></label>
    {error && <p role="alert">{error}</p>}
    <div className="state-controls">
      <button className="primary" type="button" disabled={disabled || !reason.trim()} onClick={save}>{tr('saveCorrection')}</button>
      <button type="button" disabled={disabled} onClick={() => setOpen(false)}>{t('common:close')}</button>
    </div>
  </section>;
}
