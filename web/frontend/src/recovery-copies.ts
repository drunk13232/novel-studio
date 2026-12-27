/** A recovery is never an authoritative manuscript. Legacy copies may lack metadata. */
export type RecoveryRecord = {
  path: string;
  content: string;
  etag?: string;
  saved_at?: string;
  recovery_revision?: string;
};

export type RecoveryCopy = {
  source: 'device' | 'workspace' | 'both';
  content: string;
  etag?: string;
  savedAt?: string;
};

export type RecoveryReview = {path: string; copies: RecoveryCopy[]};
export type LocalProblem = 'unavailable' | 'invalid' | null;

export function isRecoveryRecord(path: string, value: unknown): value is RecoveryRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<RecoveryRecord>;
  return record.path === path && typeof record.content === 'string';
}

function parseDevice(path: string, raw: string | null | undefined) {
  if (raw == null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isRecoveryRecord(path, value) ? value : null;
  } catch {
    return null;
  }
}

function timestamp(copy: RecoveryCopy) {
  return copy.savedAt ? Date.parse(copy.savedAt) : Number.MIN_SAFE_INTEGER;
}

/** Compare text before dates. An exact match to disk in either store is redundant,
 *  even if its clock makes it appear newer than a unique draft in the other store. */
export function resolveRecovery(
  path: string,
  disk: string,
  workspace: RecoveryRecord | null,
  raw: string | null | undefined,
): RecoveryReview & {localProblem: LocalProblem} {
  const device = parseDevice(path, raw);
  const localProblem = raw === undefined ? 'unavailable' : raw !== null && !device ? 'invalid' : null;
  const copies: RecoveryCopy[] = [];
  const add = (record: RecoveryRecord | null, source: RecoveryCopy['source']) => {
    if (!record || record.path !== path) return;
    const content = record.content.replace(/\r\n/g, '\n');
    if (content === disk) return;
    const date = record.saved_at;
    copies.push({
      source, content,
      etag: typeof record.etag === 'string' ? record.etag : undefined,
      savedAt: typeof date === 'string' && Number.isFinite(Date.parse(date)) ? date : undefined,
    });
  };
  add(workspace, 'workspace');
  add(device, 'device');
  // Stable sort keeps the workspace first when dates are unknown or tied.
  copies.sort((a,b) => timestamp(b) - timestamp(a));
  if (copies.length === 2 && copies[0].content === copies[1].content) {
    copies[0].source = 'both';
    copies.pop();
  }
  return {path, copies, localProblem};
}
