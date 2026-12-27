"""Read formal text from the existing State ledger and chapter version archive."""
import hashlib
import re
from dataclasses import replace
from pathlib import PurePosixPath

from app.chapter_identity import CARD_ID, ChapterRef, body_storage, committed_addresses, committed_proposal
from app.errors import ConsoleError
from app.projects.service import committed_ledger
from app.tasks.router import core_workflow
from app.workspace.service import text_document


HASH = re.compile(r'[0-9a-f]{64}')


class FormalManuscripts:
    def __init__(self, workspace, engine, entries=None):
        self.workspace = workspace
        self.engine = engine
        if entries is None:
            with workspace._save_lock:
                state_dir = workspace.root / 'state'
                if (state_dir / '.commit.lock').exists() or (state_dir / 'proposed/transaction.json').exists():
                    raise ConsoleError('State 事务待恢复，暂不能读取正式书稿', 409,
                                       code='STATE_TRANSACTION_PENDING')
                try:
                    ledger = workspace.content('state/chapter-ledger.yaml')['content']
                except ConsoleError as error:
                    if error.status != 404:
                        raise
                    entries = ()
                else:
                    entries = committed_ledger(ledger) if len(ledger) <= 65536 else committed_ledger.__wrapped__(ledger)
        self.entries = tuple(entries)
        addresses = committed_addresses(workspace, self.entries)
        self.by_slot = {addresses[entry['chapter']]: entry for entry in self.entries if entry.get('chapter') in addresses}
        self.by_id = {entry['publication']['chapter_id']: entry for entry in self.entries
                      if isinstance(entry.get('publication'), dict) and isinstance(entry['publication'].get('chapter_id'), str)}

    def entry(self, chapter):
        return self.by_id.get(chapter.chapter_id) or self.by_slot.get(chapter.storage_number)

    def chapters(self, index):
        """Use sealed display data even if an editable card or file is unavailable."""
        rows = {chapter.chapter_id: chapter for chapter in index.chapters}
        for identity, entry in self.by_id.items():
            publication = entry['publication']
            catalog = publication.get('catalog')
            chapter = rows.get(identity)
            if chapter is None:
                slot = body_storage(publication['source_path'])
                alias = index.by_slot.get(slot)
                if alias and not alias.card and alias.chapter_id not in self.by_id:
                    rows.pop(alias.chapter_id, None)
                chapter = ChapterRef(identity, '', entry['chapter'], entry['chapter'], slot,
                                     None, None, None, None, ())
            if catalog is not None:
                chapter = replace(chapter, volume_id=catalog['volume_id'], display_number=catalog['display_number'],
                                  reading_order=catalog['reading_order'], title=catalog['title'])
            elif chapter.card is None and CARD_ID.fullmatch(identity):
                # No historical claim about a missing card can be reconstructed from its slot.
                chapter = replace(chapter, volume_id='', display_number=entry['chapter'],
                                  reading_order=entry['chapter'], title=None)
            rows[identity] = chapter
        return sorted(rows.values(), key=lambda row: (row.reading_order, row.chapter_id))

    def resolve(self, chapter, *, verify=True):
        """A broken committed reference is visible and cannot silently fall back to a draft."""
        original = chapter.canonical_body('final')
        entry = self.entry(chapter)
        if entry is None:
            return ({'source': 'LEGACY_FINAL_FILE', 'source_path': original,
                     'chapter_id': chapter.chapter_id, 'state_revision': None} if original else None)

        hash_ = entry.get('body_sha256')
        publication = entry.get('publication')
        base = {'chapter_id': chapter.chapter_id, 'body_sha256': hash_, 'state_revision': entry.get('revision'),
                'proposal_id': entry.get('proposal_id'), 'proposal_sha256': entry.get('proposal_sha256'),
                'committed_at': entry.get('committed_at')}
        try:
            if publication is not None:
                path = publication['source_path']
                version = publication['version_id']
                catalog = publication.get('catalog')
                if catalog is None and chapter.card is None and CARD_ID.fullmatch(chapter.chapter_id):
                    raise ValueError('旧提交缺少可核对的卷章标题和编号，请从备份核对章卡或选择已归档版本')
                if (publication['chapter_id'] != chapter.chapter_id or not chapter.storage_number
                        or body_storage(path) != chapter.storage_number or not HASH.fullmatch(hash_ or '')
                        or not re.fullmatch(r'revision_[0-9a-f]{32}', version)):
                    raise ValueError('正文版本与章节身份或哈希不匹配')
                ref = {**base, 'source': 'STATE_COMMIT', 'source_path': path, 'version_id': version,
                       'final_sha256': publication['final_sha256'], 'base_sha256': publication['base_sha256']}
                if catalog is not None:
                    ref['catalog'] = catalog
                if verify:
                    self.document(ref)
                return ref

            # V2.25.10 and earlier wrote only the original body hash and proposal.
            # A non-state Final file remains separately identifiable as legacy.
            if not HASH.fullmatch(hash_ or ''):
                if original:
                    return {'source': 'LEGACY_FINAL_FILE', 'source_path': original,
                            'chapter_id': chapter.chapter_id, 'state_revision': None}
                raise ValueError('旧 State 台账缺少可核对的正文哈希')
            for path in self.legacy_candidates(chapter, entry):
                doc = self.workspace.content(path)
                if doc['etag'] == hash_:
                    return {**base, 'source': 'VERIFIED_LEGACY_COMMIT', 'source_path': path,
                            'version_id': 'legacy_' + hashlib.sha256(f"{path}\0{hash_}".encode()).hexdigest()}
            raise ValueError('旧 State 台账与可读取的正文不匹配')
        except (ConsoleError, OSError, ValueError, KeyError, TypeError) as error:
            return {**base, 'source': 'STATE_CONFLICT', 'source_path': None, 'error': str(error)[:300]}

    def legacy_candidates(self, chapter, entry):
        """Candidate paths from legacy receipts, without reading manuscript bytes."""
        proposal = committed_proposal(self.workspace, entry)
        paths = ([proposal['final']['body_path']] if proposal else
                 [chapter.canonical_body('final'), chapter.canonical_body('draft')])
        return [path for path in paths if path and body_storage(path) == chapter.storage_number]

    def source_files(self, ref):
        """Files whose identity invalidates a derived text index entry."""
        if ref['source'] == 'STATE_COMMIT':
            workflow = core_workflow(self.engine)
            metadata, content, _ = workflow.manuscript_snapshot_paths(
                self.workspace.root, ref['source_path'], ref['version_id'])
            return metadata, content
        return (self.workspace.resolve(ref['source_path']),)

    def document(self, ref):
        """Return the exact approved bytes for modern references, including after an external edit."""
        path = ref['source_path']
        if ref['source'] == 'STATE_COMMIT':
            workflow = core_workflow(self.engine)
            try:
                blob = workflow.read_manuscript_snapshot(self.workspace.root, path, ref['version_id'],
                                                          ref['body_sha256'], self.workspace.max_bytes)
                return text_document(path, blob, ref.get('committed_at'), False)
            except (ConsoleError, OSError, ValueError, KeyError, TypeError) as error:
                raise ConsoleError('正式正文归档缺失或校验失败', 409, code='FORMAL_VERSION_CONFLICT') from error
        doc = self.workspace.content(path)
        if ref.get('body_sha256') and doc['etag'] != ref['body_sha256']:
            raise ConsoleError('旧正式稿正文已变化，无法核对原 State 提交', 409, code='FORMAL_VERSION_CONFLICT')
        return doc


def working_version_id(path):
    """Select a particular editable file. The export receipt also binds its actual bytes."""
    return 'working_' + hashlib.sha256(path.encode()).hexdigest()[:32]


def working_versions(chapter):
    return [{'id': working_version_id(path), 'path': path,
             'source': 'REVISION' if PurePosixPath(path).stem.startswith('manual-') else 'DRAFT'}
            for path in chapter.bodies if path != chapter.canonical_body('final')]
