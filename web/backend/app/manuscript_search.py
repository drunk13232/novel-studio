"""Literal manuscript search for the editor and bounded review consumers."""
import json
import re
from dataclasses import dataclass
from itertools import islice


PAGE_SIZE = 8
PAGES_PER_BATCH = 8
REVIEW_DOCUMENTS = 100
REVIEW_HITS_PER_DOCUMENT = 10
COLUMNS = ('path,chapter_id,number,display_number,reading_order,volume,title,'
           'revision,version_id,version_source,content')


@dataclass(frozen=True)
class SearchCursor:
    """One occurrence within a specific revision, independent of book order."""
    path: str
    revision: str
    occurrence: int
    step: int = 0

    def locate(self, counts, total):
        before = 0
        for _, count, current in counts:
            if current:
                target = before + self.occurrence + self.step
                if self.occurrence <= count and 1 <= target <= total:
                    return target
                return None
            before += count
        return None


def _matches(db, query, *, volume='', chapter='', literal=False,
             before_chapter=None, before_reading_order=None, storage_slots=None,
             paged=False, order='relevance', cursor=None):
    where, args = [], []
    for column, value in (('volume', volume), ('chapter_id', chapter)):
        if value:
            where.append(f'{column} = ?')
            args.append(value)
    # FTS5 trigrams fold case, whereas editor selections are literal. A common
    # lower-case name must not use up the result limit for a rarer spelling.
    # NUL also terminates the FTS query parser, so use a bound literal for it.
    use_fts = len(query) >= 3 and not literal and '\x00' not in query
    if use_fts:
        where.append('content MATCH ?')
        args.append('"' + query.replace('"', '""') + '"')
    where.append('instr(content, ?) > 0')
    args.append(query)
    for column, limit in (('number', before_chapter), ('reading_order', before_reading_order)):
        if limit is not None:
            where.append(f'CAST({column} AS INTEGER) < ?')
            args.append(limit)
    if storage_slots is not None:
        where.append('CAST(number AS INTEGER) IN (SELECT value FROM json_each(?))')
        args.append(json.dumps(sorted(storage_slots)))
    if order == 'reading':
        ranking = 'CAST(reading_order AS INTEGER), path'
    else:
        score = 'bm25(studio_body_fts), ' if use_fts else ''
        ranking = score + 'CAST(reading_order AS INTEGER) DESC, path'

    # Only sort row IDs and counts for the author. A common term can occur
    # thousands of times in each chapter. str.count, like finditer, counts
    # non-overlapping exact matches, including characters outside the BMP.
    columns = COLUMNS
    if paged:
        db.create_function('studio_occurrences', 1, lambda text: text.count(query))
        current = '0'
        if cursor:
            # Only compare the path to indexed rows. It never selects a file to read.
            current = '(path = ? AND revision = ?)'
            args = [cursor.path, cursor.revision, *args]
        columns = 'rowid, studio_occurrences(content), ' + current
    sql = f"SELECT {columns} FROM studio_body_fts WHERE {' AND '.join(where)} ORDER BY {ranking}"
    if not paged:
        sql += ' LIMIT ?'
        args.append(REVIEW_DOCUMENTS)
    return db.execute(sql, args)


def _hits(row, pattern, query, skip, count):
    path, chapter, number, display, position, volume, title, revision, version, basis, text = row
    width = len(query.encode('utf-16-le')) // 2
    cursor = offset = 0
    for match in islice(pattern.finditer(text), skip, skip + count):
        start, end = match.span()
        # Convert only the gap since the previous match. Browser text areas
        # use UTF-16 offsets even for astral characters and emoji.
        offset += len(text[cursor:start].encode('utf-16-le')) // 2
        yield {
            'path': path, 'chapter_id': chapter, 'number': number, 'display_number': int(display),
            'reading_order': int(position), 'volume_id': volume, 'title': title, 'revision': revision,
            'version_id': version or None, 'version_source': basis,
            'exact': query, 'start': offset, 'end': offset + width,
            'excerpt': text[max(0, start - 35):end + 65],
            'prefix': text[max(0, start - 32):start], 'suffix': text[end:end + 32],
        }
        cursor, offset = end, offset + width


def search_manuscripts(db, query, *, page=None, order='relevance', cursor=None, **filters):
    """Read a stable index snapshot. Old review callers keep their original limits."""
    pattern = re.compile(re.escape(query))
    rows = _matches(db, query, paged=page is not None, order=order, cursor=cursor, **filters)
    if page is None:
        return [hit for row in rows for hit in _hits(row, pattern, query, 0, REVIEW_HITS_PER_DOCUMENT)]

    counts = list(rows)
    total = sum(n for _, n, _ in counts)
    selected = cursor.locate(counts, total) if cursor else None
    if selected is not None:
        page = 1 + (selected - 1) // PAGE_SIZE
    page = min(page, max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE))
    first_page = 1 + (page - 1) // PAGES_PER_BATCH * PAGES_PER_BATCH
    skip = (first_page - 1) * PAGE_SIZE
    limit = PAGES_PER_BATCH * PAGE_SIZE
    hits = []
    for rowid, count, _ in counts:
        if skip >= count:
            skip -= count
            continue
        row = db.execute(f'SELECT {COLUMNS} FROM studio_body_fts WHERE rowid=?', (rowid,)).fetchone()
        matches = _hits(row, pattern, query, skip, limit - len(hits))
        for occurrence, hit in enumerate(matches, skip + 1):
            hit['occurrence'] = occurrence
            hits.append(hit)
        if len(hits) >= limit:
            break
        skip = 0
    result = dict(page=page, page_size=PAGE_SIZE, first_page=first_page,
                  total=total, documents=len(counts), hits=hits)
    if cursor:
        result['selected'] = selected
    return result
