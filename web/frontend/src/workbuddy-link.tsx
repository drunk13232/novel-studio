import {useEffect, useRef, useState} from 'react';
import {BookOpen, ChevronRight, ClipboardList, FileText, Link2, RefreshCw} from 'lucide-react';
import {api} from './api';
import {t, useUiTranslation} from './i18n';
import {StudioDialog} from './studio-dialog';
import './workbuddy.css';

export type WorkBuddyEditorState = {
  path: string;
  revision: string;
  dirty: boolean;
  saving: boolean;
  start: number;
  end: number;
};

type Candidate = {id: string; path: string; chapter_title?: string; status: string};
type Draft = Candidate & {note?: string; mode: 'append' | 'replace'};
type StateCandidate = Candidate & {chapter: number; fact_count: number; pending: number};
type BookRequest = {request_id: string; project_id: string; title: string};
type Access = {authorized: boolean; editor_connected: boolean; author_outline: boolean; dsh_available: boolean; selection: BookRequest | null};
type Overview = {
  latest_saved_chapter: number | null;
  last_committed_chapter: number;
  open_foreshadowing: number;
  pending_drafts: {manuscript: number; state_observations: number; state_diffs: number};
};
type Queue = {
  items: (Draft | StateCandidate)[];
  total: number;
  next_offset: number | null;
};
type Props = {
  project: string | null;
  title?: string;
  chapter?: number;
  ready: boolean;
  snapshot: () => WorkBuddyEditorState | null;
  onSelectProject: (project: string) => Promise<void>;
  onOpenCandidate: (draft: Candidate, project: string) => Promise<unknown>;
  onOpenStateCandidate: (draft: Candidate, project: string) => Promise<unknown>;
};

const endpoint = '/api/studio/workbuddy';
const emptyAccess: Access = {authorized: false, editor_connected: false, author_outline: false, dsh_available: false, selection: null};
const emptyQueue: Queue = {items: [], total: 0, next_offset: null};
const label = (name: string, options?: Record<string, unknown>) => t('navigation:workbuddy_' + name, options);

export function WorkBuddyLink(props: Props) {
  useUiTranslation(['navigation', 'common']);
  const {project, title, chapter, ready} = props;
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<Access>(emptyAccess);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [incoming, setIncoming] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [kind, setKind] = useState<'state' | 'draft'>('state');
  const [queue, setQueue] = useState<Queue>(emptyQueue);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [queueError, setQueueError] = useState('');
  const stream = useRef<EventSource | null>(null);
  const generation = useRef(0);
  const queueRequest = useRef(0);
  const current = useRef({project, snapshot: props.snapshot, open, kind, offset});
  current.current = {project, snapshot: props.snapshot, open, kind, offset};

  function detach() {
    generation.current++;
    stream.current?.close();
    stream.current = null;
  }

  function showError(error: unknown) {
    if (!(error instanceof Error) || error.name !== 'AbortError') {
      const code = (error as {code?: string})?.code;
      setNotice(code === 'WORKBUDDY_EDITOR_BUSY' ? label('busyWindow') : error instanceof Error ? error.message : String(error));
    }
  }

  async function loadOverview(scope: string) {
    setOverview(null);
    const row = await api<Overview>(endpoint + '/work-status?' + new URLSearchParams({project: scope}));
    if (current.current.project === scope) setOverview(row);
  }

  async function loadQueue(scope: string, type: 'state' | 'draft', start = 0) {
    const ticket = ++queueRequest.current;
    const isCurrent = () => ticket === queueRequest.current && current.current.project === scope && current.current.kind === type;
    setLoading(true);
    setQueueError('');
    try {
      const route = endpoint + (type === 'state' ? '/state-candidates?' : '/drafts?');
      const row = await api<Queue & {drafts?: Draft[]}>(route + new URLSearchParams({project: scope, offset: String(start)}));
      if (isCurrent()) {
        setQueue({...row, items: row.items ?? row.drafts ?? []});
        setOffset(start);
      }
    } catch (error) {
      if (isCurrent()) setQueueError(error instanceof Error ? error.message : String(error));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  async function readAccess(scope: string | null, valid = () => true) {
    const value = await api<Access>(endpoint + (scope ? '?' + new URLSearchParams({project: scope}) : ''));
    if (valid() && current.current.project === scope) setAccess(value);
    return value;
  }

  async function connect(scope: string, authorize: boolean) {
    detach();
    const attempt = generation.current;
    setConnected(false);
    const isCurrent = () => current.current.project === scope && generation.current === attempt;
    const result = await api<{editor: string}>(endpoint + '/connect', {project: scope, authorize}, 'POST', {
      beforeSend: () => {
        if (!isCurrent()) throw new DOMException('Editor changed', 'AbortError');
      },
    });
    if (!isCurrent()) return;
    setAccess(value => ({...value, authorized: true, author_outline: authorize || value.author_outline}));
    const source = new EventSource(endpoint + '/events/' + result.editor);
    stream.current = source;
    source.addEventListener('ready', () => {
      if (stream.current === source) {
        setConnected(true);
        setNotice('');
      }
    });
    source.addEventListener('snapshot', (message: MessageEvent) => {
      if (stream.current !== source) return;
      const context = current.current.project === scope ? current.current.snapshot() : null;
      const {request} = JSON.parse(message.data);
      void api(endpoint + '/editor', {editor: result.editor, request, context}, 'POST').catch(() => {
        // A disconnected editor is reported by the connector's snapshot timeout.
      });
    });
    function received(type: 'state' | 'draft') {
      if (stream.current !== source) return;
      setIncoming(true);
      if (!current.current.open) return;
      if (current.current.kind === type) void loadQueue(scope, type);
      void loadOverview(scope).catch(showError);
    }
    source.addEventListener('drafts', () => received('draft'));
    source.addEventListener('state-candidate', () => received('state'));
    source.addEventListener('closed', () => {
      if (stream.current !== source) return;
      source.close();
      stream.current = null;
      setConnected(false);
    });
    source.onerror = () => {
      if (stream.current === source) {
        source.close();
        stream.current = null;
        setConnected(false);
      }
    };
  }

  useEffect(() => {
    setAccess(emptyAccess);
    setConnected(false);
    setOverview(null);
    setIncoming(false);
    if (!ready) return;
    let alive = true;
    let pending = false;
    const refresh = async (initial = false) => {
      if (pending) return;
      pending = true;
      try {
        const status = await readAccess(project, () => alive);
        if (alive && initial && project && status.authorized && !stream.current) {
          await connect(project, false);
        }
      } catch (error) {
        if (alive && initial) showError(error);
      } finally {
        pending = false;
      }
    };
    void refresh(true);
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => {
      alive = false;
      window.clearInterval(timer);
      detach();
    };
  }, [ready, project]);

  useEffect(() => {
    setQueue(emptyQueue);
    setQueueError('');
    setOffset(0);
    setLoading(false);
    if (open && project) void loadQueue(project, kind);
    return () => { queueRequest.current++; };
  }, [open, project, kind]);

  useEffect(() => {
    if (open && project) void loadOverview(project).catch(showError);
  }, [open, project, chapter]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  async function decide(request: BookRequest, approve: boolean) {
    if (approve && current.current.project !== request.project_id) {
      await props.onSelectProject(request.project_id);
    }
    await api(endpoint + '/selection', {request_id: request.request_id, decision: approve ? 'approve' : 'reject'}, 'POST', {
      beforeSend: () => {
        if (approve && current.current.project !== request.project_id) throw new Error(label('scopeChanged'));
      },
    });
    const scope = current.current.project;
    const status = await readAccess(scope);
    if (approve && scope === request.project_id && status.authorized && !stream.current) await connect(scope, false);
  }

  async function openCandidate(row: Candidate, scope: string) {
    const handler = kind === 'state' ? props.onOpenStateCandidate : props.onOpenCandidate;
    setOpen(false);
    try {
      await handler(row, scope);
    } catch (error) {
      if (current.current.project === scope) {
        setOpen(true);
        showError(error);
      }
    }
  }

  function show() {
    setOpen(true);
    setOverview(null);
    setIncoming(false);
    setNotice('');
    void readAccess(project).catch(showError);
  }

  const connectedHere = access.authorized && connected;
  const panelTitle = label('connectorTitle');
  const displayChapter = chapter ?? overview?.latest_saved_chapter;
  const pending = overview?.pending_drafts;
  const workStateCount = pending ? pending.state_observations + pending.state_diffs : null;
  const chapterName = (number: number | null | undefined) => (
    number === 0 ? label('singleStory') : number == null ? '—' : label('chapterNumber', {number})
  );

  return <>
    <button type="button" data-workbuddy-button aria-expanded={open} title={panelTitle}
      aria-label={incoming || access.selection ? panelTitle + ' · ' + label('incoming') : panelTitle} onClick={show}>
      <Link2 size={16} aria-hidden="true"/><span className="studio-command-label">{panelTitle}</span>
      {(incoming || access.selection) && <span className="workbuddy-incoming" aria-hidden="true">●</span>}
    </button>
    {open && <StudioDialog title={panelTitle} className="workbuddy-panel" onClose={() => setOpen(false)}>
      {access.selection && <section className="workbuddy-request" aria-labelledby="workbuddy-request-title">
        <BookOpen size={21} aria-hidden="true"/>
        <div>
          <h3 id="workbuddy-request-title">{label('selectionRequested', {title: access.selection.title})}</h3>
          <p>{label('selectionPermission')}</p>
          <div className="workbuddy-controls">
            <button disabled={busy} className="primary" onClick={() => void run(() => decide(access.selection!, true))}>
              {label('openAndAuthorize')}
            </button>
            <button disabled={busy} onClick={() => void run(() => decide(access.selection!, false))}>{label('rejectSelection')}</button>
          </div>
        </div>
      </section>}
      {notice && <p className="studio-alert" role="alert">{notice}</p>}
      {project ? <>
        <section className="workbuddy-overview" aria-label={label('overview')}>
          <header>
            <div>
              <h3>{title || label('overview')}</h3>
              <p className="workbuddy-connection" role="status" data-workbuddy-connected={connectedHere}>
                <Link2 size={14} aria-hidden="true"/>{label(connectedHere ? 'connected' : access.authorized ? 'disconnected' : 'off')}
              </p>
            </div>
            {!access.selection && !connectedHere && <button className="primary" disabled={busy} onClick={() => void run(() => connect(project, true))}>
              {label(access.authorized ? 'reconnect' : 'enable')}
            </button>}
          </header>
          {!access.authorized && !access.selection && <p>{label('selectionPermission')}</p>}
          <dl className="workbuddy-metrics">
            <div><dt>{label(chapter != null ? 'editing' : 'latestChapter')}</dt><dd>{chapterName(displayChapter)}</dd></div>
            <div><dt>{label('committedChapter')}</dt><dd>{overview && overview.last_committed_chapter ? chapterName(overview.last_committed_chapter) : '—'}</dd></div>
            <div><dt>{label('openClues')}</dt><dd>{overview?.open_foreshadowing ?? '—'}</dd></div>
            <div><dt>{label('stateAwaiting')}</dt><dd>{workStateCount ?? '—'}</dd></div>
          </dl>
          <details className="workbuddy-access">
            <summary>{label('connectionSettings')}</summary>
            <p>{label('access')}</p>
            <p>{label('source')}</p>
            {access.dsh_available && <>
              <p><a href={endpoint + '/mcp.json'} download="novel-studio-mcp.json">{label('mcpDownload')}</a></p>
              <p>{label('mcpImportHint')}</p>
              <p><a href={endpoint + '/dsh.patch.yml'} download="novel-studio-dsh.patch.yml">{label('dshDownload')}</a></p>
              <p>{label('dshStartHint')}</p>
              <pre><code>{'dsh --profile web --patch .\\novel-studio-dsh.patch.yml'}</code></pre>
            </>}
            <div className="workbuddy-controls">
              {access.authorized && !access.author_outline && <button disabled={busy} onClick={() => void run(() => connect(project, true))}>{label('allowOutline')}</button>}
              {access.authorized && <button disabled={busy} onClick={() => void run(async () => {
                await api(endpoint + '/revoke', {project}, 'POST');
                detach();
                setConnected(false);
                await readAccess(project);
              })}>{label('disable')}</button>}
            </div>
          </details>
        </section>
        <section aria-labelledby="workbuddy-queue-title" className="workbuddy-inbox">
          <header>
            <h3 id="workbuddy-queue-title">{label('inbox')}</h3>
            <button disabled={loading} aria-label={label('refresh')} title={label('refresh')} className="workbuddy-icon-button"
              onClick={() => {void loadQueue(project, kind, offset);void loadOverview(project).catch(showError);}}>
              <RefreshCw size={16} aria-hidden="true"/>
            </button>
          </header>
          <div className="workbuddy-tabs" role="group" aria-label={label('candidateType')}>
            <button aria-pressed={kind === 'state'} onClick={() => setKind('state')}><ClipboardList size={16} aria-hidden="true"/>{label('stateCandidates')}</button>
            <button aria-pressed={kind === 'draft'} onClick={() => setKind('draft')}><FileText size={16} aria-hidden="true"/>{label('drafts')}</button>
          </div>
          {queueError && <p role="alert" className="studio-alert">{queueError}</p>}
          {loading && !queue.items.length && <p className="workbuddy-empty" role="status">{t('common:loading')}</p>}
          {!loading && !queueError && !queue.items.length && <p className="workbuddy-empty">{label(kind === 'state' ? 'stateEmpty' : 'empty')}</p>}
          <ul className="workbuddy-drafts" aria-busy={loading}>
            {queue.items.map(row => {
              const state = 'chapter' in row;
              return <li key={row.id} data-workbuddy-draft={state ? undefined : row.id} data-workbuddy-state={state ? row.id : undefined}>
                <div>
                  <strong>{row.chapter_title || (state ? chapterName(row.chapter) : row.path)}</strong>
                  <span>{label(row.status)} · {state ? label('observationCount', {count: row.fact_count}) : label(row.mode)}</span>
                  {!state && row.note && <p>{row.note}</p>}
                </div>
                <button onClick={() => void openCandidate(row, project)}>{label('review')}<ChevronRight size={16} aria-hidden="true"/></button>
              </li>;
            })}
          </ul>
          {(offset > 0 || queue.next_offset !== null) && <div className="workbuddy-controls">
            <button disabled={loading || !offset} onClick={() => void loadQueue(project, kind, Math.max(0, offset - 20))}>{label('previous')}</button>
            <span>{offset + 1}–{offset + queue.items.length} / {queue.total}</span>
            <button disabled={loading || queue.next_offset === null} onClick={() => void loadQueue(project, kind, queue.next_offset!)}>{label('next')}</button>
          </div>}
        </section>
      </> : !access.selection && <p className="workbuddy-empty">{label('bookshelfHelp')}</p>}
    </StudioDialog>}
  </>;
}

