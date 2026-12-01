"""Author-scoped reads and receipts for the WorkBuddy writing workflow."""
import re

from app.creative import state_bridge
from app.creative.narrative_memory import moment, temporal_state
from app.creative.state_view import read_state, writing_scope
from app.errors import ConsoleError
from app.tasks.router import core_workflow


def saved_chapter(tools, project, context):
    if context is None:
        return None
    chapter_id, number, card = tools.chapter(project, context.path)
    return {
        'number': number, 'id': chapter_id, 'path': context.path,
        'title': (card or {}).get('title'),
        'revision': context.revision, 'unsaved': context.dirty or context.saving,
    }


def work_status(app, project, context):
    tools = app.state.studio_tools
    writing = app.state.writing_assist
    ws = tools.registry.workspace(project)
    state = read_state(ws, tools.registry.engine)
    ledger = state['chapter-ledger.yaml']
    last = next(iter(reversed(ledger.get('entries', []))), None)
    committed_chapter = state['current-story-state.yaml']['project']['current_chapter']
    editor = saved_chapter(tools, project, context)
    numbers = []
    for file in ws.list_files():
        path = file['path']
        match = re.fullmatch(r'chapters/chapter-(\d+)/(?:draft|final|manual-[a-z0-9-]+)\.(?:txt|md)', path)
        if match:
            numbers.append(int(match[1]))
        elif path.startswith('chapters/story/') and path.endswith('.txt'):
            numbers.append(0)
    latest = max(numbers, default=None)
    text_drafts = app.state.workbench.revision_list(project)['candidates']
    w = core_workflow(tools.registry.engine)
    diffs = state_bridge.proposal_index(writing, project, ws, w)
    receipts = {(e['proposal_id'], e['proposal_sha256']) for e in ledger.get('entries', [])}
    awaiting = [d for d in diffs if (d['id'], d['sha']) not in receipts
                and type(d['chapter']) is int and d['chapter'] > committed_chapter]
    linked = {d['observation_report_id'] for d in diffs}
    observations = sum(
        (r['status'] in {'PROPOSED', 'AUTHOR_REVIEWED', 'MEMORY_PENDING'}
         and any(f['decision'] != 'reject' for f in r['facts'])
         and (r['chapter'] == 0 or r['chapter'] > committed_chapter)
         and r['id'] not in linked)
        for r in writing.fact_reports(project)
    )
    foreshadows = state.get('foreshadowing.yaml', {}).get('foreshadowing') or {}
    open_clues = sum(
        r.get('status') not in {'RESOLVED', 'ABANDONED'}
        for r in foreshadows.values() if isinstance(r, dict)
    )
    if editor:
        opening = f"正在编辑第 {editor['number']} 章。" if editor['number'] else '正在编辑单篇正文。'
    elif latest is not None:
        opening = f'有保存稿的最末章节是第 {latest} 章。' if latest else '已有单篇保存稿。'
    else:
        opening = '当前作品还没有保存稿。'
    if committed_chapter:
        opening += f'State 已提交至第 {committed_chapter} 章。'
    return {
        'project_id': project, 'title': tools.registry.get(project)['title'],
        'current_chapter': editor['number'] if editor is not None else None,
        'editor': editor, 'latest_saved_chapter': latest,
        'last_committed_chapter': committed_chapter, 'last_commit': ledger.get('last_commit'),
        'last_commit_receipt': {k: last[k] for k in ('chapter', 'proposal_id') if k in last} if last else None,
        'pending_drafts': {
            'manuscript': sum(d['status'] == 'PROPOSED' for d in text_drafts),
            'state_observations': observations, 'state_diffs': len(awaiting),
        },
        'open_foreshadowing': open_clues,
        'opening_summary': opening,
    }


def outline(app, project, context, args, author_outline):
    tools = app.state.studio_tools
    number, chapter_id = args.chapter, args.chapter_id
    if args.audience == 'WRITER':
        if not args.context_id:
            raise ConsoleError('请在本章「本次写作参考」中确认参考包，再使用该 context_id。', 409,
                               code='WORKBUDDY_CONTEXT_APPROVAL_REQUIRED')
        reference = app.state.writing_assist.use_context(project, args.context_id)
        packet = reference['packet']
        if ((number is not None and packet.get('storage_number',packet['chapter_number']) != number)
                or (chapter_id and packet['chapter_id'] != chapter_id)
                or (args.scene_id and reference['choice']['scene_id'] != args.scene_id)):
            raise ConsoleError('已确认的写作参考不属于所选章节或场景。', 409)
        return {
            'project_id': project, 'chapter': packet.get('storage_number',packet['chapter_number']),
            'display_number':packet['chapter_number'],'volume_id':packet.get('volume_id'),
            'chapter_id': packet['chapter_id'],
            'audience': 'WRITER', 'plan_status': 'PLAN_NOT_FACT',
            'context_id': args.context_id, 'context_hash': reference['context_hash'],
            'outline': [s for s in packet['sources'] if s['kind'] == 'plan'],
            'knowledge_boundary': {
                'pov': packet['pov'], 'story_time': packet['story_time'],
                'committed_through_chapter': packet['as_of_committed_chapter'],
                'sources': [s for s in packet['sources'] if s['kind'] == 'knowledge'],
                'policy': packet['policy'], 'warnings': packet.get('warnings', []),
            },
        }
    if not author_outline:
        raise ConsoleError('请在 Novel Studio 的 WorkBuddy 面板确认本作品的细纲访问权限。', 403,
                           code='WORKBUDDY_OUTLINE_CONSENT_REQUIRED')
    index=tools.planning.identities(project)
    path=context.path if chapter_id is None and number is None and context is not None else None
    if path and path.startswith('chapters/story/'):raise ConsoleError('该章还没有章节卡。',404,code='WORKBUDDY_NO_OUTLINE')
    chapter=index.resolve(chapter_id=chapter_id,storage_number=number,path=path)
    if not chapter.card:raise ConsoleError('该章还没有章节卡。',404,code='WORKBUDDY_NO_OUTLINE')
    chapter_id=chapter.chapter_id
    record = tools.planning.get(project, chapter_id, 'chapter')
    card = dict(record['value'])
    scenes = sorted(card.pop('scenes'), key=lambda scene: scene['order'])
    selected = next((scene for scene in scenes if scene['id'] == args.scene_id), None)
    if args.scene_id and selected is None:
        raise ConsoleError('该场景不属于此章节卡。', 404)
    ws = tools.registry.workspace(project)
    state = read_state(ws, tools.registry.engine)
    number = chapter.storage_number
    actor = (selected or {}).get('pov') or card['pov'].get('character') or ''
    mode = (selected or card).get('temporal_mode')
    story_time = card.get('story_time') or ''
    if selected and mode != card.get('temporal_mode') or not moment(story_time):
        story_time = ''
    entries = state['chapter-ledger.yaml'].get('entries', [])
    from app.chapter_identity import committed_addresses
    addresses=committed_addresses(ws,entries)
    cutoff=max(index.before(chapter,addresses),default=0)
    projected, audit = temporal_state(ws, tools.registry.engine, state, cutoff, story_time)
    scope = writing_scope(projected, actor, cutoff+1, story_time)
    knowledge = scope['knowledge']
    warnings = audit['warnings']
    if not story_time and mode in {'FLASHBACK', 'FLASHFORWARD'}:
        knowledge = {'known': [], 'suspected': [], 'false_beliefs': [], 'unknown_suspicion_count': 0}
        warnings = [*warnings, 'HISTORICAL_TIME_UNKNOWN_NO_RUNTIME_KNOWLEDGE']
    end = args.scene_offset + args.scene_limit
    return {
        'project_id': project, 'chapter': number, 'chapter_id': chapter_id, 'audience': 'AUTHOR',
        'display_number':chapter.display_number,'volume_id':chapter.volume_id,'reading_order':chapter.reading_order,
        'plan_status': 'PLAN_NOT_FACT', 'source_path': record['path'], 'revision': record['etag'],
        'outline': {**card, 'scenes': [selected] if selected else scenes[args.scene_offset:end]},
        'scene_total': len(scenes), 'next_scene_offset': end if selected is None and end < len(scenes) else None,
        'knowledge_boundary': {
            'pov': actor, 'scene_id': args.scene_id or None, 'story_time': story_time or None,
            'committed_through_chapter': cutoff,
            'history_status': audit['history_status'], 'warnings': warnings,
            **knowledge,
            'expected_changes_are_plans': True,
        },
    }


def report_summary(row):
    decisions = [f['decision'] for f in row['facts']]
    return {
        'id': row['id'], 'path': row['source_path'], 'chapter': row['chapter'],
        'chapter_title': row.get('chapter_title'), 'revision': row['source_revision'],
        'created_at': row['created_at'], 'fact_count': len(decisions),
        'accepted': decisions.count('accept'), 'pending': decisions.count('pending'),
        'status': 'REJECTED' if decisions and all(d == 'reject' for d in decisions) else row['status'],
    }


def linked_commits(service, project, ws, ledger):
    w = core_workflow(service.registry.engine)
    entries = {(r['proposal_id'], r['proposal_sha256']): r for r in ledger.get('entries', [])}
    return {
        row['observation_report_id']: entries[(row['id'], row['sha'])]
        for row in state_bridge.proposal_index(service, project, ws, w)
        if row['observation_report_id'] and (row['id'], row['sha']) in entries
    }


def state_receipt(service, project, report_id):
    ws = service.registry.workspace(project)
    with service.tools.lock, service.lock, ws._save_lock:
        return _state_receipt(service, project, report_id, ws)


def _state_receipt(service, project, report_id, ws):
    report = service.facts(project, report_id)
    if (report.get('origin') or {}).get('source') != 'WORKBUDDY':
        raise ConsoleError('当前作品没有这个 WorkBuddy 状态候选。', 404)
    result = report_summary(report)
    stage = 'WAITING_AUTHOR_REVIEW'
    next_action = 'REVIEW_EVIDENCE'
    # App commits hold these same locks. A separate engine transaction can
    # still leave its exclusive lock/journal, which must be resolved first.
    if (ws.root/'state/.commit.lock').exists() or (ws.root/'state/proposed/transaction.json').exists():
        return {**result, 'stage': 'STATE_BUSY', 'next_action': 'RECHECK_STATE',
                'state_changed': False, 'source_current': report['source_current']}
    ledger = ws.yaml_file('state/chapter-ledger.yaml')
    receipt = linked_commits(service, project, ws, ledger).get(report_id)
    if receipt:
        stage, next_action = 'COMMITTED', None
        result.update(proposal_id=receipt['proposal_id'], commit_receipt=receipt)
    elif not report['source_current']:
        stage, next_action = 'STALE', 'READ_SAVED_CHAPTER_AGAIN'
    elif result['status'] == 'REJECTED':
        stage, next_action = 'REJECTED', None
    elif result['accepted'] and report['chapter']:
        current = state_bridge.status(service, project, report['source_path'],
                                      report['source_revision'], report_id=report_id)
        task_id = (report.get('handoff') or {}).get('task_id')
        task = service.manager(project).tasks.get(task_id)
        proposals = [d for d in current['proposals'] if d['observation_report_id'] == report_id]
        diff = next((d for d in proposals if d['committed']), None)
        if diff is None:
            diff = next((d for d in proposals if d['id'] == (task.result or {}).get('proposal_id')), None) if task else None
            diff = diff or next((d for d in reversed(proposals) if d['valid']), None) or (proposals[-1] if proposals else None)
        if diff:
            result['proposal_id'] = diff['id']
        if current.get('chapter_committed',current['chapter'] <= current['current_chapter']):
            stage, next_action = 'CHAPTER_ALREADY_COMMITTED', None
        elif current['chapter'] > current['current_chapter'] + 1:
            stage, next_action = 'NEEDS_PREVIOUS_CHAPTER', 'FINISH_PREVIOUS_STATE_COMMIT'
        elif task and task.status in {'QUEUED', 'RUNNING'}:
            stage, next_action = 'MEMORY_RUNNING', 'WAIT_FOR_MEMORY'
        elif diff and diff['valid']:
            stage, next_action = 'VALIDATED', 'AUTHOR_CONFIRM_STATE_COMMIT'
        elif task and task.status in {'FAILED', 'CANCELLED', 'INTERRUPTED'}:
            stage, next_action = 'MEMORY_FAILED', 'AUTHOR_RETRY_MEMORY'
        elif diff:
            stage, next_action = 'DIFF_PENDING', 'REVIEW_AND_VALIDATE_DIFF'
        elif current['final']['valid']:
            stage, next_action = 'READY_FOR_MEMORY', 'AUTHOR_CONFIRM_MEMORY_HANDOFF'
        else:
            stage, next_action = 'NEEDS_FINAL', 'COMPLETE_SEMANTIC_FINAL'
        result['memory_task_id'] = task_id
    elif result['accepted']:
        stage, next_action = 'AUTHOR_REVIEWED', None
    return {
        **result, 'stage': stage, 'next_action': next_action,
        'state_changed': stage == 'COMMITTED', 'source_current': report['source_current'],
    }
