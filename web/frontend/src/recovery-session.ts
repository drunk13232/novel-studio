import {api} from './api';
import {t} from './i18n';
import {isRecoveryRecord, resolveRecovery, type RecoveryRecord, type RecoveryReview, type LocalProblem} from './recovery-copies';

const RECOVERY_TIMEOUT_MS = 10_000;
const revisionPattern = /^[0-9a-f]{64}$/;
const changed = () => new Error(t('errors:RECOVERY_CHANGED'));

function localValue(key: string): string | null | undefined {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

export async function readRecovery(project: string, path: string, signal: AbortSignal) {
  const url = '/api/projects/' + project + '/studio/recovery?path=' + encodeURIComponent(path);
  const value = await api<RecoveryRecord | null>(url, undefined, 'GET', {signal});
  if (value !== null && !isRecoveryRecord(path, value)) throw new Error(t('errors:LOCAL_RESPONSE_INVALID'));
  return value;
}

/** Created on every successful open. No state, ownership or receipts are shared
 * between openings, even when the same chapter is opened again. */
export class RecoverySession {
  private readonly key: string;
  private readonly url: string;
  private revision?: string;
  private saveGeneration = 0;
  private local?: string | null;
  readonly localProblem: LocalProblem;
  ownLocal = false;
  ownRemote = false;
  writing = 0;

  static open(project: string, path: string, disk: string, workspace: RecoveryRecord | null) {
    const key = 'novel-studio:recovery:' + project + ':' + path;
    const raw = localValue(key);
    const {copies, localProblem} = resolveRecovery(path, disk, workspace, raw);
    const review: RecoveryReview | null = copies.length ? {path, copies} : null;
    return {review, session:new RecoverySession(project, path, workspace, key, raw, localProblem)};
  }

  private constructor(
    private readonly project: string, private readonly path: string, workspace: RecoveryRecord | null,
    key: string, raw: string | null | undefined, localProblem: LocalProblem,
  ) {
    this.key = key;
    this.local = raw;
    this.localProblem = localProblem;
    this.url = '/api/projects/' + project + '/studio/recovery';
    this.revision = workspace === null ? 'missing' : workspace.recovery_revision;
  }

  matches(project: string, path: string) {
    return this.project === project && this.path === path;
  }

  get localWarning() {
    if (this.localProblem === 'invalid') return t('navigation:damagedDeviceCopy');
    return this.localProblem === 'unavailable' ? t('navigation:localRecoveryUnavailable') : '';
  }

  get observedLocal() { return this.local; }

  assertLocalUnchanged() {
    if (localValue(this.key) !== this.local) throw changed();
  }

  /** Called only after the author selects a draft. Previewing never touches storage. */
  async verifyChoice(signal: AbortSignal) {
    this.assertLocalUnchanged();
    const current = await readRecovery(this.project, this.path, signal);
    if (!this.revision || (current === null ? 'missing' : current.recovery_revision) !== this.revision) throw changed();
    this.assertLocalUnchanged();
  }

  writeLocal(etag: string, content: string) {
    if (this.localProblem) throw new Error(this.localWarning);
    this.assertLocalUnchanged();
    const encoded = JSON.stringify({path:this.path, etag, content, saved_at:new Date().toISOString()});
    try {
      localStorage.setItem(this.key, encoded);
      this.local = encoded;
      this.ownLocal = true;
    } catch {
      throw new Error(t('navigation:localRecoveryUnavailable'));
    }
  }

  clearLocal(expected: string | null | undefined) {
    if (this.localProblem || typeof expected !== 'string' || this.local !== expected) return;
    this.assertLocalUnchanged();
    try {
      localStorage.removeItem(this.key);
      this.local = null;
      this.ownLocal = false;
    } catch {
      throw new Error(t('navigation:localRecoveryUnavailable'));
    }
  }

  async writeWorkspace(etag: string, content: string, isCurrent: () => boolean) {
    const generation = this.saveGeneration;
    this.writing++;
    try {
      const receipt = await api<{saved:boolean;recovery_revision:string}>(this.url, {path:this.path,etag,content}, 'PUT', {
        // The mutation queue may be waiting on an earlier recovery PUT.
        recoveryWriteRevision: () => {
          if (!isCurrent() || !this.revision) throw new Error(t('navigation:recoveryRevisionUnknown'));
          return this.revision;
        },
      });
      if (receipt?.saved !== true || typeof receipt.recovery_revision !== 'string' || !revisionPattern.test(receipt.recovery_revision)) {
        this.revision = undefined;
        throw new Error(t('errors:LOCAL_RESPONSE_INVALID'));
      }
      this.revision = receipt.recovery_revision;
      // A PUT queued during an earlier save can finish after its receipt.
      // It must not re-arm the undo cleanup if the save's DELETE is rejected.
      this.ownRemote = generation === this.saveGeneration;
    } finally {
      this.writing--;
    }
  }

  async clearAfterSave() {
    // Returning to a clean editor after a confirmed save is not an undo.
    // A failed or timed-out DELETE must leave the observed local copy intact.
    // Future edits acquire fresh ownership through writeLocal/writeWorkspace.
    this.ownLocal = false;
    this.ownRemote = false;
    this.saveGeneration++;
    await this.clearWorkspace(undefined, true);
  }

  async clearWorkspace(beforeSend?: () => void, afterSave = false) {
    let revision = this.revision;
    if (!revision) throw new Error(t('navigation:recoveryRevisionUnknown'));
    // The recovery timer may have enqueued a PUT while the save was in flight.
    // Only use this session's acknowledged revision, never fetch the latest
    // server version to retry a rejected delete. User decisions stay frozen.
    const expected = afterSave ? () => {
      if (!this.revision) throw new Error(t('navigation:recoveryRevisionUnknown'));
      revision = this.revision;
      return revision;
    } : revision;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), RECOVERY_TIMEOUT_MS);
    try {
      const receipt = await api<{deleted:boolean;recovery_revision:string}>(
        this.url + '?path=' + encodeURIComponent(this.path), {}, 'DELETE',
        {signal:controller.signal, recoveryRevision:expected, beforeSend},
      );
      if (receipt?.deleted !== true || receipt.recovery_revision !== 'missing') throw new Error(t('errors:LOCAL_RESPONSE_INVALID'));
      if (this.revision === revision) {
        this.revision = 'missing';
        this.ownRemote = false;
      }
    } catch (error) {
      if (controller.signal.aborted) throw new Error(t('navigation:recoveryCleanupTimedOut', {seconds:RECOVERY_TIMEOUT_MS/1000}));
      throw error;
    } finally {
      window.clearTimeout(timer);
    }
  }
}
