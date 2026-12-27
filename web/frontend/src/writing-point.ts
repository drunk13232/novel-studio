import type {EditorPosition} from './writing-editor';
import {isManuscriptPath} from './writing-metrics-events';

export type PositionMap = Record<string, EditorPosition>;
export type WritingPoint = {project:string; path:string; head:number; revision:string};
export type LiveEdit = Pick<WritingPoint, 'project'|'path'|'head'> & {text:string};

const positionLimit = 500;
const editPrefix = (project:string) => project + ':edit:';

/** Positions are UTF-16 offsets into the visible body. Never bisect a surrogate pair. */
export function validHead(body:string, head:number) {
  return Number.isSafeInteger(head) && head >= 0 && head <= body.length
    && !(head > 0 && /[\uD800-\uDBFF]/.test(body.charAt(head - 1)) && /[\uDC00-\uDFFF]/.test(body.charAt(head)));
}

export function browsingPosition(position:EditorPosition|undefined, revision:string, body:string) {
  if (!position || (position.revision && position.revision !== revision)) return;
  if (validHead(body, position.head) && validHead(body, position.anchor)
      && Number.isFinite(position.top) && position.top >= 0) return position;
}

/** The latest confirmed edit uses a separate entry in the existing position map.
 * Older readers ignore this key, and per-project export/restore retains its scope.
 * Path selection always comes from the book's current list of known versions. */
export function savedWritingPoint(
  positions:PositionMap, project:string, path:string|undefined,
  versions:ReadonlyMap<string, unknown>,
): WritingPoint|undefined {
  if (!path || !isManuscriptPath(path)) return;
  const point = positions[editPrefix(project) + path];
  if (!point?.revision || !/^[a-f0-9]{64}$/.test(point.revision)
      || !Number.isSafeInteger(point.head) || point.head < 0 || point.head !== point.anchor) return;
  if (versions.has(path)) {
    return {project, path, head:point.head, revision:point.revision};
  }
}

export function editedHead(mark:LiveEdit|null, project:string, path:string, text:string) {
  return mark?.project === project && mark.path === path && mark.text === text ? mark.head : undefined;
}

/** Refresh insertion order when revisiting an older chapter. Each project has
 * only one confirmed writing point in addition to its browsing positions. */
export function mergePositions(
  current:PositionMap,
  buffer:PositionMap,
  saved?:{project:string; path:string; revision:string; head?:number; stillCurrent:boolean},
): PositionMap {
  const positions = new Map(Object.entries(current));
  function touch(key:string, position:EditorPosition) {
    positions.delete(key);
    positions.set(key, position);
  }
  for (const [key, value] of Object.entries(buffer)) touch(key, value);
  if (saved) {
    const {project, path, revision, head} = saved;
    const key = project + ':' + path, browsing = positions.get(key);
    if (browsing && saved.stillCurrent) touch(key, {...browsing, revision});
    const prefix = editPrefix(project);
    for (const name of positions.keys()) if (name.startsWith(prefix)) positions.delete(name);
    if (head !== undefined) touch(prefix + path, {anchor:head, head, top:0, revision});
  }
  // A long trip through the book should evict old browsing locations first.
  // Keep the newest location even when hundreds of books have writing points.
  if (positions.size > positionLimit) {
    const keys = Array.from(positions.keys());
    for (const key of keys) {
      if (positions.size <= positionLimit || key === keys.at(-1)) break;
      if (!key.includes(':edit:')) positions.delete(key);
    }
  }
  return Object.fromEntries(Array.from(positions).slice(-positionLimit));
}
