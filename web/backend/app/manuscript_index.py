"""Reconcile the disposable full-text index against the authoritative manuscripts.

Only independent draft reads may run in parallel. Chapter identity, the formal
ledger, version verification and SQLite writes stay on the calling thread.
"""
import json
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from itertools import chain, islice
from pathlib import PurePosixPath

from app.errors import ConsoleError
from app.library.storage import safe


MAX_DRAFT_READERS = 4
SOURCE_ERRORS = (ConsoleError, OSError, ValueError)


def normalized(row):
    return row['content'].replace('\r\n', '\n') if row['line_ending'] == 'CRLF' else row['content']


def _stamp(stat):
    return [stat.st_mtime_ns, stat.st_size, stat.st_ctime_ns]


def _stamps(paths):
    return [_stamp(path.stat()) for path in paths]


def _legacy_stamp(workspace, paths, identity, entry):
    rows = []
    for rel in paths:
        try:
            stat = _stamps((workspace.resolve(rel),))[0]
        except FileNotFoundError:
            stat = None
        rows.append((rel, stat))
    return json.dumps(['legacy', identity, entry.get('body_sha256'), entry.get('proposal_sha256'), rows])


@dataclass(frozen=True)
class _Source:
    identity: tuple
    formal: dict | None = None
    legacy: tuple | None = None

    def version(self, path):
        if self.formal:
            return self.formal.get('version_id') or '', self.formal['source']
        return '', 'REVISION' if PurePosixPath(path).stem.startswith('manual-') else 'DRAFT'


@dataclass(frozen=True)
class _Pending:
    path: str
    source: _Source
    files: tuple
    before: list
    stamp: str


class ManuscriptIndex:
    """One refresh, inside the caller's existing database transaction."""

    def __init__(self, db, identities, manuscripts, *, scanned=None):
        self.db = db
        self.workspace = identities.workspace
        self.identities = identities
        self.manuscripts = manuscripts
        self.scanned = scanned or {}
        columns = {r[1] for r in db.execute('PRAGMA table_info(studio_body_fts)')}
        if columns and 'version_source' not in columns:
            db.execute('DROP TABLE studio_body_fts')
            db.execute('DROP TABLE IF EXISTS studio_body_stamps')
        db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS studio_body_fts USING fts5("
                   "path UNINDEXED,chapter_id UNINDEXED,number UNINDEXED,display_number UNINDEXED,"
                   "reading_order UNINDEXED,volume UNINDEXED,title UNINDEXED,revision UNINDEXED,"
                   "version_id UNINDEXED,version_source UNINDEXED,content,tokenize='trigram')")
        db.execute('CREATE TABLE IF NOT EXISTS studio_body_stamps (path TEXT PRIMARY KEY,stamp TEXT NOT NULL)')
        self.known = dict(db.execute('SELECT path,stamp FROM studio_body_stamps'))
        # path is UNINDEXED in FTS5. Locate rows once, including any duplicates.
        self.rowids = {}
        for rowid, path in db.execute('SELECT rowid,path FROM studio_body_fts'):
            self.rowids.setdefault(path, []).append(rowid)

    def _current(self, path, stamp):
        return self.known.get(path) == stamp and len(self.rowids.get(path, ())) == 1

    def _update_catalog(self, path, source, before, stamp):
        """Renumbering a chapter does not invalidate the bytes of its draft."""
        if source.formal or path not in self.scanned or len(self.rowids.get(path, ())) != 1:
            return False
        try:
            previous = json.loads(self.known[path])
        except (KeyError, TypeError, ValueError):
            return False
        # Keep the previous stamp format for rollback. Only display number,
        # reading order, volume and title may differ. A new binding, version
        # or malformed cache is always verified against the original file.
        chapter, slot, display, position, volume, title = source.identity
        if (not isinstance(previous, list) or len(previous) != 10
                or previous[:3] != [before, chapter, slot]
                or previous[7:] != [*source.version(path), None]):
            return False
        self.db.execute('UPDATE studio_body_fts SET display_number=?,reading_order=?,volume=?,title=? WHERE rowid=?',
                        (display, position, volume, title, self.rowids[path][0]))
        self.db.execute('UPDATE studio_body_stamps SET stamp=? WHERE path=?', (stamp, path))
        return True

    def _remove_rows(self, path):
        for rowid in self.rowids.get(path, ()):
            self.db.execute('DELETE FROM studio_body_fts WHERE rowid=?', (rowid,))

    def _sources(self, story):
        sources = {}
        retained = set()
        for chapter in self.manuscripts.chapters(self.identities):
            identity = (chapter.chapter_id, str(chapter.storage_number), str(chapter.display_number),
                        str(chapter.reading_order), chapter.volume_id, chapter.title or f'第 {chapter.display_number} 章')
            entry = self.manuscripts.entry(chapter)
            legacy = None
            if entry and entry.get('publication') is None and entry.get('body_sha256'):
                try:
                    paths = self.manuscripts.legacy_candidates(chapter, entry)
                    key = _legacy_stamp(self.workspace, paths, identity, entry)
                except (*SOURCE_ERRORS, KeyError, TypeError):
                    paths = []
                if paths:
                    cached = next((rel for rel in paths if self._current(rel, key)), None)
                    if cached:
                        retained.add(cached)
                        continue
                    legacy = (paths, entry, key)
            formal = self.manuscripts.resolve(chapter, verify=False)
            if formal is None:
                for path in chapter.bodies:
                    sources[path] = _Source(identity)
            elif formal['source_path']:
                sources[formal['source_path']] = _Source(identity, formal, legacy)
        if story:
            identity = (story['id'], '0', '0', '0', '', story['title'])
            for version in story['versions']:
                sources[version['path']] = _Source(identity)
        return sources, retained

    def _changed(self, sources, obsolete):
        for path, source in sources.items():
            try:
                formal = source.formal
                if not formal and path in self.scanned:
                    # A fresh directory entry is sufficient to compare stamps.
                    # _store still reads through the workspace and stats again.
                    files = (self.workspace.root / path,)
                    before = [_stamp(self.scanned[path])]
                else:
                    files = self.manuscripts.source_files(formal) if formal else (safe(self.workspace.root, path),)
                    before = _stamps(files)
                stamp = source.legacy[2] if source.legacy else json.dumps([
                    before, *source.identity, *source.version(path), (formal or {}).get('body_sha256')])
                if not self._current(path, stamp) and not self._update_catalog(path, source, before, stamp):
                    yield _Pending(path, source, files, before, stamp)
            except SOURCE_ERRORS:
                if not source.formal:
                    raise
                obsolete.add(path)

    def _store(self, update, future):
        path, source = update.path, update.source
        if source.formal:
            document = self.manuscripts.document(source.formal)
        elif future is not None:
            document = future.result()
        else:
            document = self.workspace.content(path, read_only=True)
        if _stamps(update.files) != update.before:
            raise ConsoleError('建立索引期间正文改变，请重试', 409)
        if source.legacy:
            paths, entry, stamp = source.legacy
            if _legacy_stamp(self.workspace, paths, source.identity, entry) != stamp:
                raise ConsoleError('建立索引期间旧稿候选改变，请重试', 409)
        self._remove_rows(path)
        self.db.execute('INSERT INTO studio_body_fts VALUES (?,?,?,?,?,?,?,?,?,?,?)',
                        (path, *source.identity, document['etag'], *source.version(path), normalized(document)))
        self.db.execute('INSERT OR REPLACE INTO studio_body_stamps VALUES (?,?)', (path, update.stamp))

    def _prefetch(self, changes, pool):
        """Keep at most four future results, refilling after each write."""
        first = list(islice(changes, 2))
        updates = chain(first, changes)
        if len(first) < 2 or MAX_DRAFT_READERS == 1:
            for update in updates:
                yield update, None
            return
        pending = deque()
        for update in updates:
            if len(pending) == MAX_DRAFT_READERS:
                yield pending.popleft()
            read = None
            if not update.source.formal:
                read = pool.submit(self.workspace.content, update.path, read_only=True)
            pending.append((update, read))
        while pending:
            yield pending.popleft()

    def refresh(self, story):
        sources, retained = self._sources(story)
        obsolete = (self.known.keys() | self.rowids.keys()) - sources.keys() - retained
        changes = self._changed(sources, obsolete)
        with ThreadPoolExecutor(max_workers=MAX_DRAFT_READERS, thread_name_prefix='manuscript-read') as pool:
            for update, read in self._prefetch(changes, pool):
                try:
                    self._store(update, read)
                except SOURCE_ERRORS:
                    if not update.source.formal:
                        raise
                    # Never display cached text or substitute a draft for a
                    # missing, corrupt or concurrently changed official version.
                    obsolete.add(update.path)
        for path in obsolete:
            self._remove_rows(path)
            self.db.execute('DELETE FROM studio_body_stamps WHERE path=?', (path,))
        return len(sources) + len(retained) - len(obsolete & sources.keys())
