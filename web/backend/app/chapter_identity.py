"""Resolve chapter cards and legacy manuscript locations within one project."""
import hashlib
import json
import re
from collections import defaultdict
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, StrictInt

from app.errors import ConsoleError
from app.library.storage import read
from app.tasks.storage import atomic_json


BINDINGS_PATH = 'metadata/chapter-identities.json'
CARD_ID = re.compile(r'chapter_[0-9a-f]{32}')
SLOT_PATH = re.compile(r'^(?:chapters|outlines|reviews|state/proposed)/(?:chapter[-_])?(\d{1,5})(?:[._/-]|$)')
BODY_PATH = re.compile(
    r'^chapters/(?:(?:chapter[-_]\d{1,5})/(?:draft|final|manual-[a-z0-9-]+)'
    r'|(?:chapter[-_])?\d{1,5}(?:[-_](?:draft|final))?)\.(?:txt|md)$'
)
MAX_SLOT = 99999


def storage_from_path(path):
    match = SLOT_PATH.match(path)
    return int(match[1]) if match and int(match[1]) else None


def body_storage(path):
    return storage_from_path(path) if BODY_PATH.fullmatch(path) else None


def committed_proposal(workspace, entry):
    id = entry.get('proposal_id', '')
    if not isinstance(id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', id):
        return None
    path = f'state/proposed/{id}.yaml'
    try:
        if not workspace.resolve(path).is_file():
            return None
        value = workspace.yaml_file(path)
        final = value['final']
        expected = entry.get('proposal_sha256')
        if expected and hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest() != expected:
            return None
        if (value['proposal_id'] == id and final['chapter'] == entry.get('chapter')
                and final['body_sha256'] == entry.get('body_sha256') and body_storage(final['body_path'])):
            return value
    except (ConsoleError, OSError, TypeError, KeyError, ValueError):
        return None
    return None


def committed_addresses(workspace, entries):
    """Relate each commit sequence to its recorded manuscript address."""
    result = {}
    for entry in entries:
        sequence = entry.get('chapter')
        if type(sequence) is not int or sequence < 1:
            continue
        publication = entry.get('publication')
        if isinstance(publication, dict):
            slot = body_storage(publication.get('source_path', ''))
        else:
            proposal = committed_proposal(workspace, entry)
            slot = body_storage(proposal['final']['body_path']) if proposal else None
        result[sequence] = slot or sequence
    return result


def load_bindings(workspace):
    path = workspace.resolve(BINDINGS_PATH)
    if not path.exists():
        return {}
    try:
        with path.open(encoding='utf-8-sig') as stream:
            value = json.load(stream)
        return parse_bindings(value)
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ConsoleError('章节身份记录无效，请先恢复或核对备份', 409) from error


def parse_bindings(value):
    bindings = value['bindings']
    if value['version'] != 1 or not isinstance(bindings, dict):
        raise ValueError('Unexpected binding format')
    if any(not CARD_ID.fullmatch(id) or type(n) is not int or not 1 <= n <= MAX_SLOT
           for id, n in bindings.items()) or len(bindings) != len(set(bindings.values())):
        raise ValueError('Invalid chapter storage bindings')
    return bindings


def payload(bindings):
    return {'version': 1, 'bindings': dict(sorted(bindings.items()))}


@dataclass(frozen=True)
class ChapterRef:
    chapter_id: str
    volume_id: str
    display_number: int
    reading_order: int
    storage_number: int | None
    body_directory: str | None
    plan_path: str | None
    card: dict | None
    title: str | None
    bodies: tuple[str, ...]

    def public(self):
        return {key: getattr(self, key) for key in (
            'chapter_id', 'volume_id', 'display_number', 'reading_order',
            'storage_number', 'body_directory', 'plan_path')}

    def canonical_body(self, kind):
        for path in self.bodies:
            stem = PurePosixPath(path).stem
            if stem == kind or stem.endswith(('-' + kind, '_' + kind)):
                return path
        if kind == 'draft':
            return next((path for path in self.bodies if '/' not in path.removeprefix('chapters/')
                         and not PurePosixPath(path).stem.endswith(('-final', '_final'))), None)
        return None


def chapter_catalog(chapter, volumes):
    """The human-facing identity stored beside the approved manuscript."""
    return {
        'volume_id': chapter.volume_id,
        'volume_title': next(((v.get('title') or '') for v in volumes
                              if v['id'] == chapter.volume_id), ''),
        'display_number': chapter.display_number,
        'reading_order': chapter.reading_order,
        'title': chapter.title or '',
    }


def preserve_formal_layout(current, proposed, entries):
    """Reject writes that leave the existing formal chain without the same addresses."""
    addresses = committed_addresses(current.workspace, entries)
    for entry in entries:
        sequence = entry['chapter']
        slot = addresses[sequence]
        publication = entry.get('publication') or {}
        before = current.by_slot.get(slot)
        identity = publication.get('chapter_id') or (before.chapter_id if before else '')
        after = proposed.by_id.get(identity) if identity else proposed.by_slot.get(slot)
        sealed = publication.get('catalog')
        if sealed is None and before and (before.card or not CARD_ID.fullmatch(before.chapter_id)):
            if not current.uses_reading_order(before) or before.reading_order == sequence:
                sealed = chapter_catalog(before, current.volumes)
        if after is None or after.storage_number != slot or (before and before.card and not after.card):
            reason = '删除、合并或改绑已提交章节会失去正式目录归属'
        elif proposed.uses_reading_order(after) and after.reading_order != sequence:
            reason = '插章、移卷或排序会改变已提交章节的阅读顺序'
        elif sealed is not None and chapter_catalog(after, proposed.volumes) != sealed:
            reason = '该操作会改变已提交章节的卷、编号、顺序或正式标题'
        else:
            continue
        details = sealed or (chapter_catalog(before, current.volumes) if before else {})
        label = details.get('title') or f'第 {details.get("display_number", sequence)} 章'
        raise ConsoleError(f'已提交章节「{label}」：{reason}。当前规划未写入。',
                           409, code='FORMAL_LAYOUT_CONFLICT', params={
                               'chapter_id': identity, 'sequence': sequence, 'reason': reason, **details,
                           })


class ChapterIndex:
    def __init__(self, workspace, volumes, cards, *, bindings=None, files=None, claim_legacy=True):
        if not hasattr(workspace,'list_files'):
            from app.workspace.service import WorkspaceService
            workspace=WorkspaceService(workspace.root)
        self.workspace = workspace
        ranked = sorted(enumerate(volumes), key=lambda item: (item[1].get('number',item[0]+1),item[0]))
        self.volumes = [volume for _,volume in ranked]
        self.cards = cards
        self.files = files if files is not None else workspace.list_files(include_reviews=True)
        self.stored = load_bindings(workspace) if bindings is None else dict(bindings)
        self.bindings = dict(self.stored)
        self.conflicts = []
        volume_order = {v['id']: i for i, v in enumerate(self.volumes)}
        manual = read(workspace.resolve('metadata/manual-chapters.json'), {})
        manual = {key:value for key,value in manual.items() if isinstance(value,dict)} if isinstance(manual,dict) else {}
        evidence = defaultdict(list)
        for file in self.files:
            slot = storage_from_path(file['path'])
            if slot is not None:
                evidence[slot].append(file['path'])
        for raw in manual:
            if isinstance(raw, str) and raw.isdigit() and 1 <= int(raw) <= MAX_SLOT:
                evidence.setdefault(int(raw), [])
        self.evidence = evidence
        assigned = set(self.stored.values())
        unbound = defaultdict(list)
        for card in cards:
            if card['id'] not in self.stored:
                unbound[card['number']].append(card)
        blocked_ids = set()
        blocked_slots = set()
        for number, candidates in unbound.items() if claim_legacy else ():
            if number not in evidence or number in assigned:
                continue
            hint = manual.get(str(number), {}).get('volume_id')
            matching = [c for c in candidates if c['volume'] == hint]
            if hint and not matching:
                continue
            if len(candidates) == 1 or len(matching) == 1:
                owner = (matching or candidates)[0]
                self.bindings[owner['id']] = number
                assigned.add(number)
            else:
                ids = sorted(c['id'] for c in candidates)
                blocked_ids.update(ids)
                blocked_slots.add(number)
                self.conflicts.append({'storage_number': number, 'chapter_ids': ids,
                                       'paths': sorted(evidence[number])})

        occupied = set(evidence) | assigned
        pending = sorted((c for c in cards if c['id'] not in self.bindings and c['id'] not in blocked_ids),
                         key=lambda c: (volume_order.get(c['volume'],len(volume_order)),c.get('order',c['number']),c['id']))
        free = 1
        for card in pending:
            number = card['number']
            if number in occupied or number > MAX_SLOT:
                while free in occupied:
                    free += 1
                if free > MAX_SLOT:
                    raise ConsoleError('作品章节存储编号已用尽', 409)
                number = free
            self.bindings[card['id']] = number
            occupied.add(number)
            assigned.add(number)

        rows = [(c['id'], c['volume'], c['number'], c.get('order',c['number']), self.bindings.get(c['id']), c, c.get('title'))
                for c in cards]
        primary_volume = self.volumes[0]['id'] if self.volumes else ''
        for number in set(evidence) - assigned - blocked_slots:
            info = manual.get(str(number), {})
            if not info and not any(path.startswith(('chapters/','outlines/')) for path in evidence[number]):
                continue
            key = hashlib.sha256(f'chapter-{number}'.encode()).hexdigest()[:24]
            rows.append(('manual_' + key, info.get('volume_id') or primary_volume, info.get('display_number',number),
                         info.get('order', number), number, None, info.get('title')))
        # A deleted card keeps its old address reserved. If it still has a manuscript,
        # expose that manuscript by its original identity as a legacy chapter.
        active = {c['id'] for c in cards}
        for id, number in self.stored.items():
            if id in active or not any(body_storage(path) for path in evidence.get(number, ())):
                continue
            info = manual.get(str(number), {})
            rows.append((id, info.get('volume_id') or primary_volume, number, info.get('order', number),
                         number, None, info.get('title')))
        rows.sort(key=lambda row: (volume_order.get(row[1], len(volume_order)), row[3], row[0]))
        self.chapters = []
        for sequence, (id, volume, display, _, storage, card, title) in enumerate(rows, 1):
            bodies = tuple(sorted((path for path in evidence.get(storage, ()) if body_storage(path)),
                                  key=lambda path: (path.endswith('.md'), path)))
            directory = next((path.rsplit('/', 1)[0] for path in bodies if path.count('/') == 2),
                             f'chapters/chapter-{storage}') if storage else None
            if card:
                plan = f'outlines/chapters/{id}.yaml'
            else:
                plan = next((p for p in evidence.get(storage, ()) if p.startswith('outlines/') and
                             p.endswith(('.yaml', '.yml'))), None)
            self.chapters.append(ChapterRef(id, volume, display, sequence, storage, directory, plan,
                                           card, title, bodies))
        self.by_id = {entry.chapter_id: entry for entry in self.chapters}
        self.by_slot = {entry.storage_number: entry for entry in self.chapters if entry.storage_number}
        self.blocked_slots = blocked_slots

    def free_slot(self, preferred):
        occupied = set(self.evidence) | set(self.bindings.values())
        if preferred not in occupied:
            return preferred
        for number in range(1, MAX_SLOT + 1):
            if number not in occupied:
                return number
        raise ConsoleError('作品章节存储编号已用尽', 409)

    def sequence(self, chapter, committed):
        existing = next((sequence for sequence, address in committed.items()
                         if address == chapter.storage_number), None)
        if existing is not None:
            return existing
        return chapter.reading_order if self.uses_reading_order(chapter) else chapter.storage_number

    def uses_reading_order(self, chapter):
        return bool(self.stored) or chapter.display_number != chapter.storage_number

    def before(self, chapter, committed):
        if not self.uses_reading_order(chapter):
            return [n for n in committed if n < chapter.storage_number]
        prior = []
        for sequence, slot in sorted(committed.items()):
            entry = self.by_slot.get(slot)
            if entry is None or entry.reading_order >= chapter.reading_order:
                break
            prior.append(sequence)
        return prior

    def prefix_matches(self, chapter, committed):
        if not self.uses_reading_order(chapter):
            return True
        return all(sequence <= len(self.chapters) and self.chapters[sequence - 1].storage_number == slot
                   for sequence, slot in committed.items())

    def resolve(self, *, chapter_id=None, storage_number=None, path=None):
        selectors = []
        if chapter_id is not None:
            selectors.append(self.by_id.get(chapter_id))
        if path is not None:
            slot = body_storage(path)
            if slot is None:
                raise ConsoleError('请选择章节正文', 422)
            if storage_number is not None and slot != storage_number:
                raise ConsoleError('正文路径和章节存储号不一致', 409)
            storage_number = slot
        if storage_number is not None:
            if storage_number in self.blocked_slots:
                raise ConsoleError('旧正文的卷与章卡归属有歧义，请先核对章节身份', 409)
            selectors.append(self.by_slot.get(storage_number))
        if not selectors:
            raise ConsoleError('请提供章 ID、正文路径或存储号', 422)
        if any(entry is None for entry in selectors):
            raise ConsoleError('章节不存在或不属于当前作品', 404)
        selected = selectors[0]
        if any(entry.chapter_id != selected.chapter_id for entry in selectors[1:]):
            raise ConsoleError('章节 ID 和正文定位不一致', 409)
        if selected.storage_number is None:
            raise ConsoleError('该章有待确认的旧正文归属，请先核对章节身份', 409)
        return selected

    def preview(self):
        result = {'chapters': [entry.public() for entry in self.chapters],
                  'conflicts': sorted(self.conflicts, key=lambda x: x['storage_number']),
                  'binding_path': BINDINGS_PATH}
        fingerprints = {}
        for conflict in self.conflicts:
            for path in conflict['paths']:
                raw = self.workspace.resolve(path, allow_reviews=True).read_bytes()
                fingerprints[path] = hashlib.sha256(raw).hexdigest()
        stamp = [result, payload(self.stored), fingerprints]
        result['etag'] = hashlib.sha256(json.dumps(stamp, sort_keys=True).encode()).hexdigest()
        return result

    def migrate(self, etag, choices):
        if self.preview()['etag'] != etag:
            raise ConsoleError('章节身份资料已变化，请刷新预览', 409)
        decisions = defaultdict(list)
        for id, number in choices.items():
            if self.stored.get(id) != number:
                decisions[number].append(id)
        by_number = {item['storage_number']: item['chapter_ids'] for item in self.conflicts}
        for number, ids in decisions.items():
            if len(ids) != 1 or ids[0] not in by_number.get(number, ()):
                raise ConsoleError('只能为有歧义的旧正文确认一个候选章卡', 409)
        if set(decisions) != set(by_number):
            raise ConsoleError('仍有旧正文需要明确归属', 409)
        bindings = {**self.stored, **choices}
        rebound = ChapterIndex(self.workspace, self.volumes, self.cards, bindings=bindings, files=self.files)
        changed = rebound.bindings != self.stored
        if changed:
            atomic_json(self.workspace.resolve(BINDINGS_PATH), payload(rebound.bindings))
        persisted = ChapterIndex(self.workspace, self.volumes, self.cards, files=self.files)
        return {**persisted.preview(), 'changed': changed}


class MigrationRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    etag: str = Field(pattern=r'^[0-9a-f]{64}$')
    bindings: dict[str, StrictInt] = Field(default_factory=dict)
    confirm: Literal[True]


def routes(planning):
    router = APIRouter(prefix='/api/projects/{project}/chapter-identities')

    @router.get('')
    def preview(project: str):
        return planning.identities(project).preview()

    @router.get('/resolve')
    def resolve(project: str, chapter_id: str | None = None, storage_number: int | None = None,
                path: str | None = None):
        return planning.identities(project).resolve(chapter_id=chapter_id, storage_number=storage_number,
                                                    path=path).public()

    @router.post('/migrate')
    def migrate(project: str, body: MigrationRequest):
        ws = planning.characters.writable(project)
        with planning.registry.lock, ws._save_lock:
            return planning.identities(project).migrate(body.etag, body.bindings)

    return router
