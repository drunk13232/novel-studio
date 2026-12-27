"""Author-controlled historical revision on the existing Final and State transaction."""
from copy import deepcopy
from dataclasses import dataclass
from pathlib import PurePosixPath
import re
from typing import Literal

from pydantic import Field

from app.ai.controls import RequestControls
from app.chapter_identity import BINDINGS_PATH, committed_addresses, committed_proposal
from app.errors import ConsoleError
from app.formal_manuscript import FormalManuscripts
from app.library.storage import checkpoint, now, read, safe, write
from app.projects.writing_config import writing
from app.state_editions import HISTORY_ID, archive_path, opened, seal, source_projects
from app.studio_tools import normalized
from app.tasks.router import core_workflow
from app.workspace.service import text_document
from .revision_impact import cues, forecast, state_changes
from .literary_core import authored
from .state_bridge import Correction, Source, corrected_proposal, proposal_details, source
from .state_tasks import HistoricalReview, prepare
from .writing import Strict


LEDGER = 'chapter-ledger.yaml'
CURRENT = 'current-story-state.yaml'
BAD_EVIDENCE = (OSError, ValueError, KeyError, TypeError, IndexError, ConsoleError)
RECOVERY = '请在数据中心检查该作品的备份，恢复到独立作品核对缺失记录，或使用含完整正文、Final 和 Diff 的已验证备份恢复。'


class Stage(Strict):
    stage: Literal['final', 'memory', 'validate']
    story_time: str = Field(default='', max_length=80)
    source: Source | None = None
    use_original: bool = False
    ai_controls: RequestControls | None = None
    confirm: bool = False


class Approval(Strict):
    approval_sha256: str = Field(pattern=r'^[0-9a-f]{64}$')
    confirm: bool = False


class Preview(Source):
    restart_of: str | None = Field(default=None, pattern='^' + HISTORY_ID + '$')


def narrative(state):
    """Compare the entire Checker State except ledger and transaction counters."""
    current = state[CURRENT]
    return {**{k: v for k, v in state.items() if k not in {LEDGER, CURRENT}},
            CURRENT: {k: v for k, v in current.items() if k != 'revision'}}


def source_ref(final):
    return {'path': final['body_path'], 'revision': final['body_sha256'], 'version_id': final['version_id']}


def independent(ws, chapter, path, revision):
    if not PurePosixPath(path).stem.startswith('manual-') or path not in chapter.bodies:
        raise ConsoleError('请选择本章另存的独立修订稿', 409)
    document = ws.content(path)
    if not document['editable'] or document['etag'] != revision:
        raise ConsoleError('独立修订稿已变化或已成为正式稿，请刷新', 409)
    return document


@dataclass
class Active:
    ws: object
    w: object
    index: object
    state: dict

    @property
    def entries(self):
        return self.state[LEDGER]['entries']

    @property
    def root(self):
        return self.ws.root

    @property
    def sha(self):
        return self.w.digest(self.state)

    def chain(self, project):
        """Verify each archived pre-chapter basis, receipt and the resulting active lineage."""
        addresses = committed_addresses(self.ws, self.entries)
        projects = source_projects(self.root, project)
        records = []
        for entry in self.entries:
            number = entry['chapter']
            try:
                chapter = self.index.resolve(storage_number=addresses[number])
                if not self.index.prefix_matches(chapter, addresses):
                    raise ValueError('已提交章节的阅读顺序发生变化')
                proposal = committed_proposal(self.ws, entry)
                if not proposal:
                    raise ValueError('缺少有效的旧 Proposed Diff')
                final = proposal['final']
                publication = entry.get('publication')
                verified = self.w.verify_final(self.root, final, historical=True)['checker_input']
                if not publication or not verified:
                    raise ValueError('旧 Final 缺少完整的审查前 State 或正文归档')
                expected = {'chapter_id': chapter.chapter_id, 'version_id': final['version_id'],
                            'source_path': final['body_path'], 'final_sha256': self.w.digest(final),
                            'base_sha256': proposal['base_sha256']}
                if 'catalog' in final['inputs']:
                    expected['catalog'] = final['inputs']['catalog']
                if (verified['project_id'] not in projects or final['chapter_id'] != chapter.chapter_id
                        or publication != expected):
                    raise ValueError('版本见证与正式台账不一致')
                baseline = verified['checker_view']['state']
                self.w.validate_state(baseline)
                if len(baseline[LEDGER]['entries']) != number - 1:
                    raise ValueError('历史 State 缺少本章之前的完整台账')
                if records and narrative(baseline) != narrative(records[-1]['result']):
                    raise ValueError('冻结的前后 State 无法衔接，存在未记录的 State 变化')
                result, validation = self.validated(proposal, baseline, historical=True)
                body = self.w.read_manuscript_snapshot(self.root, final['body_path'], final['version_id'],
                                                        final['body_sha256'])
                doc = text_document(final['body_path'], body, None, False)
                anchor = result[CURRENT]['project']['story_date']
                self.w.timestamp(anchor)
                records.append({'chapter': chapter, 'entry': entry, 'proposal': proposal, 'baseline': baseline,
                                'result': result, 'body': normalized(doc), 'source': source_ref(final),
                                'receipt_sha256': self.w.digest(validation), 'story_time': anchor})
            except BAD_EVIDENCE as error:
                raise ConsoleError(f'第 {number} 章历史证据缺失或无法校验。{str(error)[:230]}。{RECOVERY}', 409,
                                   code='HISTORY_EVIDENCE_UNAVAILABLE') from error
        if records and (narrative(records[-1]['result']) != narrative(self.state)
                        or self.state[CURRENT]['project']['current_chapter'] != len(records)):
            raise ConsoleError('当前 State 含台账外的变化，无法证明重放基线。' + RECOVERY, 409,
                               code='HISTORY_UNRECORDED_STATE')
        return records

    def get_proposal(self, proposal_id):
        if not re.fullmatch(r'chapter-[1-9][0-9]{0,4}-(?:[0-9a-f]{12}|author-[0-9a-f]{24})', proposal_id):
            raise ValueError('Invalid staged historical proposal')
        return self.w.y.read(self.ws.resolve('state/proposed/' + proposal_id + '.yaml'))

    def validated(self, proposal, baseline, *, historical=False):
        value = self.w.candidate(self.root, proposal, baseline=baseline, historical=historical)
        relative = 'state/proposed/' + proposal['proposal_id'] + '.validation.yaml'
        receipt = self.w.y.read(self.ws.resolve(relative))
        if self.w.validation_receipt(self.root, proposal, value) != receipt:
            raise ValueError('Diff 验证回执缺失、变动或对应其他基线')
        return value, receipt

    def future(self, records):
        boundary = records[-1]['chapter'].reading_order
        rows = []
        for chapter in self.index.chapters:
            if chapter.reading_order <= boundary:
                continue
            path = chapter.canonical_body('final') or chapter.canonical_body('draft')
            doc = self.ws.content(path) if path else None
            ref = {'path': path, 'revision': doc['etag']} if doc else None
            rows.append({'chapter': chapter, 'source': ref, 'body': normalized(doc) if doc else '', 'uncommitted': True})
        return rows

    def scope_files(self, records):
        # Files actually used by semantic Checkers, author associations,
        # chapter order, and versioned manuscript anchors.
        files = {BINDINGS_PATH, 'project.yaml', 'bible/relations.json', 'metadata/manual-chapters.json'}
        for record in [*records, *self.future(records)]:
            chapter = record['chapter']
            files.update(self.w.review_source_paths(self.root, chapter.plan_path))
        for folder in ('outlines/volumes', 'bible', 'metadata/studio/entity-anchors'):
            for file in safe(self.root, folder).rglob('*'):
                if file.is_file() and file.suffix in {'.md', '.txt', '.yaml', '.yml', '.json'}:
                    files.add(file.relative_to(self.root).as_posix())
        paths = {name: safe(self.root, name) for name in sorted(files)}
        scope = {name: self.w.digest(file.read_bytes()) if file.is_file() else None for name, file in paths.items()}
        notes = read(safe(self.root, 'metadata/studio/reading.json'), {}) or {}
        scope['literary'] = self.w.digest(authored({'notes': notes.get('notes', [])}))
        return scope

    def scope(self, records):
        return self.w.digest([self.scope_files(records),
                              [(row['chapter'].public(), row['receipt_sha256']) for row in records],
                              [(row['chapter'].public(), row['source']) for row in self.future(records)]])

    def author_files(self, records):
        rows = self.ws.list_files()
        paths = [row['path'] for row in rows if row['path'].startswith(('chapters/', 'outlines/', 'settings/',
                                                                        'characters/', 'bible/'))]
        return self.w.digest([self.scope_files(records), {path: self.w.digest(safe(self.root, path).read_bytes())
                                                          for path in sorted(paths)}])

    def book(self, project, state, records):
        formal = FormalManuscripts(self.ws, None, state[LEDGER]['entries'])
        volumes = {volume['id']: volume['title'] for volume in self.index.volumes}
        chapters = []
        for row in records:
            chapter = row['chapter']
            ref = formal.resolve(chapter, verify=False)
            if not ref or ref['source'] != 'STATE_COMMIT':
                raise ConsoleError('冻结整本旧版时发现无法核对的正式正文', 409)
            catalog = ref.get('catalog') or {
                'display_number': chapter.display_number, 'reading_order': chapter.reading_order,
                'title': chapter.title or '', 'volume_id': chapter.volume_id,
                'volume_title': volumes.get(chapter.volume_id, ''),
            }
            chapters.append({**chapter.public(), 'id': chapter.chapter_id, 'number': catalog['display_number'],
                             'display_number': catalog['display_number'], 'reading_order': catalog['reading_order'],
                             'title': catalog['title'] or '未命名章节', 'missing_title': not catalog['title'],
                             'volume': catalog['volume_id'], 'volume_id': catalog['volume_id'],
                             'volume_title': catalog['volume_title'],
                             'status': 'FINAL', 'final': ref['source_path'], 'draft': None, 'formal_version': ref})
        return {'project_id': project, 'title': state[CURRENT]['project']['title'],
                'state_revision': state[CURRENT]['revision'], 'chapters': chapters}


class HistoricalRevision:
    def __init__(self, service):
        self.s = service

    def active(self, p, ws=None, w=None, index=None):
        ws = ws or self.s.tools.writable(p)
        w = w or core_workflow(self.s.registry.engine)
        index = index or self.s.tools.planning.identities(p)
        try:
            return Active(ws, w, index, w.load_state(ws.root))
        except BAD_EVIDENCE as error:
            raise ConsoleError('无法读取正式 State，请核对事务恢复或备份。' + str(error)[:220], 409) from error

    def saved(self, ws, p, id):
        value = read(archive_path(ws.root, id, 'work.json'))
        if not value or value['project_id'] not in source_projects(ws.root, p) or value['id'] != id:
            raise ConsoleError('此作品没有该历史修订预览', 404)
        return value

    def persist(self, active, work):
        write(archive_path(active.root, work['id'], 'work.json'), work)

    def preview(self, p, body):
        ws = self.s.tools.writable(p)
        with self.s.tools.lock, self.s.lock, ws._save_lock:
            ws, chapter, w, index = source(self.s, p, body.path, body.revision)
            document = independent(ws, chapter, body.path, body.revision)
            active = self.active(p, ws, w, index)
            entry = FormalManuscripts(ws, self.s.registry.engine, active.entries).entry(chapter)
            if not entry:
                raise ConsoleError('该章尚未提交 State，请使用当前章工作流程', 409)
            target = entry['chapter']
            records = active.chain(p)
            scope = active.scope(records)
            selection = body.model_dump(exclude={'restart_of'})
            if body.restart_of:
                prior = self.saved(ws, p, body.restart_of)
                if prior['chapters'][prior['target'] - 1]['chapter_id'] != chapter.chapter_id:
                    raise ConsoleError('重新预览的正文与原修订章节不一致', 409)
            id = 'history_' + w.digest([p, chapter.chapter_id, selection, active.sha, scope, body.restart_of])[:32]
            path = archive_path(ws.root, id, 'work.json')
            if path.is_file():
                return self.public(active, self.saved(ws, p, id))
            version = checkpoint(ws.root, body.path, 'HISTORICAL_REVISION', '冻结作者选择的历史修订稿')
            if not version or version['sha256'] != body.revision:
                raise ConsoleError('修订稿在预览时变化，请重新选择', 409)
            chosen = {**selection, 'version_id': version['id']}
            rows, truncated = cues(self.s, p, target, chosen, normalized(document), [*records, *active.future(records)])
            work = {'id': id, 'project_id': p, 'base_sha256': active.sha,
                    'base_revision': active.state[CURRENT]['revision'], 'scope_sha256': scope,
                    'target': target, 'committed_count': len(records), 'choices': {str(target): chosen},
                    'steps': [], 'chapters': rows,
                    'stage': 'final', 'task_id': None, 'links_truncated': truncated}
            self.persist(active, work)
            return self.public(active, work)

    def progress(self, p, id):
        ws = self.s.tools.writable(p)
        with self.s.tools.lock, self.s.lock, ws._save_lock:
            return self.public(self.active(p, ws), self.saved(ws, p, id))

    def mark(self, active, work):
        return next((mark for mark in reversed(active.state[LEDGER].get('editions', []))
                     if mark['id'] == work['id']), None)

    def public(self, active, work):
        n = work['target'] + len(work['steps'])
        rows = work['chapters']
        result = {key: work[key] for key in ('id', 'base_sha256', 'base_revision', 'chapters', 'links_truncated')}
        result['changes'] = work.get('changes')
        result['target_chapter'] = work['target']
        result['next'] = None
        mark = self.mark(active, work)
        if mark:
            result.update(status=mark['action'], rollback_sha256=mark['sha256'],
                          previous_edition_id=work['id'] + '-before', new_edition_id=work['id'] + '-after')
        elif active.sha != work['base_sha256']:
            result['status'] = 'STALE'
        elif n > work['committed_count']:
            result.update(status='READY', approval_sha256=work['approval_sha256'])
        else:
            row = rows[n - 1]
            chapter = active.index.resolve(chapter_id=row['chapter_id'])
            original = row['source']
            chosen = work['choices'].get(str(n), original)
            options = []
            for path in chapter.bodies:
                if path != original['path'] and PurePosixPath(path).stem.startswith('manual-'):
                    doc = active.ws.content(path)
                    if doc['editable']:
                        options.append({'path': path, 'revision': doc['etag']})
            result.update(status='REVIEW', next={'chapter': n, 'chapter_id': row['chapter_id'],
                          'stage': work['stage'], 'story_time': row['story_time'], 'source': chosen,
                          'working_versions': options, 'task_id': work['task_id'],
                          'findings': work.get('findings', []), 'review_failed': work.get('review_failed', False)})
            if work.get('pending_proposal'):
                value=active.get_proposal(work['pending_proposal'])
                result['next']['proposal']={'id':value['proposal_id'],'proposal_sha256':active.w.digest(value),
                                            **proposal_details(active.ws,active.w,value)}
        return result

    def assert_scope(self, active, work, records, *, replacing=None):
        if self.mark(active, work) or active.sha != work['base_sha256'] or active.scope(records) != work['scope_sha256']:
            raise ConsoleError('正式 State、已读取的设定、章纲或关联已变化，请重新预览', 409, code='HISTORY_STALE')
        for position, source_ in work['choices'].items():
            if position == replacing:
                continue
            if active.ws.content(source_['path'])['etag'] != source_['revision']:
                raise ConsoleError('已选择的修订稿在预览后变化，请重新预览', 409, code='HISTORY_STALE')
            active.w.read_manuscript_snapshot(active.root, **archive_args(source_))

    def replay(self, active, work, records):
        pos = work['target'] - 1
        state = deepcopy(records[pos]['baseline'])
        # The captured narrative is the exact prior state. The active prefix
        # retains today's proved publication IDs, including any earlier rebase.
        ledger = deepcopy(active.state[LEDGER])
        ledger['entries'] = ledger['entries'][:pos]
        ledger['last_commit'] = ledger['entries'][-1]['committed_at'] if pos else None
        state[LEDGER] = ledger
        for step in work['steps']:
            record = records[pos]
            if step['chapter'] != pos + 1 or step['base_sha256'] != active.w.digest(state):
                raise ConsoleError('临时候选的历史基线或顺序变化，请重新预览', 409)
            if step['mode'] == 'REPLAYED':
                if not self.can_reuse(active, work, record, state, pos):
                    raise ConsoleError('旧 Diff 的安全重放依据已变化，请重新预览', 409)
                state = self.reuse(active, state, record, pos)
                proof = record['receipt_sha256']
            else:
                proposal = active.get_proposal(step['proposal_id'])
                chosen = work['choices'].get(str(pos + 1), record['source'])
                if (proposal.get('history_id') != work['id'] or source_ref(proposal['final']) != chosen
                        or proposal['final']['chapter_id'] != record['chapter'].chapter_id):
                    raise ConsoleError('历史候选与所选正文或章节不一致', 409)
                state, receipt = active.validated(proposal, state)
                proof = active.w.digest(receipt)
                active.w.record_commit(state, proposal, step['recorded_at'])
            if step['receipt_sha256'] != proof or step['result_sha256'] != active.w.digest(state):
                raise ConsoleError('历史候选与已验证的 Diff 或 State 摘要不一致', 409)
            pos += 1
        return state, pos

    def can_reuse(self, active, work, record, state, pos):
        row = work['chapters'][pos]
        return (pos + 1 > work['target'] and str(pos + 1) not in work['choices'] and not row['evidence']
                and narrative(state) == narrative(record['baseline'])
                and not active.w.changed_review_sources(active.root, record['proposal']['final']['inputs']))

    @staticmethod
    def reuse(active, state, record, pos):
        result = active.w.apply_extraction(state, record['proposal']['extraction'], pos + 1)
        result[LEDGER]['entries'].append(deepcopy(record['entry']))
        result[LEDGER]['last_commit'] = record['entry']['committed_at']
        return result

    def stage(self, p, id, req):
        if not req.confirm:
            raise ConsoleError('请确认本次历史审查使用所示正文和时间', 409)
        ws = self.s.tools.writable(p)
        with self.s.tools.lock, self.s.lock, ws._save_lock:
            active = self.active(p, ws)
            work = self.saved(ws, p, id)
            records = active.chain(p)
            upcoming = work['target'] + len(work['steps'])
            replacement = req.source is not None or req.use_original
            if req.source and req.use_original:
                raise ConsoleError('请选择一种用于重审的正文来源', 422)
            replacing = str(upcoming) if replacement and req.stage == 'final' and upcoming > work['target'] else None
            try:
                self.assert_scope(active, work, records, replacing=replacing)
                baseline, pos = self.replay(active, work, records)
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error
            tasks = self.s.manager(p).tasks
            pending = tasks.get(work['task_id'])
            request_sha256 = active.w.digest(req.model_dump(mode='json'))
            if pending and pending.status in {'QUEUED', 'PENDING', 'RUNNING'}:
                if work.get('stage_request_sha256') == request_sha256:
                    return pending.public()
                raise ConsoleError('此修订正在审查另一份正文或另一组参数，请等当前任务结束后重试', 409,
                                   code='HISTORY_STAGE_REQUEST_CONFLICT', params={'task_id': pending.id})
            retry_memory = req.stage == 'memory' and work['stage'] == 'validate' and bool(work.get('review_failed'))
            retry_final = req.stage == 'final' and replacement and work['stage'] in {'memory', 'validate'}
            if pos >= len(records) or (req.stage != work['stage'] and not retry_memory and not retry_final):
                raise ConsoleError('历史审查阶段已变化，请刷新', 409)
            work['stage'] = req.stage
            record = records[pos]
            chapter = record['chapter']
            if replacement and replacing is None:
                raise ConsoleError('仅可在重审后续章节的 Final 前选择替换正文', 409)
            if req.use_original:
                work['choices'].pop(str(pos + 1), None)
            elif req.source:
                independent(ws, chapter, req.source.path, req.source.revision)
                version = checkpoint(ws.root, req.source.path, 'HISTORICAL_REVISION', '冻结作者选择的后续修订')
                if not version or version['sha256'] != req.source.revision:
                    raise ConsoleError('保存的后续稿发生变化，请刷新', 409)
                work['choices'][str(pos + 1)] = {**req.source.model_dump(), 'version_id': version['id']}
            chosen = work['choices'].get(str(pos + 1), record['source'])
            proposal = work.get('pending_proposal') if req.stage == 'validate' else None
            task = None

            def still_current():
                latest = self.active(p, ws)
                current = self.saved(ws, p, id)
                if current['task_id'] != task.id or current['stage'] != req.stage or current['steps'] != work['steps']:
                    raise ConsoleError('历史审查的候选已变化，请刷新', 409)
                self.assert_scope(latest, current, latest.chain(p))

            def done(result):
                current = self.saved(ws, p, id)
                current['findings'] = result.get('findings', [])
                current['review_failed'] = result['result'] == 'FAIL'
                if current['review_failed']:
                    self.persist(active, current)
                    return
                if req.stage == 'final':
                    current['stage'] = 'memory'
                    current.pop('pending_proposal', None)
                elif req.stage == 'memory':
                    current['stage'] = 'validate'
                    current['pending_proposal'] = result['proposal_id']
                else:
                    self.after_validate(active, current, records, pos, baseline, result['proposal_id'])
                self.persist(active, current)

            historical = HistoricalReview(id, baseline, chosen['version_id'], still_current, done)
            try:
                task = prepare(self.s, p, chosen['path'], chosen['revision'], req.stage, proposal,
                               story_time=req.story_time, controls=req.ai_controls,
                               resolved=(ws, chapter, active.w, active.index), historical=historical)
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error
            work['task_id'] = task.id
            work['stage_request_sha256'] = request_sha256
            self.persist(active, work)
            return task.public()

    def correct(self, p, id, request):
        ws=self.s.tools.writable(p)
        with self.s.tools.lock,self.s.lock,ws._save_lock:
            active=self.active(p,ws)
            work=self.saved(ws,p,id)
            if self.mark(active,work) or work['stage']!='validate':
                raise ConsoleError('历史修订已离开候选审核阶段',409)
            pending=self.s.manager(p).tasks.get(work['task_id'])
            if pending and pending.status in {'QUEUED','PENDING','RUNNING'}:
                raise ConsoleError('等当前历史审查结束后再纠正候选',409)
            records=active.chain(p)
            try:
                self.assert_scope(active,work,records)
                baseline,pos=self.replay(active,work,records)
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error
            if pos>=len(records) or request.proposal_id!=work.get('pending_proposal'):
                raise ConsoleError('此候选已变化，请刷新历史修订',409)
            candidate=active.get_proposal(request.proposal_id)
            if candidate.get('history_id')!=id:
                raise ConsoleError('候选不属于此历史修订',409)
            result=corrected_proposal(ws,records[pos]['chapter'],active.w,candidate,request,baseline=baseline)
            work['pending_proposal']=result['proposal_id']
            work['review_failed']=False
            work['findings']=[]
            self.persist(active,work)
            return result

    def after_validate(self, active, work, records, pos, baseline, proposal_id):
        w = active.w
        proposal = active.get_proposal(proposal_id)
        updated, receipt = active.validated(proposal, baseline)
        recorded_at = now()
        w.record_commit(updated, proposal, recorded_at)
        work['steps'].append({'chapter': pos + 1, 'mode': 'REVIEWED', 'proposal_id': proposal_id,
                              'recorded_at': recorded_at, 'base_sha256': w.digest(baseline),
                              'result_sha256': w.digest(updated), 'receipt_sha256': w.digest(receipt)})
        work['chapters'][pos].update(action='REVIEWED', proposal_id=proposal_id)
        work.pop('pending_proposal', None)
        work['stage'] = 'final'
        pos += 1
        forecast(w, updated, records, work['chapters'], pos)
        while pos < len(records) and self.can_reuse(active, work, records[pos], updated, pos):
            record = records[pos]
            replayed = self.reuse(active, updated, record, pos)
            work['steps'].append({'chapter': pos + 1, 'mode': 'REPLAYED',
                                  'proposal_id': record['proposal']['proposal_id'],
                                  'base_sha256': w.digest(updated), 'result_sha256': w.digest(replayed),
                                  'receipt_sha256': record['receipt_sha256']})
            work['chapters'][pos].update(action='REPLAYED', impact='UNRELATED',
                                         proposal_id=record['proposal']['proposal_id'])
            updated = replayed
            pos += 1
        # Only compare states at the same chapter boundary, including intermediate progress.
        original = active.state if pos == len(records) else records[pos - 1]['result']
        work['changes'] = {'through_chapter': pos, **state_changes(narrative(original), narrative(updated))}
        if pos == len(records):
            work['approval_sha256'] = approval_hash(w, work, updated)

    def activate(self, p, id, request):
        if not request.confirm:
            raise ConsoleError('生效前必须独立确认整次修订', 409)
        ws = self.s.tools.writable(p)
        with self.s.tools.lock, self.s.lock, ws._save_lock:
            active = self.active(p, ws)
            work = self.saved(ws, p, id)
            mark = self.mark(active, work)
            if mark:
                archive = opened(ws.root, p, id, mark['sha256'])
                if mark['action'] == 'ACTIVATED' and request.approval_sha256 == archive['approval_sha256']:
                    return switched(work, 'ALREADY_ACTIVATED')
                raise ConsoleError('该历史修订已撤回或确认摘要不一致', 409)
            records = active.chain(p)
            try:
                self.assert_scope(active, work, records)
                rebuilt, pos = self.replay(active, work, records)
                approval = approval_hash(active.w, work, rebuilt)
                if pos != len(records) or request.approval_sha256 != work.get('approval_sha256') or approval != request.approval_sha256:
                    raise ConsoleError('整次重放尚未验证或审批所指的修订已经变化', 409)
                at = now()
                rebuilt[CURRENT]['revision'] = max(rebuilt[CURRENT]['revision'], active.state[CURRENT]['revision']) + 1
                rebuilt[LEDGER]['last_commit'] = at
                archive = {'id': id, 'project_id': p, 'activated_at': at, 'approval_sha256': approval,
                           'author_files_sha256': active.author_files(records),
                           'prior_state': active.state, 'rebuilt_state': rebuilt, 'steps': work['steps'],
                           'before': active.book(p, active.state, records), 'after': active.book(p, rebuilt, records)}
                config = writing(self.s.registry.get(p))
                for key in ('before', 'after'):
                    archive[key]['writing'] = config
                checksum = seal(ws.root, id, archive)
                state = add_mark(rebuilt, id, checksum, 'ACTIVATED')
                self.assert_scope(self.active(p, ws), work, records)
                active.w.replace_state(ws.root, state, active.sha)
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error
            return switched(work, 'ACTIVATED')

    def revert(self, p, id, request):
        if not request.confirm:
            raise ConsoleError('撤回前必须独立确认要恢复的正式版本', 409)
        ws = self.s.tools.writable(p)
        with self.s.tools.lock, self.s.lock, ws._save_lock:
            active = self.active(p, ws)
            work = self.saved(ws, p, id)
            mark = self.mark(active, work)
            if not mark or mark['sha256'] != request.approval_sha256:
                raise ConsoleError('撤回所指的正式版本未生效或已变化', 409)
            archive = opened(ws.root, p, id, mark['sha256'])
            if mark['action'] == 'REVERTED':
                return switched(work, 'ALREADY_REVERTED')
            expected = add_mark(archive['rebuilt_state'], id, mark['sha256'], 'ACTIVATED')
            if active.w.digest(expected) != active.sha:
                raise ConsoleError('该修订生效后已提交新章节或变更 State，无法直接撤回', 409, code='HISTORY_DIVERGED')
            try:
                records = active.chain(p)
                if active.author_files(records) != archive['author_files_sha256']:
                    raise ConsoleError('该修订生效后作者已编辑正文或设定，需先核对改动', 409, code='HISTORY_DIVERGED')
                restored = deepcopy(archive['prior_state'])
                Active(ws, active.w, active.index, restored).chain(p)
                restored[CURRENT]['revision'] = active.state[CURRENT]['revision'] + 1
                restored[LEDGER]['editions'] = active.state[LEDGER]['editions']
                state = add_mark(restored, id, mark['sha256'], 'REVERTED')
                active.w.replace_state(ws.root, state, active.sha)
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error
            return switched(work, 'REVERTED')

    def evidence(self, p, id, chapter_id, era):
        ws = self.s.tools.writable(p)
        with ws._save_lock:
            active = self.active(p, ws)
            work = self.saved(ws, p, id)
            mark = self.mark(active, work)
            if not mark:
                raise ConsoleError('历史修订尚未生效', 409)
            archive = opened(ws.root, p, id, mark['sha256'])
            rows = archive[era]['chapters']
            index = next((i for i, row in enumerate(rows) if row['id'] == chapter_id), None)
            if index is None:
                raise ConsoleError('该章不属于所选正式版本', 404)
            state = archive['prior_state' if era == 'before' else 'rebuilt_state']
            entry = state[LEDGER]['entries'][index]
            try:
                proposal = committed_proposal(ws, entry)
                if not proposal:
                    raise ValueError('对应的旧 Proposed Diff 缺失')
                final = proposal['final']
                readback = active.w.verify_final(ws.root, final, historical=True)
                _, receipt = active.validated(proposal, readback['checker_input']['checker_view']['state'],
                                             historical=True)
                diff = active.w.y.read(active.w.safe_path(ws.root, receipt['diff_review']['path']))
                return {'edition_id': f'{id}-{era}', 'formal_version': rows[index]['formal_version'],
                        'proposal_id': proposal['proposal_id'], 'base_sha256': proposal['base_sha256'],
                        'diff_review': {key: diff.get(key) for key in ('reviewer', 'result', 'ai_metadata')},
                        'reports': {key: {k: row.get(k) for k in ('reviewer', 'result', 'ai_metadata')}
                                    for key, row in readback['reports'].items()}}
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error

    def recovery(self, p, request=None):
        ws = self.s.tools.writable(p)
        w = core_workflow(self.s.registry.engine)
        if request and not request.confirm:
            raise ConsoleError('请确认恢复所示事务', 409)
        with self.s.tools.lock, self.s.lock, ws._save_lock:
            try:
                if request:
                    return {'action': w.recover_pending(ws.root, request.approval_sha256)}
                return {'pending': w.recovery_plan(ws.root)}
            except BAD_EVIDENCE as error:
                raise workflow_error(error) from error


def archive_args(source):
    return {'source_path': source['path'], 'version_id': source['version_id'], 'body_hash': source['revision']}


def approval_hash(w, work, state):
    return w.digest([work['id'], work['base_sha256'], work['scope_sha256'], work['choices'], work['steps'], state])


def add_mark(state, id, sha256, action):
    ledger = state[LEDGER]
    return {**state, LEDGER: {**ledger, 'editions': [*ledger.get('editions', []),
                                                    {'id': id, 'sha256': sha256, 'action': action}]}}


def switched(work, action):
    return {'action': action, 'id': work['id'], 'previous_edition_id': work['id'] + '-before',
            'new_edition_id': work['id'] + '-after'}


def workflow_error(error):
    if isinstance(error, ConsoleError):
        # Create a fresh HTTP error for the same author-facing condition.
        return ConsoleError(str(error), error.status, code=error.code, params=error.params)
    return ConsoleError('历史重放未生效。' + str(error)[:260] + '。' + RECOVERY, 409, code='HISTORY_REPLAY_FAILED')


def install_history_routes(router, service):
    history = HistoricalRevision(service)

    @router.post('/state-workflow/history/preview')
    def preview(p: str, b: Preview):
        return history.preview(p, b)

    @router.get('/state-workflow/history/{id}')
    def progress(p: str, id: str):
        return history.progress(p, id)

    @router.get('/state-workflow/history/{id}/evidence/{chapter_id}')
    def evidence(p: str, id: str, chapter_id: str, era: Literal['before', 'after'] = 'before'):
        return history.evidence(p, id, chapter_id, era)

    @router.post('/state-workflow/history/{id}/stage')
    async def stage(p: str, id: str, b: Stage):
        return history.stage(p, id, b)

    @router.post('/state-workflow/history/{id}/correction')
    def revision_correction(p: str, id: str, b: Correction):
        return history.correct(p, id, b)

    @router.post('/state-workflow/history/{id}/activate')
    def activate(p: str, id: str, b: Approval):
        return history.activate(p, id, b)

    @router.post('/state-workflow/history/{id}/revert')
    def revert(p: str, id: str, b: Approval):
        return history.revert(p, id, b)

    @router.get('/state-workflow/recovery')
    def read_recovery(p: str):
        return history.recovery(p)

    @router.post('/state-workflow/recovery')
    def recover(p: str, b: Approval):
        return history.recovery(p, b)
