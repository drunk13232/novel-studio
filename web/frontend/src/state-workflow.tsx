import {useEffect, useRef, useState} from 'react';
import {Check, ChevronRight, ClipboardCheck, FileCheck2, GitCompareArrows, RefreshCw, ShieldCheck} from 'lucide-react';
import {api, type Content, type Task, terminal} from './api';
import {base, date, type Data, useUnsavedChanges} from './library-shared';
import {t, useUiTranslation} from './i18n';
import {useCreativeTask, TaskReceipt} from './creative-task';
import {StudioDialog} from './studio-dialog';
import {HistoricalState, StateRecovery} from './historical-state';
import './state-workflow.css';

const tr = (key: string, options?: Record<string, unknown>) => t('reliability:' + key, options);
const wt = (key: string) => t('writing:' + key);
const epistemics = ['EXPLICIT', 'CLAIM', 'BELIEF', 'INFERENCE', 'PENDING'] as const;
const decisions = ['accept', 'reject', 'pending'] as const;
const stepIcons = [ClipboardCheck, FileCheck2, GitCompareArrows, ShieldCheck];

type Fact = {
  id: string; category: string; text: string; quote: string; uncertainty?: string;
  actor?: string; epistemic: typeof epistemics[number]; decision: typeof decisions[number];
  location: number; locations: {line: number; start: number; end: number}[];
};
type Report = {
  id: string; source_path: string; source_current: boolean; etag: string;
  status: string; facts: Fact[]; unverified?: {text: string}[]; unknowns: string[];
  origin?: {source: string}; handoff?: {task_id: string};
};
type Proposal = {
  id: string; proposal_sha256: string; base_sha256: string;
  operations: {file: string; pointer: string; evidence: string; before: unknown; after: unknown}[];
  committed: {chapter: number; committed_at?: string} | null;
  valid: boolean; source_current: boolean; reason?: string;
  author_state_time?: {value: string}; observation_report_id?: string;
};
type Workflow = {
  chapter: number; current_chapter: number; current_story_time?: string; chapter_committed?:boolean;
  manuscript_status?: string; history_id?: string | null;
  final: {valid: boolean; present: boolean; reason?: string; current_status?: string;
    historical_status?: string; changed_sources?: string[]; version_id?: string};
  formal_version?: {version_id?: string; state_revision?: number; source: string};
  proposals: Proposal[];
  fact_reports: {id: string; source_current: boolean; source: string; created_at: string; status: string; count: number}[];
  pagination: {page: number; page_size: number; total: number; has_more: boolean; filter: string; snapshot: string};
  tasks: Task[];
};
type Props = {
  project: string;
  file: Content;
  reportId?: string;
  editorDirty?: boolean;
  onClose: () => void;
  onFacts: () => void;
  onLocate: (start: number, end: number, quote: string) => void;
  onCommitted: () => Promise<void>;
};

function errorText(error: unknown) {
  return (error as {technicalDetail?: string})?.technicalDetail || (error instanceof Error ? error.message : String(error));
}

type FinalArchive = {historical: {
  context_coverage: 'RECORDED' | 'UNKNOWN';
  witness: {inputs?: {state_revision: number; sources: {path: string; sha256: string}[]}};
  reports: Record<string, {reviewer: string; result: string}>;
}};

function FinalEvidence({url,source,workflow}:{url:string;source:{path:string;revision:string};workflow:Workflow}) {
  const [archive,setArchive]=useState<FinalArchive|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);
  const review=workflow.final;
  if(!workflow.chapter_committed || (!review.present&&review.historical_status!=='DAMAGED'))return null;
  async function read() {
    setLoading(true);setError('');
    try {
      const query=new URLSearchParams(source);
      setArchive(await api<FinalArchive>(`${url}/final-evidence?${query}`));
    }catch(error){setArchive(null);setError(errorText(error));}
    finally{setLoading(false);}
  }
  return <section className="state-focus-card">
    <h4>{tr('finalArchiveTitle')}</h4>
    {workflow.formal_version?.state_revision!=null&&<p>{tr('formalStateRevision',{revision:workflow.formal_version.state_revision})}</p>}
    <p>{tr('finalHistory_'+(review.historical_status||'UNKNOWN'))}</p>
    {review.current_status!=='CURRENT'&&<p>{tr('finalCurrent_'+(review.current_status||'UNKNOWN'))}</p>}
    {review.changed_sources?.length ? <ul>{review.changed_sources.map(path=><li key={path}>{path}</li>)}</ul> : null}
    {review.historical_status==='DAMAGED'&&review.reason&&<p role="alert">{review.reason}</p>}
    {review.historical_status==='VERIFIED'&&<button type="button" disabled={loading} onClick={()=>void read()}>{tr('readFinalArchive')}</button>}
    {error&&<p role="alert">{error}</p>}
    {archive&&<div>
      {archive.historical.witness.inputs ? <>
        <p>{tr('reviewBaselineRevision',{revision:archive.historical.witness.inputs.state_revision})}</p>
        <ul>{archive.historical.witness.inputs.sources.map(entry=><li key={entry.path}>{entry.path}</li>)}</ul>
      </> : <p>{tr('finalCurrent_UNKNOWN')}</p>}
      <ul>{Object.entries(archive.historical.reports).map(([kind,report])=><li key={kind}>{kind} · {report.result} · {report.reviewer}</li>)}</ul>
    </div>}
  </section>;
}

function FactCard({fact, disabled, chapter, onChange, onLocate}: {
  fact: Fact; disabled: boolean; chapter: number;
  onChange: (patch: Partial<Fact>) => void; onLocate: Props['onLocate'];
}) {
  const location = fact.locations[fact.location];
  const [showDetails, setShowDetails] = useState(false);
  return <article className="state-observation">
    <header>
      <strong>{wt('category_' + fact.category)}</strong>
      <span className="state-status">{tr('observation_' + fact.decision)}</span>
    </header>
    <p className="state-observation-text">{fact.text}</p>
    <blockquote>
      <cite>{tr('quoteLocation', {chapter, line: location.line})}</cite>
      <div>{fact.quote}</div>
      <button type="button" onClick={() => onLocate(location.start, location.end, fact.quote)}>{wt('locateEvidence')}</button>
    </blockquote>
    <details open={showDetails} onToggle={event => setShowDetails(event.currentTarget.open)} className="state-observation-details">
      <summary>{wt('epistemic_' + fact.epistemic)}</summary>
      {fact.uncertainty && <p>{fact.uncertainty}</p>}
      {showDetails && !disabled && <>
        <label>{wt('factText')}
          <textarea rows={2} maxLength={1500} value={fact.text} onChange={e => onChange({text: e.target.value})}/>
        </label>
        <div className="state-fields">
          <label>{wt('classification')}
            <select value={fact.epistemic} onChange={e => onChange({epistemic: e.target.value as Fact['epistemic']})}>
              {epistemics.map(value => <option key={value} value={value}>{wt('epistemic_' + value)}</option>)}
            </select>
          </label>
          {fact.locations.length > 1 && <label>{wt('evidenceLocation')}
            <select value={fact.location} onChange={e => onChange({location: Number(e.target.value)})}>
              {fact.locations.map((entry, index) => <option key={entry.start} value={index}>{wt('line')} {entry.line}</option>)}
            </select>
          </label>}
        </div>
      </>}
    </details>
    <div className="state-controls" role="group" aria-label={tr('observationDecision')}>
      {decisions.map(value => <button type="button" key={value} disabled={disabled} aria-pressed={fact.decision === value}
        onClick={() => onChange({decision: value})}>{tr('observation_' + value)}</button>)}
    </div>
  </article>;
}

function DiffContents({proposal}: {proposal: Proposal}) {
  return <div className="state-changes">
    <p>{tr('diffHelp')}</p>
    {proposal.operations.length === 0 && <p>{tr('noOperations')}</p>}
    {proposal.operations.map((op, index) => <details open={index === 0 ? true : undefined} key={op.file + op.pointer + index}>
      <summary>{tr('changeNumber', {count: index + 1})} <code>{op.file} · {op.pointer}</code></summary>
      <blockquote>{op.evidence}</blockquote>
      <div className="state-diff-values">
        <div><strong>{tr('before')}</strong><pre>{JSON.stringify(op.before, null, 2)}</pre></div>
        <div><strong>{tr('after')}</strong><pre>{JSON.stringify(op.after, null, 2)}</pre></div>
      </div>
    </details>)}
    <details className="state-receipt"><summary>{tr('receiptDetail')}</summary><code>SHA-256 {proposal.proposal_sha256}</code></details>
  </div>;
}

export default function StateWorkflow(props: Props) {
  useUiTranslation(['reliability', 'writing', 'common']);
  const {project, file} = props;
  const [row, setRow] = useState<Workflow | null>(null);
  const [reportId, setReportId] = useState(props.reportId || '');
  const [report, setReport] = useState<Report | null>(null);
  const [observation, setObservation] = useState(0);
  const [editing, setEditing] = useState(false);
  const [independent, setIndependent] = useState(false);
  const [selected, setSelected] = useState('');
  const [dirty, setDirty] = useState(false);
  const [time, setTime] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState('');
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const [notice, setNotice] = useState('');
  const [discardPrompt, setDiscardPrompt] = useState(false);
  const requests = useRef(0);
  const reportRequests = useRef(0);
  const saving = useRef(false);
  const source = {path: file.path, revision: file.etag};
  const writing = base(project) + '/writing-assist';
  const url = writing + '/state-workflow';

  const running = !!task && !terminal(task.status);
  const single = row?.chapter === 0;
  const historical = !!row && !single && (row.chapter_committed ?? row.chapter <= row.current_chapter);
  const historyAvailable = historical && (row?.history_id || file.editable && file.path.split('/').at(-1)?.startsWith('manual-'));
  const outOfOrder = !!row && row.chapter > row.current_chapter + 1;
  const accepted = report?.facts.filter(fact => fact.decision === 'accept').length || 0;
  const rejected = report?.facts.filter(fact => fact.decision === 'reject').length || 0;
  const pending = (report?.facts.length || 0) - accepted - rejected;
  const activeFact = report?.facts[observation];
  const requireReview = !!report && (report.status === 'PROPOSED' || editing || dirty);
  const diff = row?.proposals.find(item => item.id === selected);
  const committed = !!diff?.committed;
  const stale = !!report && !report.source_current;
  const currentPhase = committed || diff?.valid ? 3 : diff ? 2 : requireReview || (!report && !independent) ? 0 : !row?.final.valid ? 1 : 2;
  const disabled = busy || running || props.editorDirty || historical || outOfOrder || single;
  useUnsavedChanges(dirty, wt('unsavedFactReview'));

  async function readReport(id: string) {
    const ticket = ++reportRequests.current;
    if (!id) {setReport(null);return;}
    setLoadingReport(true);
    try {
      const next = await api<Report>(writing + '/facts/' + id);
      if (ticket !== reportRequests.current) return;
      if (next.source_path !== file.path) throw new Error(tr('reportWrongChapter'));
      setReport(next);
      setObservation(0);
      setDirty(false);
      setEditing(false);
    } finally {
      if (ticket === reportRequests.current) setLoadingReport(false);
    }
  }

  async function load(id = reportId, page = 0, filter = 'all', snapshot = '', preferred = '', autoSelect = false) {
    const ticket = ++requests.current;
    const query = new URLSearchParams({...source, page: String(page), filter, snapshot, report_id: id});
    const value = await api<Workflow>(url + '?' + query).catch(error => {
      if (ticket === requests.current && (error as {code?: string})?.code === 'STATE_TRANSACTION_PENDING') {
        setNeedsRecovery(true);setRow(null);
      }
      throw error;
    });
    if (ticket !== requests.current) return;
    setNeedsRecovery(false);
    setRow(value);
    setConfirmed(false);
    const activeTask = value.tasks.find(item => !terminal(item.status));
    setTask(activeTask || value.tasks.at(-1) || null);
    const byReport = id ? value.proposals.filter(item => item.observation_report_id === id) : value.proposals;
    const next = byReport.find(item => item.id === preferred) ||
      byReport.find(item => item.committed) || byReport.find(item => item.valid) || byReport.at(-1);
    setSelected(old => next?.id && (preferred || !byReport.some(item => item.id === old)) ? next.id : byReport.some(item => item.id === old) ? old : '');
    const latest = next?.observation_report_id || (!next && value.fact_reports.find(item => item.source_current)?.id);
    if (autoSelect && !id && latest) {
      setReportId(latest);
      await readReport(latest);
    }
  }

  async function act(fn: () => Promise<unknown>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {await fn();}
    catch (failure) {setError(errorText(failure));}
    finally {saving.current = false;setBusy(false);}
  }

  useEffect(() => {
    let alive = true;
    async function initial() {
      await load(props.reportId || '', 0, 'all', '', '', true);
      if (alive && props.reportId) await readReport(props.reportId);
    }
    void initial().catch(error => {if (alive) setError(errorText(error));});
    return () => {alive=false;requests.current++;reportRequests.current++;};
  }, []);

  const progress = useCreativeTask(project, task, value => {
    setTask(value);
    const refresh = async () => {
      const proposalId = value.result?.proposal_id;
      await load(reportId, 0, 'all', '', typeof proposalId === 'string' ? proposalId : '');
      if (reportId && !dirty) await readReport(reportId);
      if (value.error) setError(value.error);
    };
    void refresh().catch(failure => setError(errorText(failure)));
  });

  function close() {
    if (dirty) {setDiscardPrompt(true);return;}
    props.onClose();
  }

  async function chooseReport(id: string) {
    setReportId(id);
    setReport(null);
    setIndependent(!id);
    setDiscardPrompt(false);
    setTime('');
    await load(id);
    if (id) await readReport(id);
  }

  function update(id: string, patch: Partial<Fact>) {
    if (!report) return;
    setDirty(true);
    setReport({...report, facts: report.facts.map(fact => fact.id === id ? {...fact, ...patch} : fact)});
  }

  async function saveReview() {
    if (!report) return;
    setSavingReport(true);
    try {
      const next = await api<Report>(writing + '/facts/' + report.id, {
        etag: report.etag,
        items: report.facts.map(fact => ({
          fact_id: fact.id, decision: fact.decision, text: fact.text, epistemic: fact.epistemic, location: fact.location,
        })),
      }, 'PUT');
      setReport(next);
      setDirty(false);
      setEditing(false);
      setDiscardPrompt(false);
      setNotice(wt('reviewSaved'));
    } finally {setSavingReport(false);}
  }

  async function stage(stageName: 'final' | 'memory' | 'validate') {
    const next = await api<Task>(url + '/stage', {
      ...source, stage: stageName,
      story_time: stageName === 'memory' ? time.trim() : '',
      proposal_id: stageName === 'validate' ? selected : null,
    }, 'POST');
    setTask(next);
  }

  async function handoff() {
    if (!report) {await stage('memory');return;}
    const next = await api<Task>(writing + '/facts/' + report.id + '/handoff', {
      etag: report.etag, confirm: true, story_time: time.trim(),
    }, 'POST');
    setTask(next);
    await readReport(report.id);
  }

  async function commit() {
    if (!diff?.valid || !confirmed) return;
    const response = await api<{workflow: Workflow}>(url + '/commit', {
      ...source, proposal_id: diff.id, proposal_sha256: diff.proposal_sha256,
      base_sha256: diff.base_sha256, confirm: true,
    }, 'POST');
    setRow(response.workflow);
    setConfirmed(false);
    setNotice(tr('commitSaved', {chapter: row?.chapter}));
    await props.onCommitted();
  }

  const labels = ['stepEvidence', 'stepFinal', 'stepDiff', 'stepCommit'];
  const showReview = !!report && (requireReview || stale);
  const finishedReview = !!report && !showReview;
  const blockedReview = !!report && !showReview && accepted === 0;
  const hasMemoryFailure = !!report?.handoff && task?.id === report.handoff.task_id && ['FAILED', 'CANCELLED', 'INTERRUPTED'].includes(task.status);
  const needsFinal = row && !row.final.valid && !historical && !single && !stale && !requireReview && !blockedReview && (!!report || independent);
  const showTime = row && row.final.valid && !historical && !single && !stale && !requireReview && !blockedReview
    && (independent || !!report) && ((!diff && (!report?.handoff || hasMemoryFailure)) || hasMemoryFailure);
  const result = task?.result as Data | undefined;
  return <StudioDialog title={tr('chapterStateTitle')} className="creative-state-dialog state-review-dialog" onClose={close}>
    <section className="state-workflow" data-reliability="state" aria-busy={busy || loadingReport}>
      {!row && !error && <p role="status">{t('common:loading')}</p>}
      {row && <>
        <header className="state-overview">
          <div>
            <h3>{single ? tr('singleEvidence') : tr('chapterHeading', {chapter: row.chapter})}</h3>
            <p>{tr('committedProgress', {chapter: row.current_chapter})}</p>
          </div>
          <button type="button" aria-label={tr('refresh')} title={tr('refresh')} disabled={busy || dirty} onClick={() => void act(async () => {
            await load();if (reportId) await readReport(reportId);
          })}><RefreshCw aria-hidden="true" size={16}/></button>
        </header>
        {!single && !historyAvailable && <ol className="state-steps" aria-label={tr('reviewSteps')}>
          {labels.map((key, index) => {
            const Icon = index < currentPhase || committed ? Check : stepIcons[index];
            return <li key={key} aria-current={index === currentPhase ? 'step' : undefined} data-done={index < currentPhase || committed}>
              <Icon size={17} aria-hidden="true"/><span>{tr(key)}</span>
            </li>;
          })}
        </ol>}
      </>}
      {error && <div role="alert" className="studio-alert state-feedback">{error}</div>}
      {needsRecovery && <StateRecovery url={url} onRecovered={async () => {
        await load();setError('');await props.onCommitted();
      }}/>}
      {notice && <p role="status" className="studio-notice state-feedback">{notice}</p>}
      {discardPrompt && <section className="state-focus-card" role="alert">
        <p>{tr('discardReviewHelp')}</p>
        <div className="state-controls">
          <button className="primary" onClick={() => setDiscardPrompt(false)}>{tr('keepReviewing')}</button>
          <button onClick={props.onClose}>{tr('discardReview')}</button>
        </div>
      </section>}
      {row && <>
        {props.editorDirty && <p className="studio-alert">{tr('saveChapterFirst')}</p>}
        {stale && <p className="studio-alert">{wt('staleFacts')}</p>}
        {row.fact_reports.length > 0 && <div className="state-report-chooser">
          <label>{tr('reviewSource')}
            <select value={reportId} disabled={busy || dirty || running} onChange={e => void act(() => chooseReport(e.target.value))}>
              <option value="">{tr('standaloneState')}</option>
              {row.fact_reports.map(item => <option key={item.id} value={item.id}>
                {item.source === 'WORKBUDDY' ? 'WorkBuddy' : 'Novel Studio'} · {date(item.created_at)} · {tr('factsCount', {count: item.count})}{!item.source_current ? ' · ' + tr('stale') : ''}
              </option>)}
            </select>
          </label>
        </div>}
        {showReview && report && <section className="state-phase">
          <div className="state-phase-heading">
            <div><h4>{tr('stepEvidence')}</h4><p>{tr('evidenceHelp')}</p></div>
            <span className="state-status">{tr('pendingEvidenceCount', {count: pending})}</span>
          </div>
          {activeFact && <>
            <div className="state-observation-nav">
              <label>{tr('chooseObservation')}
                <select value={observation} onChange={e => setObservation(Number(e.target.value))}>
                  {report.facts.map((fact, index) => <option key={fact.id} value={index}>
                    {index + 1} · {wt('category_' + fact.category)} · {tr('observation_' + fact.decision)}
                  </option>)}
                </select>
              </label>
              <div className="state-controls">
                <button disabled={observation === 0} onClick={() => setObservation(observation - 1)}>{tr('previousObservation')}</button>
                <button disabled={observation + 1 === report.facts.length} onClick={() => setObservation(observation + 1)}>{tr('nextObservation')}</button>
              </div>
            </div>
            <FactCard key={activeFact.id} fact={activeFact} chapter={row.chapter}
              disabled={busy || stale || !!props.editorDirty || !!report.handoff || historical}
              onChange={patch => update(activeFact.id, patch)}
              onLocate={(start, end, quote) => {
                if (dirty) {setError(tr('saveReviewToLocate'));return;}
                if (stale || props.editorDirty) {setError(wt('staleFacts'));return;}
                props.onClose();props.onLocate(start, end, quote);
              }}/>
          </>}
          {!!report.unknowns.length && <details><summary>{tr('unknowns')}</summary><ul>{report.unknowns.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
          {!!report.unverified?.length && <p role="alert">{wt('unverifiedQuotes')} {report.unverified.length}</p>}
          <div className="state-controls state-primary-row">
            {!report.handoff && !historical && <button className="primary" disabled={busy || !dirty || stale || !!props.editorDirty || report.facts.some(f => !f.text.trim())}
              onClick={() => void act(saveReview)}>{savingReport ? t('common:loading') : wt('saveFactReview')}</button>}
            {editing && <button disabled={dirty} onClick={() => setEditing(false)}>{tr('backToState')}</button>}
          </div>
        </section>}
        {finishedReview && report && <div className="state-reviewed">
          <Check size={17} aria-hidden="true"/>
          <span>{tr('reviewTally', {accepted, rejected, pending})}</span>
          <button disabled={busy || running} onClick={() => setEditing(true)}>
            {tr(report.handoff || historical ? 'inspectReview' : 'editReview')}
          </button>
        </div>}
        {!historical && !report && !reportId && !independent && !diff && <section className="state-focus-card">
          <h4>{tr('emptyReview')}</h4>
          <p>{tr('emptyReviewHint')}</p>
          <div className="state-controls">
            <button className="primary" onClick={props.onFacts}>{tr('reviewFacts')}</button>
            {!single && !historical && <button onClick={() => setIndependent(true)}>{tr('standaloneState')}</button>}
          </div>
        </section>}
        {outOfOrder && <p className="state-note">{tr('priorChapter', {chapter: row.chapter - 1})}</p>}
        {historical && !committed && <p className="state-note">{tr('chapterCommitted')}</p>}
        {historyAvailable &&
          <HistoricalState project={project} url={url} source={source} existingId={row.history_id}
            canPreview={file.editable && row.manuscript_status !== 'FORMAL'}
            disabled={!!props.editorDirty || dirty || busy}
            onChanged={async () => {await load();await props.onCommitted();}}/>}
        <FinalEvidence key={props.file.path+'#'+props.file.etag} url={url} source={source} workflow={row}/>
        {needsFinal && <section className="state-focus-card">
          <h4>{tr('stepFinal')}</h4>
          <p>{tr('finalHelp')}</p>
          {row.final.reason && <p className="state-note">{row.final.reason}</p>}
          <button className="primary" disabled={disabled} onClick={() => void act(() => stage('final'))}>{tr('runFinalNow')}<ChevronRight size={16} aria-hidden="true"/></button>
        </section>}
        {showTime && <section className="state-focus-card">
          <h4>{tr('prepareDiff')}</h4>
          <p>{tr('memoryHandoffHelp')}</p>
          <label>{tr('stateTime')}
            <input value={time} onChange={e => setTime(e.target.value)} placeholder="2041-10-05T01:30:00+08:00" disabled={busy || running}/>
          </label>
          <p className="state-note">{tr('timeHelp', {time: row.current_story_time || '—'})}</p>
          <button className="primary" disabled={disabled || !time.trim()} onClick={() => void act(handoff)}>
            {tr(report ? 'sendMemory' : 'runMemoryNow')}<ChevronRight size={16} aria-hidden="true"/>
          </button>
        </section>}
        {blockedReview && <p className="state-note">{tr('noAcceptedEvidence')}</p>}
        {diff && !stale && !requireReview && <section className="state-phase">
          <div className="state-phase-heading">
            <div>
              <h4>{tr(committed ? 'committed' : 'stepDiff')}</h4>
              <p>{diff.author_state_time?.value || ''}</p>
            </div>
            <span className="state-status">{tr(committed ? 'committed' : diff.valid ? 'validated' : !diff.source_current ? 'stale' : 'notValidated')}</span>
          </div>
          {!diff.valid && !committed && diff.reason && <p className="state-note">{diff.reason}</p>}
          <DiffContents key={diff.id} proposal={diff}/>
          {!committed && (!diff.valid ? <div className="state-primary-row">
            <button className={showTime ? '' : 'primary'} disabled={disabled || !diff.source_current} onClick={() => void act(() => stage('validate'))}>{tr('validateNow')}</button>
          </div> : <section className="state-confirm">
            <h4>{tr('stepCommit')}</h4>
            <label><input type="checkbox" checked={confirmed} disabled={disabled} onChange={e => setConfirmed(e.target.checked)}/>{tr('confirmState')}</label>
            <button className="primary" disabled={disabled || !confirmed} onClick={() => void act(commit)}>{tr('commitNow')}</button>
          </section>)}
        </section>}
        {row.pagination.total > 0 && <details className="state-history">
          <summary>{tr('allProposals')} · {row.pagination.total}</summary>
          <div className="state-fields">
            <label>{tr('proposalFilter')}<select value={row.pagination.filter} disabled={busy || dirty} onChange={e => void act(() => load(reportId, 0, e.target.value))}>
              <option value="all">{tr('allProposals')}</option><option value="pending">{tr('pendingProposals')}</option><option value="committed">{tr('committed')}</option>
            </select></label>
            <label>{tr('selectProposal')}<select value={selected} disabled={busy || dirty || running} onChange={e => {
              setSelected(e.target.value);setConfirmed(false);
            }}>
              <option value="">{tr('choose')}</option>
              {row.proposals.map(item => <option key={item.id} value={item.id}>{item.id}{item.committed ? ' · ' + tr('committed') : ''}</option>)}
            </select></label>
          </div>
          <div className="state-controls">
            <button disabled={busy || dirty || !row.pagination.page} onClick={() => void act(() => load(reportId, row.pagination.page - 1, row.pagination.filter, row.pagination.snapshot))}>{tr('previousPage')}</button>
            <span>{row.pagination.page + 1} / {Math.max(1, Math.ceil(row.pagination.total / row.pagination.page_size))}</span>
            <button disabled={busy || dirty || !row.pagination.has_more} onClick={() => void act(() => load(reportId, row.pagination.page + 1, row.pagination.filter, row.pagination.snapshot))}>{tr('nextPage')}</button>
          </div>
        </details>}
      </>}
      {task && <div className="state-task" role="status">
        <strong>{tr('task_' + task.status)}</strong>
        {running && <p>{progress || tr('taskRunning')}</p>}
        {task.error && !error && <p>{task.error}</p>}
        {task.ai_metadata && <TaskReceipt task={task}/>}
        {Array.isArray(result?.skill_proof) && <details><summary>{tr('methods')}</summary>{result.skill_proof.map((item: Data) => <p key={item.id}>{item.id} · SHA-256 {item.sha256}</p>)}</details>}
        {running && <button onClick={() => void act(async () => {
          const value = await api<Task>(base(project) + '/tasks/' + task.id + '/cancel', {}, 'POST');
          setTask(value);await load();
        })}>{tr('stop')}</button>}
      </div>}
    </section>
  </StudioDialog>;
}

