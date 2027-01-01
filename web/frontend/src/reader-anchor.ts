import {excerpt, resolveBookmark, type Bookmark, type BookmarkAnchor} from './bookmarks';
import {validHead} from './writing-point';

export function scrollRatio(area: HTMLElement) {
  return Math.max(0, Math.min(1, area.scrollTop / Math.max(1, area.scrollHeight - area.clientHeight)));
}

// Entity links split the prose into text nodes. Map only this article, never the
// annotation popup, artwork, notes or surrounding page. No spans are inserted.
function articleRange(article: HTMLElement, from: number, to: number) {
  const nodes = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let offset = 0, started = false;
  for (let node = nodes.nextNode() as Text | null; node; node = nodes.nextNode() as Text | null) {
    const next = offset + node.length;
    if (!started && (from < next || from === next && from === to)) {
      range.setStart(node, from - offset);
      started = true;
    }
    if (started && to <= next) {
      range.setEnd(node, to - offset);
      return range;
    }
    offset = next;
  }
  return null;
}

function selectionRange(article: HTMLElement) {
  const selection = document.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!article.contains(range.startContainer) || !article.contains(range.endContainer)) return;
  const before = document.createRange();
  before.selectNodeContents(article);
  before.setEnd(range.startContainer, range.startOffset);
  return {start: before.toString().length, exact: excerpt(range.toString())};
}

// Locate the first visible line, including after font changes, wrapping or RTL
// layout. A binary search avoids measuring a rectangle for every line of a novel.
function visibleOffset(area: HTMLElement, article: HTMLElement, text: string) {
  const bounds = area.getBoundingClientRect();
  let left = 0, right = text.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    const from = validHead(text, middle) ? middle : middle - 1;
    const to = validHead(text, from + 1) ? from + 1 : from + 2;
    const rect = articleRange(article, from, to)?.getBoundingClientRect();
    if (!rect) return null;
    if (rect.top + rect.height / 2 < bounds.top + 2) left = to;
    else right = from;
  }
  const delta = text.slice(left).search(/\S/u);
  if (delta < 0) return null;
  const start = left + delta;
  const point = articleRange(article, start, start + (validHead(text, start + 1) ? 1 : 2));
  if (!point || point.getBoundingClientRect().top >= bounds.bottom) return null;
  return start;
}

// A progress checkpoint refers to the first visible line, never the user's
// selection. Re-use the same UTF-16 mapping as reading-mode bookmarks.
export function visibleReadingOffset(area: HTMLElement, article: HTMLElement, text: string) {
  if (!article.isConnected || !area.clientHeight || article.textContent !== text) return;
  return visibleOffset(area, article, text) ?? undefined;
}

// offsetHeight is rounded. A fraction of a pixel on a short viewport becomes
// a full paragraph when projected over a long scroll. Measure zoom with the
// entire article so that the rounding error remains below one CSS pixel.
function proseScale(article: HTMLElement) {
  const height = article.offsetHeight;
  return height ? article.getBoundingClientRect().height / height || 1 : 1;
}

export function restoreReadingOffset(area: HTMLElement, article: HTMLElement, text: string, at?: number) {
  if (at === undefined || !Number.isInteger(at) || at < 0 || at >= text.length
    || !validHead(text, at) || article.textContent !== text) return false;
  const to = validHead(text, at + 1) ? at + 1 : at + 2;
  const rect = articleRange(article, at, to)?.getClientRects()[0];
  if (!rect?.height || !area.clientHeight) return false;
  const box = area.getBoundingClientRect();
  area.scrollTop += (rect.top - box.top) / proseScale(article) - 6;
  return true;
}

export function captureReading(area: HTMLElement, article: HTMLElement, text: string): BookmarkAnchor | null {
  if (!article.isConnected || article.textContent !== text) return null;
  const ratio = scrollRatio(area);
  const selected = selectionRange(article);
  if (selected?.exact.trim() && validHead(text, selected.start)
    && text.startsWith(selected.exact, selected.start)) return {...selected, ratio};
  const start = visibleOffset(area, article, text);
  if (start === null) return null;
  const exact = excerpt(text.slice(start, start + 144).split('\n', 1)[0], 72);
  return {start, exact, ratio};
}

const highlight = 'studio-bookmark';

export function revealReading(area: HTMLElement, article: HTMLElement, text: string, revision: string, item: Bookmark) {
  const location = resolveBookmark(text, revision, item);
  if (!location || !article.isConnected || article.textContent !== text) return;
  const range = articleRange(article, location.from, location.to);
  const first = range?.getClientRects()[0];
  if (!range || !first) return;
  const bounds = area.getBoundingClientRect();
  const scale = proseScale(article);
  area.scrollTop += (first.top - bounds.top) / scale - Math.min(90, area.clientHeight * 0.24);
  if (!CSS.highlights || typeof Highlight === 'undefined') return () => {};
  const mark = new Highlight(range);
  CSS.highlights.set(highlight, mark);
  const clear = () => {
    if (CSS.highlights.get(highlight) === mark) CSS.highlights.delete(highlight);
  };
  const timer = window.setTimeout(clear, 4500);
  return () => {window.clearTimeout(timer); clear();};
}
