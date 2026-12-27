import {api, type Content} from './api';
import {t} from './i18n';
import {isManuscript, matchesSave} from './manuscript-text';

export const MANUSCRIPT_READ_MS = 10_000;

export async function readManuscript(project: string, path: string, signal: AbortSignal) {
  const url = '/api/projects/' + project + '/files/content?path=' + encodeURIComponent(path);
  const value = await api<unknown>(url, undefined, 'GET', {signal});
  if (!isManuscript(path, value)) throw new Error(t('errors:LOCAL_RESPONSE_INVALID'));
  return value;
}

type SaveRequest = {
  project: string;
  file: Content;
  text: string;
  isCurrent: () => boolean;
  onChecking: (message: string) => void;
};

function uncertain(error: unknown) {
  const info = error as {code?:string; httpStatus?:number};
  return ['LOCAL_SERVICE_UNAVAILABLE','LOCAL_SERVICE_RESPONSE_INVALID','SERVICE_UNAVAILABLE'].includes(info?.code || '')
    || (info?.httpStatus || 0) >= 500;
}

/** Submit once. If the receipt is missing, read back the same file and verify the
 * complete text and BOM. Nothing in this path retries a manuscript mutation. */
export async function saveManuscript({project,file,text,isCurrent,onChecking}: SaveRequest) {
  const {path, etag} = file;
  const output = file.line_ending === 'CRLF' ? text.replace(/\n/g, '\r\n') : text;
  const url = '/api/projects/' + project + '/files/content';
  try {
    const receipt = await api<unknown>(url, {path, content:output, etag}, 'PUT');
    if (!matchesSave(file, output, receipt)) {
      throw Object.assign(new Error(t('errors:LOCAL_RESPONSE_INVALID')), {code:'LOCAL_SERVICE_RESPONSE_INVALID'});
    }
    return {saved:receipt, verified:false};
  } catch (error) {
    if (!uncertain(error) || !isCurrent()) throw error;
    const seconds = MANUSCRIPT_READ_MS / 1000;
    onChecking(t('navigation:saveReceiptChecking', {seconds}));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), MANUSCRIPT_READ_MS);
    let observed: Content | null = null;
    let reason = error;
    try {
      observed = await readManuscript(project, path, controller.signal);
    } catch (readError) {
      reason = controller.signal.aborted ? t('navigation:saveReceiptTimedOut', {seconds}) : readError;
    } finally {
      window.clearTimeout(timer);
    }
    const different = observed !== null && observed.etag !== etag;
    if (matchesSave(file, output, observed)) return {saved:observed, verified:true};
    const message = t(different ? 'navigation:saveReceiptDifferent' : 'navigation:saveReceiptUncertain');
    throw Object.assign(new Error(message + ' ' + String(reason).replace(/^Error: /,'')), {
      code:different ? 'SAVE_RECEIPT_DIFFERENT' : 'SAVE_RECEIPT_UNCERTAIN',
    });
  }
}
