import {useEffect, useRef, useState} from 'react';
import {api, terminal, type Task} from './api';
import {TaskReceipt, useCreativeTask} from './creative-task';
import {t} from './i18n';
import {ProposalCorrection, ProposalReview, type ProposalEdits, type ProposalEvidence} from './state-proposal-editor';

const tr = (key: string, options?: Record<string, unknown>) => t('reliability:' + key, options);
type Source = {path: string; revision: string; version_id?: string};
type Impact = {
  kind: string; domain: string; quote?: string; line?: number; path?: string; revision?: string;
  pointer?: string; file?: string; dependency?: string; expected?: unknown; actual?: unknown;
};
type Chapter = {
  chapter: number; chapter_id: string; title?: string; impact: string; action: string; evidence: Impact[];
  proposal_id?: string; original_proposal_id?: string;
};
type Stage = 'final' | 'memory' | 'validate';
type Work = {
  id: string; status: 'REVIEW' | 'READY' | 'STALE' | 'ACTIVATED' | 'REVERTED';
  chapters: Chapter[]; links_truncated: boolean; base_revision: number; target_chapter: number;
  approval_sha256?: string; rollback_sha256?: string;
  changes?: {through_chapter: number; total: number; truncated: boolean;
    rows: {file: string; pointer: string; domain: string; before: unknown; after: unknown}[]};
  next?: {chapter: number; stage: Stage; story_time: string; source: Source; working_versions: Source[];
    proposal?: ProposalEvidence;
    task_id?: string; review_failed: boolean; findings: {kind: string; priority: string; message: string; evidence: string}[]};
};
type Evidence = {edition_id: string; proposal_id: string; formal_version: {version_id: string};
  reports: Record<string, {reviewer: string; result: string}>; diff_review: {reviewer: string; result: string}};
type RecoveryPlan = {sha256: string; state_revision: number; action: string};

function message(error: unknown) {
  return (error as {technicalDetail?: string})?.technicalDetail || String(error);
}

function value(item: unknown) {
  return typeof item === 'string' ? item : JSON.stringify(item) ?? '—';
}

export function StateRecovery({url, onRecovered}: {url: string; onRecovered: () => Promise<void>}) {
  const [plan, setPlan] = useState<RecoveryPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function recover() {
    setBusy(true);setError('');
    try {
      if (plan) {
        await api(url + '/recovery', {confirm: true, approval_sha256: plan.sha256}, 'POST');
        setPlan(null);await onRecovered();
      } else {
        const result = await api<{pending: RecoveryPlan | null}>(url + '/recovery');
        if (!result.pending) await onRecovered();
        else setPlan(result.pending);
      }
    } catch (failure) {setError(message(failure));}
    finally {setBusy(false);}
  }
  return <section className="state-focus-card">
    <h4>{tr('historyRecoveryTitle')}</h4>
    {plan && <p>{tr('historyRecovery_' + plan.action, {revision: plan.state_revision})}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="state-controls">
      <button className="primary" type="button" disabled={busy} onClick={() => void recover()}>
        {tr(plan ? 'historyRecoveryConfirm' : 'historyRecoveryInspect')}
      </button>
      {plan && <button type="button" disabled={busy} onClick={() => setPlan(null)}>{t('common:cancel')}</button>}
    </div>
  </section>;
}

export function HistoricalState({project, url, source, existingId, canPreview, disabled, onChanged}: {
  project: string; url: string; source: Source; existingId?: string | null; canPreview: boolean;
  disabled: boolean; onChanged: () => Promise<void>;
}) {
  const [work, setWork] = useState<Work | null>(null);
  const [busy, setBusy] = useState(false);
  const [task, setTask] = useState<Task | null>(null);
  const [time, setTime] = useState('');
  const [choice, setChoice] = useState('');
  const [asking, setAsking] = useState<'activate' | 'revert' | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [error, setError] = useState('');
  const activeId = useRef('');
  const request = useRef(false);
  const running = !!task && !terminal(task.status);
  const next = work?.next;
  const blocked = disabled || busy || running;

  async function act(fn: () => Promise<void>) {
    if (request.current) return;
    request.current = true;
    setBusy(true);setError('');
    try {await fn();}
    catch (failure) {setError(message(failure));}
    finally {request.current = false;setBusy(false);}
  }

  async function refresh(id: string) {
    const value = await api<Work>(url + '/history/' + id);
    if (activeId.current === id) setWork(value);
  }

  async function correct(changes: ProposalEdits) {
    if (!work || !next) return;
    const {path, revision} = next.source;
    await api(url + '/history/' + work.id + '/correction', {path, revision, ...changes}, 'POST');
    await refresh(work.id);
  }

  useEffect(() => {
    if (!existingId || activeId.current === existingId) return;
    activeId.current = existingId;
    void act(() => refresh(existingId));
  }, [existingId, url]);
  useEffect(() => {
    setTime(next?.story_time || '');
    setChoice('');
  }, [next?.chapter, next?.stage, next?.story_time]);
  const currentTaskId = next?.task_id;
  useEffect(() => {
    if (!currentTaskId || currentTaskId === task?.id) return;
    let alive = true;
    void api<Task>('/api/projects/' + project + '/tasks/' + currentTaskId).then(row => {
      if (alive) setTask(row);
    }).catch(() => {}); // A saved review can resume after old task records are archived.
    return () => {alive = false;};
  }, [currentTaskId, project, task?.id]);

  const progress = useCreativeTask(project, task, value => {
    setTask(value);
    const id = activeId.current;
    if (id) void act(() => refresh(id));
  });

  async function preview(restart = false) {
    const body = {...source, ...(restart && work ? {restart_of: work.id} : {})};
    const value = await api<Work>(url + '/history/preview', body, 'POST');
    activeId.current = value.id;
    setWork(value);setTask(null);setEvidence(null);setAsking(null);
  }

  async function stage(step: Stage) {
    if (!work || !next) return;
    const replacement = next.working_versions.find(item => item.path === choice);
    const row = await api<Task>(url + '/history/' + work.id + '/stage', {
      stage: step, confirm: true,
      ...(step === 'memory' ? {story_time: time.trim()} : {}),
      ...(step === 'final' && replacement ? {source: replacement} : {}),
      ...(step === 'final' && choice === 'original' ? {use_original: true} : {}),
    }, 'POST');
    setWork({...work, next: {...next, task_id: row.id}});
    setTask(row);
    if (terminal(row.status)) await refresh(work.id);
  }

  async function switchEdition() {
    if (!work || !asking) return;
    const approval = asking === 'activate' ? work.approval_sha256 : work.rollback_sha256;
    await api(url + '/history/' + work.id + '/' + asking, {confirm: true, approval_sha256: approval}, 'POST');
    setAsking(null);
    await refresh(work.id);await onChanged();
  }

  async function readProof(chapterId: string, era: 'before' | 'after') {
    if (!work) return;
    setEvidence(await api<Evidence>(url + '/history/' + work.id + '/evidence/' + chapterId + '?era=' + era));
  }

  const archived = work?.status === 'ACTIVATED' || work?.status === 'REVERTED';
  const retryMemory = next?.stage === 'validate' && next.review_failed;
  return <section className="state-focus-card history-revision" aria-busy={busy || running}>
    <h4>{tr('historyRevisionTitle')}</h4>
    {!work && canPreview && <div className="state-controls">
      <button className="primary" disabled={blocked} onClick={() => void act(preview)}>{tr('historyPreview')}</button>
    </div>}
    {error && <p role="alert" className="studio-alert">{error}</p>}
    {work && <>
      <div className="state-phase-heading">
        <p role="status">{tr('historyStatus_' + work.status, {revision: work.base_revision})}</p>
        <div className="state-controls">
          <button type="button" disabled={busy} onClick={() => void act(() => refresh(work.id))}>{tr('refresh')}</button>
          {canPreview && !archived && <button type="button" disabled={blocked} onClick={() => void act(() => preview(true))}>
            {tr('historyRestart')}
          </button>}
        </div>
      </div>
      {work.links_truncated && <p className="state-note">{tr('historyCoveragePartial')}</p>}
      <div className="history-impact">
        {work.chapters.map(chapter => <details key={chapter.chapter_id}>
          <summary>{tr('chapterHeading', {chapter: chapter.chapter})} · {chapter.title || chapter.chapter_id}
            {' · '}{tr('historyImpact_' + chapter.impact)}{' · '}{tr('historyAction_' + chapter.action)}</summary>
          {chapter.evidence.length > 0 && <ul>
            {chapter.evidence.map((entry, index) => <li key={index}>
              <strong>{tr('historyEvidence_' + entry.kind)} · {tr('historyDomain_' + entry.domain)}</strong>
              {entry.quote && <blockquote>{entry.quote}</blockquote>}
              {(entry.path || entry.file || entry.dependency) && <small>
                {[entry.path, entry.file, entry.pointer, entry.dependency,
                  entry.line ? tr('historyLine', {line: entry.line}) : '', entry.revision?.slice(0, 12)].filter(Boolean).join(' · ')}
              </small>}
              {entry.kind === 'PATCH_CONFLICT' && <p>{tr('historyPatchMismatch', {
                before: value(entry.expected), actual: value(entry.actual),
              })}</p>}
            </li>)}
          </ul>}
          {chapter.original_proposal_id && <p>{tr('historyOldProposal', {id: chapter.original_proposal_id})}</p>}
          {chapter.proposal_id && <p>{tr('historyUsedProposal', {id: chapter.proposal_id})}</p>}
          {archived && chapter.original_proposal_id && <div className="state-controls">
            <button type="button" disabled={busy} onClick={() => void act(() => readProof(chapter.chapter_id, 'before'))}>
              {tr('historyBeforeReceipt')}
            </button>
            <button type="button" disabled={busy} onClick={() => void act(() => readProof(chapter.chapter_id, 'after'))}>
              {tr('historyAfterReceipt')}
            </button>
          </div>}
        </details>)}
      </div>
      {evidence && <section className="state-history" aria-label={tr('finalArchiveTitle')}>
        <h4>{tr('finalArchiveTitle')}</h4>
        <p>{evidence.formal_version.version_id} · {evidence.proposal_id}</p>
        <ul>{Object.entries({...evidence.reports, diff: evidence.diff_review}).map(([kind, row]) =>
          <li key={kind}>{kind} · {row.result} · {row.reviewer}</li>)}</ul>
      </section>}
      {next && <section className="state-focus-card">
        <h4>{tr('chapterHeading', {chapter: next.chapter})} · {tr('historyStage_' + next.stage)}</h4>
        <p>{next.source.path} · {next.source.revision.slice(0, 12)}</p>
        {next.chapter !== work.target_chapter && next.stage === 'final' && !!next.working_versions.length &&
          <label>{tr('historyChooseSource')}
            <select disabled={blocked} value={choice} onChange={event => setChoice(event.target.value)}>
              <option value="">{tr('historyRecordedSource')}</option>
              <option value="original">{tr('historyUseOriginal')}</option>
              {next.working_versions.map(item => <option key={item.path} value={item.path}>{item.path}</option>)}
            </select>
          </label>}
        {(next.stage === 'memory' || retryMemory) && <label>{tr('historyEndTime')}
          <input disabled={blocked} value={time} onChange={event => setTime(event.target.value)} />
        </label>}
        {next.findings.map((finding, index) => <div key={index} className="studio-alert">
          <p>{finding.priority} · {finding.message}</p>
          {finding.evidence && <blockquote>{finding.evidence}</blockquote>}
        </div>)}
        {next.proposal && <>
          <ProposalReview key={next.proposal.id} proposal={next.proposal}/>
          <ProposalCorrection key={next.proposal.id + '-correction'} proposal={next.proposal} disabled={blocked}
            onSave={changes => void act(() => correct(changes))}/>
        </>}
        <div className="state-controls">
          <button className="primary" type="button" disabled={blocked || next.stage === 'memory' && !time.trim()}
            onClick={() => void act(() => stage(next.stage))}>{tr('historyRun_' + next.stage)}</button>
          {retryMemory && <button type="button" disabled={blocked || !time.trim()}
            onClick={() => void act(() => stage('memory'))}>{tr('historyRetryMemory')}</button>}
        </div>
      </section>}
      {task && <div className="state-task">
        {running && <p role="status">{progress || t('common:loading')}</p>}
        {task.error && <p role="alert">{task.error}</p>}
        <TaskReceipt task={task}/>
      </div>}
      {work.changes && <details>
        <summary>{tr('historyStateChanges', {chapter: work.changes.through_chapter, count: work.changes.total})}</summary>
        {work.changes.truncated && <p>{tr('historyCoveragePartial')}</p>}
        <ul className="history-state-changes">
          {work.changes.rows.map(change => <li key={change.file + change.pointer}>
            <strong>{tr('historyDomain_' + change.domain)} · {change.file}{change.pointer}</strong>
            <dl><dt>{tr('historyStateBefore')}</dt><dd>{value(change.before)}</dd>
              <dt>{tr('historyStateAfter')}</dt><dd>{value(change.after)}</dd></dl>
          </li>)}
        </ul>
      </details>}
      <div className="state-controls">
        {work.status === 'READY' && !asking && <button className="primary" disabled={blocked}
          onClick={() => setAsking('activate')}>{tr('historyActivate')}</button>}
        {work.status === 'ACTIVATED' && !asking && <button disabled={blocked} onClick={() => setAsking('revert')}>{tr('historyRevert')}</button>}
      </div>
      {asking && <div className="state-focus-card">
        <p>{tr('historyConfirm_' + asking)}</p>
        <div className="state-controls">
          <button className="primary" type="button" disabled={blocked} onClick={() => void act(switchEdition)}>
            {tr(asking === 'activate' ? 'historyConfirmActivate' : 'historyConfirmRevert')}
          </button>
          <button type="button" disabled={busy} onClick={() => setAsking(null)}>{t('common:cancel')}</button>
        </div>
      </div>}
    </>}
  </section>;
}
