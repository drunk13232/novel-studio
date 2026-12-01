"""Serve WorkBuddy from the running editor and the existing Novel Studio services."""
import asyncio
import hashlib
import json
import secrets
import sys
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

import yaml
from fastapi import APIRouter, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import ValidationError

from app.errors import ConsoleError
from app.library.storage import now, read, write, write_guard
from app.studio_tools import lf_text, normalized, utf16_index, utf16_slice
from .protocol import (
    CALL_PATH, EDITOR_PATH, MAX_CALL_BYTES, TARGET_TTL, TOOLS, Call, Connect,
    EditorReply, ListDrafts, Project, ProjectDecision, Token,
)
from .workflow import linked_commits, outline, report_summary, state_receipt, work_status


def conflict(message='正文版本已变化。请重新读取后再提交候选。'):
    return ConsoleError(message, 409, code='WORKBUDDY_SOURCE_CHANGED')


@dataclass
class Editor:
    project: str
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    events: asyncio.Queue | None = None
    pending: dict = field(default_factory=dict)

    def send(self, event, value):
        if self.events is not None and not self.events.full():
            self.events.put_nowait((event, value))

    def close(self):
        for future in self.pending.values():
            if not future.done():
                future.set_result(None)
        self.send('closed', {})


@dataclass(frozen=True)
class Target:
    path: str
    revision: str
    selection: tuple[int, int] | None = None


class WorkBuddy:
    def __init__(self, app, directory):
        self.app = app
        self.tools = app.state.studio_tools
        self.actions = app.state.assistant.actions
        self.writing = app.state.writing_assist
        self.grant_path = directory / 'workbuddy-access.json'
        self.connection_directory: Path | None = None
        try:
            grant = read(self.grant_path, {})
            self.project = grant.get('project') if isinstance(grant, dict) else None
            self.author_outline = bool(self.project and grant.get('author_outline') is True)
        except (ConsoleError, OSError):
            # An unreadable optional connector preference must not block writing.
            self.project = None
            self.author_outline = False
        self.capability = secrets.token_urlsafe(32)
        self.editor: Editor | None = None
        self.targets = OrderedDict()
        self.last_call = None
        self.selection = None
        self.selection_results = OrderedDict()

    def authorized(self, request):
        capability = request.headers.get('x-novel-workbuddy', '')
        return (request.headers.get('host', '').split(':', 1)[0] == '127.0.0.1'
                and not request.headers.get('origin')
                and secrets.compare_digest(capability.encode(), self.capability.encode()))

    def status(self):
        return {
            'connected': True,
            'authorized': self.project is not None,
            'editor_connected': bool(self.editor and self.editor.events is not None),
            'project_id': self.project,
            'author_outline': self.author_outline,
            'source': 'saved_manuscript',
            'writes': 'author_review_candidates_only',
        }

    def catalog(self, args):
        registry = self.tools.registry
        with registry.lock:
            registry.scan()
            rows = [
                {'id': id, 'title': manifest['title'], 'authorized': id == self.project}
                for id, manifest in registry.rows.items() if manifest['status']['phase'] != 'ARCHIVED'
            ]
        rows.sort(key=lambda row: (row['title'].casefold(), row['id']))
        end = args.offset + args.limit
        return {
            'projects': rows[args.offset:end], 'total': len(rows),
            'next_offset': end if end < len(rows) else None,
            'authorized_project_id': self.project,
        }

    def pending_selection(self):
        if self.selection and time.monotonic() >= self.selection['deadline']:
            self.finish_selection('EXPIRED')
        if self.selection is None:
            return None
        return {k: v for k, v in self.selection.items() if k != 'deadline'}

    def finish_selection(self, status):
        row, self.selection = self.selection, None
        result = {k: v for k, v in row.items() if k != 'deadline'} | {'status': status}
        self.selection_results[result['request_id']] = result
        if len(self.selection_results) > 32:
            self.selection_results.popitem(last=False)
        return result

    def select_project(self, args):
        pending = self.pending_selection()
        if args.request_id:
            if pending and pending['request_id'] == args.request_id:
                return pending
            result = self.selection_results.get(args.request_id)
            if result is None:
                raise ConsoleError('作品请求已失效，请重新列出书架。', 404)
            return {**result, 'editor_connected': self.project == result['project_id']
                    and bool(self.editor and self.editor.events is not None)}
        project = args.project_id
        manifest = self.selectable(project)
        if self.project == project and self.author_outline and self.editor and self.editor.events is not None:
            return {'status': 'ACTIVE', 'project_id': project, 'title': manifest['title'], 'editor_connected': True}
        if pending:
            if pending['project_id'] == project:
                return pending
            raise ConsoleError('书架已有一个待确认的作品请求，请先处理。', 409, code='WORKBUDDY_SELECTION_PENDING')
        self.selection = {
            'request_id': uuid.uuid4().hex, 'project_id': project, 'title': manifest['title'],
            'status': 'PENDING_AUTHOR', 'requested_at': now(), 'deadline': time.monotonic() + 300,
        }
        return self.pending_selection()

    def selectable(self, project):
        manifest = self.tools.registry.get(project)
        if manifest['status']['phase'] == 'ARCHIVED':
            raise ConsoleError('已归档作品不能授权给 WorkBuddy。', 409)
        return manifest

    def grant(self, project):
        write(self.grant_path, {'project': project, 'author_outline': True})
        self.project = project
        self.author_outline = True
        self.last_call = None

    def decide_project(self, body):
        pending = self.pending_selection()
        if not pending or pending['request_id'] != body.request_id:
            raise ConsoleError('此作品请求已处理或过期。', 409, code='WORKBUDDY_SELECTION_EXPIRED')
        if body.decision == 'reject':
            return self.finish_selection('REJECTED')
        self.selectable(pending['project_id'])
        self.grant(pending['project_id'])
        self.release_editor()
        return self.finish_selection('APPROVED')

    def attach(self, body):
        self.selectable(body.project)
        if body.authorize:
            self.grant(body.project)
        elif self.project != body.project:
            raise ConsoleError('请在 Novel Studio 授权当前作品。', 403, code='WORKBUDDY_NOT_AUTHORIZED')
        elif self.editor and self.editor.events is not None:
            raise ConsoleError('此作品已关联一个编辑窗口。', 409, code='WORKBUDDY_EDITOR_BUSY')
        self.release_editor()
        self.editor = Editor(body.project)
        return {'editor': self.editor.id}

    def release_editor(self):
        previous, self.editor = self.editor, None
        self.targets.clear()
        if previous:
            previous.close()

    def revoke(self, project):
        if project == self.project:
            write(self.grant_path, {})
            self.project = None
            self.author_outline = False
            self.last_call = None
            self.release_editor()
        return {'authorized': False}

    def stream(self, editor_id):
        editor = self.editor
        if editor is None or editor.id != editor_id or editor.events is not None:
            raise ConsoleError('连接的编辑窗口已经变化。', 409)
        events = asyncio.Queue(maxsize=32)
        editor.events = events

        async def generate():
            try:
                yield 'event: ready\ndata: {}\n\n'
                while self.editor is editor:
                    try:
                        event, value = await asyncio.wait_for(events.get(), timeout=10)
                    except TimeoutError:
                        yield ': keepalive\n\n'
                        continue
                    yield f'event: {event}\ndata: {json.dumps(value, ensure_ascii=False)}\n\n'
            finally:
                editor.events = None
                editor.close()

        return StreamingResponse(
            generate(), media_type='text/event-stream', headers={'Cache-Control': 'no-store'},
        )

    def reply(self, body):
        editor = self.editor
        if editor and editor.id == body.editor:
            future = editor.pending.get(body.request)
            if future and not future.done():
                future.set_result(body.context)
        # Late responses can arrive after the caller timed out or the window switched.
        return {'received': True}

    async def snapshot(self, *, allow_empty=False):
        if self.project is None:
            raise ConsoleError('请先选择作品并在 Novel Studio 授权。', 403,
                               code='WORKBUDDY_NOT_AUTHORIZED')
        editor = self.editor
        if editor is None or editor.events is None:
            raise ConsoleError('请打开 Novel Studio 的目标作品，并在 WorkBuddy 面板连接编辑窗口。', 409,
                               code='WORKBUDDY_NO_EDITOR')
        if len(editor.pending) >= 8:
            raise ConsoleError('编辑窗口正在响应其他请求，请稍候。', 429)
        request_id = uuid.uuid4().hex
        future = asyncio.get_running_loop().create_future()
        editor.pending[request_id] = future
        editor.send('snapshot', {'request': request_id})
        try:
            context = await asyncio.wait_for(future, timeout=5)
        except TimeoutError as error:
            raise ConsoleError('编辑窗口暂未响应，请回到 Novel Studio 后重试。', 503,
                               code='WORKBUDDY_EDITOR_TIMEOUT') from error
        finally:
            editor.pending.pop(request_id, None)
        if self.editor is not editor or (context is None and not allow_empty):
            raise ConsoleError('请打开目标作品的正文，等待章节加载完成后重试。', 409,
                               code='WORKBUDDY_NO_DOCUMENT')
        return editor, context

    def check_scope(self, editor):
        if self.editor is not editor or self.project != editor.project:
            raise ConsoleError('作品授权已变化，请重新读取。', 409, code='WORKBUDDY_SCOPE_CHANGED')

    def capture(self, editor, target):
        handle = uuid.uuid4().hex
        self.targets[handle] = (editor.id, target, time.monotonic() + TARGET_TTL)
        if len(self.targets) > 128:
            self.targets.popitem(last=False)
        return handle

    def resolve(self, editor, handle):
        row = self.targets.get(handle)
        if row is None or row[0] != editor.id or time.monotonic() > row[2]:
            raise ConsoleError('原文定位已失效，请在当前作品重新读取原文。', 409, code='WORKBUDDY_TARGET_EXPIRED')
        return row[1]

    @staticmethod
    def page(text, offset, limit):
        if offset > len(text):
            raise ConsoleError('读取位置超过正文长度。', 422)
        end = min(offset + limit, len(text))
        return {'text': text[offset:end], 'offset': offset, 'total': len(text),
                'next_offset': end if end < len(text) else None}

    @staticmethod
    def source_kind(path):
        name = PurePosixPath(path).stem
        return 'final' if name == 'final' else 'draft' if name == 'draft' else 'revision_copy'

    def source(self, project, path, doc):
        chapter_id, number, card = self.tools.chapter(project, path)
        title = (card or {}).get('title') or ('单篇正文' if number == 0 else f'第 {number} 章')
        return {
            'project': project, 'project_title': self.tools.registry.get(project).get('title'),
            'chapter_id': chapter_id, 'chapter': number, 'title': title,
            'path': path, 'revision': doc['etag'], 'source_kind': self.source_kind(path),
            'source': 'saved_manuscript', 'editable': doc['editable'],
        }

    def read_chapter(self, project, context, args, target):
        if target:
            if target.selection is not None or args.chapter is not None or args.chapter_id:
                raise ConsoleError('续读请只用 read_chapter 返回的 target 和 next_offset。', 422)
            path = target.path
        else:
            if args.offset:
                raise ConsoleError('请先读取首页，然后用同一 target 续读。', 422)
            if args.chapter is None and not args.chapter_id:
                path = context.path
            else:
                from app.automation.actions import chapter
                index=self.tools.identity_index(project)
                ref=index.resolve(chapter_id=args.chapter_id,storage_number=args.chapter)
                path = chapter(self.actions, project, ref.storage_number)['path']
        doc = self.tools.doc(project, path)
        if target and target.revision != doc['etag']:
            raise conflict()
        return {
            **self.source(project, path, doc), **self.page(normalized(doc), args.offset, args.limit),
            'editor_has_unsaved_changes': path == context.path and (context.dirty or context.saving),
            'editor_version_matches': doc['etag'] == context.revision if path == context.path else None,
        }, Target(path, doc['etag'])

    def read_selection(self, project, context):
        if context.dirty or context.saving:
            raise conflict('选段来自未保存或正在保存的编辑稿。请先保存正文，再读取选段。')
        doc = self.tools.doc(project, context.path)
        if doc['etag'] != context.revision:
            raise conflict()
        body = normalized(doc)
        if not context.start < context.end <= utf16_index(body, len(body)):
            raise ConsoleError('请在 Novel Studio 正文里选中一段文字。', 422, code='WORKBUDDY_NO_SELECTION')
        quote = utf16_slice(body, context.start, context.end)
        if len(quote) > 16000:
            raise ConsoleError('选段太长，请选择 16,000 字符以内的范围。', 422)
        return {**self.source(project, context.path, doc), 'text': quote,
                'start_utf16': context.start, 'end_utf16': context.end}, Target(
                    context.path, doc['etag'], (context.start, context.end),
                )

    def evidence(self, project, context, args, target):
        query = args.query.strip()
        if not query:
            raise ConsoleError('请输入用于找原文的词语。', 422)
        path = target.path if target else context.path
        if target and self.tools.doc(project, path)['etag'] != target.revision:
            raise conflict()
        identities=None if path.startswith('chapters/story/') else self.tools.identity_index(project)
        chapter=identities.resolve(path=path) if identities else None
        position=chapter.reading_order if chapter else 0
        hits=self.tools.search(project,query,before_reading_order=position+1,literal=True,identities=identities)
        passages = [{**hit, 'source_kind': self.source_kind(hit['path'])} for hit in hits[:12]]
        settings = []
        for row in self.tools.bible.list(project):
            if row['status'] not in {'FORMAL', 'LOCKED'} or row['category'] in {'secret', '秘密'}:
                continue
            if query.casefold() not in (row['name']+' '+row['summary']+' '+' '.join(row['aliases'])).casefold():
                continue
            settings.append({
                'name': row['name'], 'quote': row['summary'][:800], 'field': 'summary',
                'path': f"bible/entities/{row['id']}.json", 'revision': row['etag'],
                'source_kind': 'confirmed_setting', 'status': row['status'], 'canon_level': row['canon_level'],
            })
            if len(settings) == 8:
                break
        from app.chapter_identity import committed_addresses
        cutoff=0
        if chapter:
            ledger=identities.workspace.yaml_file('state/chapter-ledger.yaml').get('entries',[])
            cutoff=max(identities.before(chapter,committed_addresses(identities.workspace,ledger)),default=0)
        characters = self.character_evidence(project, args.character.strip() or query, query,cutoff+1)
        return {'passages': passages, 'confirmed_settings': settings, 'characters': characters,
                'through_chapter': chapter.storage_number if chapter else 0,
                'through_reading_order':position,'through_chapter_id':chapter.chapter_id if chapter else None,
                'draft_mentions_do_not_establish_canon': True,
                'missing_evidence_means_unknown': True}

    def character_evidence(self, project, name, query, chapter):
        from app.roleplay.context import character_snapshot

        service = self.actions.characters
        registry = self.tools.registry
        result = []
        for row in service.list(project):
            card = row['canonical']
            names = {str(n).casefold() for n in [card.get('name'), *card['aliases']]}
            if name.casefold() not in names:
                continue
            # For continuity inside a chapter, only commitments before the chapter
            # establish starting knowledge. The saved passages supply intra-chapter facts.
            snapshot = character_snapshot(registry, service, project, card['id'], max(0, chapter-1))
            profile = snapshot['profile']
            item = {
                'name': snapshot['name'], 'source_kind': 'confirmed_character_card',
                'path': service.path(card['id']), 'revision': snapshot['source_revision'],
                'identity_summary': (profile.get('identity', {}).get('summary') or '')[:800],
                'initial_goals': {key: [x[:200] for x in values[:5]]
                                  for key, values in profile.get('goals', {}).items()},
                'as_of_committed_chapter': snapshot['as_of_chapter'],
            }
            if snapshot['relationships']:
                state = registry.workspace(project).content('state/relationships.yaml')
                item['committed_relationships'] = {
                    'path': state['path'], 'revision': state['etag'],
                    'records': [{**value, 'text': value['text'][:500]}
                                for value in snapshot['relationships'][:8]],
                }
            matching = []
            for kind in ('known', 'suspected', 'false_beliefs'):
                for fact in snapshot['knowledge'][kind]:
                    text = fact['text']
                    if query.casefold() in text.casefold() or query == fact['fact_id']:
                        matching.append({
                            'fact_id': fact['fact_id'], 'knowledge_kind': kind, 'quote': text[:500],
                            'acquired_chapter': fact['acquired_chapter'], 'source_event': fact['source_event'],
                        })
            if matching:
                state = registry.workspace(project).content('state/knowledge-state.yaml')
                item['committed_knowledge'] = {'path': state['path'], 'revision': state['etag'], 'records': matching[:8]}
            result.append(item)
            if len(result) == 4:
                break
        return result

    @staticmethod
    def is_workbuddy(row, project):
        return row.get('project_id') == project and (row.get('review_origin') or {}).get('source') == 'WORKBUDDY'

    @staticmethod
    def draft_summary(row):
        return {key: row.get(key) for key in ('id', 'path', 'status', 'created_at', 'saved_path', 'pre_revision')} | {
            'chapter_title': row['review_origin'].get('title', ''),
            'note': row['review_origin'].get('note', ''),
            'mode': row['review_origin']['mode'],
        }

    def list_drafts(self, project, args):
        rows = self.app.state.workbench.revision_list(project)['candidates']
        rows = sorted((row for row in rows if self.is_workbuddy(row, project)),
                      key=lambda row: row['created_at'], reverse=True)
        end = args.offset + args.limit
        return {'drafts': [self.draft_summary(row) for row in rows[args.offset:end]],
                'total': len(rows), 'next_offset': end if end < len(rows) else None}

    def read_draft(self, project, args):
        row = self.tools.candidate(project, args.id)
        if not self.is_workbuddy(row, project):
            raise ConsoleError('当前作品没有这个 WorkBuddy 候选。', 404)
        draft = (row.get('author_draft') or {}).get('variants', {}).get('0', {})
        text = row.get('accepted_text', draft.get('text', row['candidate']))
        return {**self.draft_summary(row), **self.page(text, args.offset, args.limit),
                'original_selection': row['selected_text'] if args.offset == 0 else None,
                'source_revision': row['document_revision'], 'author_edited': bool(draft),
                'source_kind': 'review_candidate'}

    def state_candidates(self, project, args):
        ws = self.tools.registry.workspace(project)
        with self.tools.lock, self.writing.lock, ws._save_lock:
            ledger = ws.yaml_file('state/chapter-ledger.yaml')
            committed = linked_commits(self.writing, project, ws, ledger)
            rows = [report_summary(row) for row in self.writing.fact_reports(project)
                    if (row.get('origin') or {}).get('source') == 'WORKBUDDY']
            for row in rows:
                if row['id'] in committed:
                    row['status'] = 'STATE_COMMITTED'
        end = args.offset + args.limit
        return {'items': rows[args.offset:end], 'total': len(rows),
                'next_offset': end if end < len(rows) else None}

    def propose_state(self, editor, context, args, target):
        if target.selection is not None:
            raise ConsoleError('请使用 read_chapter 返回的整章定位。', 422)
        if context and context.path == target.path and (
            context.dirty or context.saving or context.revision != target.revision
        ):
            raise conflict('请保存编辑中的正文并重新读取，再提交状态候选。')
        observations = [item.model_dump(exclude_none=True) for item in args.observations]
        fingerprint = hashlib.sha256(json.dumps(
            [editor.project, target.path, target.revision, observations, args.unknowns],
            ensure_ascii=False, sort_keys=True, separators=(',', ':'),
        ).encode()).hexdigest()
        with write_guard(self.tools.registry.engine):
            self.check_scope(editor)
            row, replayed = self.writing.stage_workbuddy_facts(
                editor.project, target.path, target.revision, observations, args.unknowns, fingerprint,
                lambda: self.check_scope(editor),
            )
        result = state_receipt(self.writing, editor.project, row['id']) if replayed else {
            **report_summary(row), 'stage': 'WAITING_AUTHOR_REVIEW',
            'next_action': 'REVIEW_EVIDENCE', 'state_changed': False, 'source_current': True,
        }
        return {**result, 'replayed': replayed}

    def propose(self, editor, context, args, target):
        if (target.selection is not None) != (args.mode == 'replace'):
            raise ConsoleError('改选段使用选段定位，续写使用整章定位。', 422)
        replacement = lf_text(args.replacement)
        if args.mode == 'append' and not replacement.strip():
            raise ConsoleError('续写候选不能为空。', 422)
        project = editor.project
        fingerprint = hashlib.sha256(json.dumps(
            ['workbuddy', project, target.path, target.revision, target.selection, args.mode, replacement],
            ensure_ascii=False, separators=(',', ':'),
        ).encode()).hexdigest()
        candidate_id = fingerprint[:32]
        with write_guard(self.tools.registry.engine), self.tools.lock:
            if self.editor is not editor:
                raise ConsoleError('作者已结束或切换授权，请在目标作品重新读取。', 409)
            candidate_path = self.tools.candidate_path(project, candidate_id)
            if candidate_path.is_file():
                row = self.tools.candidate(project, candidate_id)
                if not self.is_workbuddy(row, project) or row['review_origin'].get('fingerprint') != fingerprint:
                    raise ConsoleError('候选标识冲突，未写入。', 409)
                return {**self.draft_summary(row), 'replayed': True, 'manuscript_changed': False}
            if context.path == target.path and (context.dirty or context.saving or context.revision != target.revision):
                raise conflict('编辑中的原文有未保存修改或版本变化。请保存后重新读取原文。')
            doc = self.tools.doc(project, target.path)
            if doc['etag'] != target.revision:
                raise conflict()
            if doc['line_ending'] == 'MIXED':
                raise ConsoleError('原文使用混合换行，请先在 Novel Studio 整理换行。', 409)
            text = normalized(doc)
            if target.selection:
                start, end = target.selection
            else:
                start = end = utf16_index(text, len(text))
                if text and not text.endswith('\n\n'):
                    replacement = ('\n' if text.endswith('\n') else '\n\n') + replacement
            quote = utf16_slice(text, start, end)
            if quote == replacement:
                raise ConsoleError('候选与原文相同。', 422)
            source = self.source(project, target.path, doc)
            row = self.tools.stage_replacement(
                project, target.path, target.revision, start, end, quote, replacement,
                {'source': 'WORKBUDDY', 'fingerprint': fingerprint, 'title': source['title'],
                 'mode': args.mode, 'note': args.note},
                allow_insert=args.mode == 'append', limit=32000, candidate_id=candidate_id,
            )
            return {**self.draft_summary(row), 'replayed': False, 'manuscript_changed': False,
                    'requires_author_review': True, 'final_accept_creates_revision_copy': not doc['editable']}

    async def call(self, body):
        if body.tool not in TOOLS:
            raise ConsoleError('此操作未向 WorkBuddy 开放。', 403)
        schema, _ = TOOLS[body.tool]
        try:
            args = schema.model_validate(body.arguments)
        except ValidationError as error:
            raise ConsoleError('工具参数不符合格式。', 422, code='WORKBUDDY_INVALID_ARGUMENTS') from error
        if body.tool == 'connection_status':
            result = self.status()
        elif body.tool == 'list_projects':
            result = await asyncio.to_thread(self.catalog, args)
        elif body.tool == 'select_project':
            result = self.select_project(args)
        else:
            editor, context = await self.snapshot(allow_empty=body.tool in {
                'get_work_status', 'read_outline', 'get_state_proposal_status', 'propose_state_update',
            })
            project = editor.project
            target = self.resolve(editor, args.target) if getattr(args, 'target', None) else None
            if body.tool == 'read_chapter':
                result, capture = await asyncio.to_thread(self.read_chapter, project, context, args, target)
                result['target'] = args.target or self.capture(editor, capture)
            elif body.tool == 'read_selection':
                result, capture = await asyncio.to_thread(self.read_selection, project, context)
                result['target'] = self.capture(editor, capture)
            elif body.tool == 'find_story_evidence':
                result = await asyncio.to_thread(self.evidence, project, context, args, target)
            elif body.tool == 'propose_change':
                result = await asyncio.to_thread(self.propose, editor, context, args, target)
                if not result['replayed']:
                    editor.send('drafts', {'id': result['id']})
            elif body.tool == 'list_drafts':
                result = await asyncio.to_thread(self.list_drafts, project, args)
            elif body.tool == 'read_draft':
                result = await asyncio.to_thread(self.read_draft, project, args)
            elif body.tool == 'get_work_status':
                result = await asyncio.to_thread(work_status, self.app, project, context)
            elif body.tool == 'read_outline':
                result = await asyncio.to_thread(outline, self.app, project, context, args, self.author_outline)
            elif body.tool == 'propose_state_update':
                result = await asyncio.to_thread(self.propose_state, editor, context, args, target)
                if not result['replayed']:
                    editor.send('state-candidate', {'id': result['id']})
            else:
                result = await asyncio.to_thread(state_receipt, self.writing, project, args.id)
            self.check_scope(editor)
        self.last_call = {'client': body.client, 'tool': body.tool, 'at': now()}
        return result


def routes(bridge):
    router = APIRouter()

    def worker_command():
        if bridge.connection_directory is None:
            raise ConsoleError('请从 Novel Studio 桌面版的连接面板下载配置。', 409)
        profile = str(bridge.connection_directory)
        if getattr(sys, 'frozen', False):
            return {'command': sys.executable, 'args': ['--workbuddy-mcp', '--studio-data', profile]}
        return {'command': sys.executable,
                'args': ['-m', 'app.workbuddy.mcp_server', '--studio-data', profile]}

    @router.get('/api/studio/workbuddy')
    async def status(project: Project | None = None):
        authorized = bool(project and bridge.project == project)
        return {'authorized': authorized, 'last_call': bridge.last_call if authorized else None,
                'editor_connected': authorized and bridge.status()['editor_connected'],
                'author_outline': authorized and bridge.author_outline,
                'dsh_available': bridge.connection_directory is not None,
                'selection': bridge.pending_selection()}

    @router.get('/api/studio/workbuddy/dsh.patch.yml')
    def dsh_connection():
        worker = worker_command()
        if not getattr(sys, 'frozen', False):
            worker['cwd'] = str(Path(__file__).resolve().parents[2])
        patch = [{'insert': [{
            'id': 'mcp-novel-studio',
            'name': '@deepseek-ai/dsh-mcp-client',
            'config': {'serverName': 'novel_studio', 'transport': 'stdio', **worker},
        }]}]
        return Response(
            yaml.safe_dump(patch, allow_unicode=True, sort_keys=False),
            media_type='application/yaml',
            headers={
                'Content-Disposition': 'attachment; filename="novel-studio-dsh.patch.yml"',
                'Cache-Control': 'no-store',
            },
        )

    @router.get('/api/studio/workbuddy/mcp.json')
    def mcp_connection():
        worker = worker_command()
        if not getattr(sys, 'frozen', False):
            worker['env'] = {'PYTHONPATH': str(Path(__file__).resolve().parents[2])}
        config = {'mcpServers': {'novel_studio': {'type': 'stdio', **worker}}}
        return Response(
            json.dumps(config, ensure_ascii=False, indent=2) + '\n',
            media_type='application/json',
            headers={
                'Content-Disposition': 'attachment; filename="novel-studio-mcp.json"',
                'Cache-Control': 'no-store',
            },
        )

    @router.post('/api/studio/workbuddy/selection')
    async def decision(body: ProjectDecision):
        return bridge.decide_project(body)

    @router.post('/api/studio/workbuddy/connect')
    async def connect(body: Connect):
        return bridge.attach(body)

    @router.post('/api/studio/workbuddy/revoke')
    async def revoke(body: Connect):
        return bridge.revoke(body.project)

    @router.get('/api/studio/workbuddy/events/{editor}')
    async def events(editor: Token):
        return bridge.stream(editor)

    @router.post(EDITOR_PATH)
    async def reply(body: EditorReply):
        return bridge.reply(body)

    @router.get('/api/studio/workbuddy/drafts')
    def drafts(project: Project, offset: int = 0):
        return bridge.list_drafts(project, ListDrafts(offset=max(0, min(offset, 5_000_000))))

    @router.get('/api/studio/workbuddy/state-candidates')
    def state_candidates(project: Project, offset: int = 0):
        return bridge.state_candidates(project, ListDrafts(offset=max(0, min(offset, 5_000_000))))

    @router.get('/api/studio/workbuddy/work-status')
    def chapter_status(project: Project):
        return work_status(bridge.app, project, None)

    @router.get(CALL_PATH)
    async def handshake():
        return {'service': 'NovelStudioWorkBuddy', 'protocol': 1}

    @router.post(CALL_PATH)
    async def call(request: Request):
        raw = bytearray()
        async for chunk in request.stream():
            if len(raw) + len(chunk) > MAX_CALL_BYTES:
                raise ConsoleError('WorkBuddy 请求过长。', 413)
            raw.extend(chunk)
        try:
            body = Call.model_validate_json(raw)
        except ValidationError as error:
            raise ConsoleError('WorkBuddy 请求格式无效。', 422) from error
        return await bridge.call(body)

    return router
