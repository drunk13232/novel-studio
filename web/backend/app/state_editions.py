"""Archived editions authorized by markers in the active State ledger."""
import json
import re

from app.errors import ConsoleError
from app.library.storage import digest, read, safe, write_bytes
from app.tasks.router import core_workflow


HISTORY_ID = r'history_[0-9a-f]{32}'
EDITION_ID = HISTORY_ID + r'-(before|after)'


def archive_path(root, history_id, filename):
    if not re.fullmatch(HISTORY_ID, history_id):
        raise ConsoleError('历史修订编号无效', 422)
    return safe(root, f'history/state-editions/{history_id}/{filename}')


def seal(root, history_id, record):
    file = archive_path(root, history_id, 'edition.json')
    blob = json.dumps(record, ensure_ascii=False, sort_keys=True).encode('utf-8')
    write_bytes(file, blob)
    return digest(blob)


def source_projects(root, project):
    """The backup restore receipt authorizes historic signatures carried into a copy."""
    receipt = read(safe(root, 'metadata/restore-receipt.json'), {}) or {}
    sources = {project}
    if receipt.get('project_id') == project:
        prior = [receipt.get('source_project'), *receipt.get('historical_source_projects', [])]
        sources.update(id for id in prior if isinstance(id, str) and re.fullmatch(r'novel_[0-9a-f]{32}', id))
    return sources


def opened(root, project, history_id, checksum):
    try:
        blob = archive_path(root, history_id, 'edition.json').read_bytes()
        if digest(blob) != checksum:
            raise ValueError('Edition archive checksum changed')
        record = json.loads(blob)
        if record['project_id'] not in source_projects(root, project) or record['id'] != history_id:
            raise ValueError('Edition archive does not belong to this work')
        return record
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ConsoleError('正式版本归档缺失或损坏，请在数据中心核对该作品的备份', 409,
                           code='EDITION_ARCHIVE_UNAVAILABLE') from error


def marks(workspace, engine):
    w = core_workflow(engine)
    root = workspace.root
    with workspace._save_lock:
        lock, journal = root / 'state/.commit.lock', root / 'state/proposed/transaction.json'
        if lock.exists() or journal.exists():
            raise ConsoleError('State 事务待恢复，暂不能读取正式版本', 409)
        path = safe(root, 'state/chapter-ledger.yaml')
        try:
            ledger = w.y.read(path) if path.is_file() else {}
            editions = ledger.get('editions', [])
            if editions:
                w.validate(ledger, w.SCHEMAS['$defs']['ledger'])
            if lock.exists() or journal.exists():
                raise ValueError('Concurrent edition transaction')
            return editions
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            raise ConsoleError('State 无法读取，请先恢复事务或核对备份', 409) from error


def catalog(workspace, engine, project):
    rows = []
    for mark in reversed(marks(workspace, engine)):
        if mark['action'] != 'ACTIVATED':
            continue
        key = mark['id']
        try:
            record = opened(workspace.root, project, key, mark['sha256'])
        except ConsoleError as error:
            rows.append({'id': key + '-before', 'available': False, 'reason': str(error)})
            continue
        for suffix in ('before', 'after'):
            rows.append({'id': f'{key}-{suffix}', 'available': True, 'kind': suffix,
                         'created_at': record['activated_at'],
                         'state_revision': record[suffix]['state_revision'],
                         'chapter_count': len(record[suffix]['chapters'])})
    return rows


def selection(workspace, engine, project, edition_id):
    if not re.fullmatch(EDITION_ID, edition_id):
        raise ConsoleError('正式版本编号无效', 422)
    key, suffix = edition_id.rsplit('-', 1)
    mark = next((row for row in marks(workspace, engine)
                 if row['id'] == key and row['action'] == 'ACTIVATED'), None)
    if mark is None:
        raise ConsoleError('没有此作品已生效的正式版本归档', 404)
    record = opened(workspace.root, project, key, mark['sha256'])
    return record[suffix]
