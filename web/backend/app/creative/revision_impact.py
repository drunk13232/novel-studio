"""Evidence for the author comparing a historical manuscript and State."""
from app.errors import ConsoleError
from app.planning_center import impact_preview
from app.studio_tools import utf16_index, utf16_slice
from .literary_core import authored


DOMAIN = {
    'items.yaml': 'WORLD', 'locations.yaml': 'WORLD', 'factions.yaml': 'WORLD',
    'current-story-state.yaml': 'WORLD', 'relationships.yaml': 'RELATIONSHIP',
    'knowledge-state.yaml': 'KNOWLEDGE', 'timeline.yaml': 'EVENT',
    'foreshadowing.yaml': 'FORESHADOWING', 'plot-threads.yaml': 'CAUSALITY',
}
OBJECT_TYPE = {'items.yaml': 'item', 'locations.yaml': 'location', 'factions.yaml': 'faction',
               'timeline.yaml': 'event', 'foreshadowing.yaml': 'clue'}


def domain(file, pointer):
    if file.startswith('characters/'):
        return 'KNOWLEDGE' if pointer.startswith('/knowledge/') else 'CHARACTER'
    return DOMAIN.get(file, 'WORLD')


def subject(op):
    file, pointer = op['file'], op['pointer']
    if file.startswith('characters/'):
        return 'character', file.removeprefix('characters/').removesuffix('.yaml')
    parts = pointer.split('/')
    identifier = parts[2] if len(parts) > 2 else ''
    if file == 'timeline.yaml':
        event = op['after'] if isinstance(op['after'], dict) else op['before']
        if isinstance(event, dict):
            identifier = event.get('id', identifier)
    return OBJECT_TYPE.get(file), identifier


def citation(source, body, quote):
    start = body.find(quote) if quote else -1
    if start < 0:
        return {}
    return {**source, 'quote': quote, 'line': body.count('\n', 0, start) + 1,
            'start': utf16_index(body, start), 'end': utf16_index(body, start + len(quote))}


def cues(s, project, target, revision_source, revision_body, records):
    original = records[target - 1]
    changed = [op for op in original['proposal']['extraction']['operations'] if op['evidence'] not in revision_body]
    subjects = {subject(op) for op in changed if all(subject(op))}
    target_id = original['chapter'].chapter_id
    entities = {('chapter', target_id), *subjects}
    links, incomplete = {}, False
    for kind, id in sorted(entities):
        try:
            result = impact_preview(s.registry, project, type=kind, id=id)
        except ConsoleError as error:
            if error.status != 404:
                raise
            continue
        incomplete |= result['truncated']
        for link in result['relations']:
            endpoints = ((link['source_type'], link['source_id']), (link['target_type'], link['target_id']))
            for type_, chapter_id in endpoints:
                if type_ == 'chapter' and chapter_id != target_id:
                    links.setdefault(chapter_id, {})[link['id']] = link
    anchors = {}
    for row in s.registry.knowledge.anchors(project):
        if (row['target_type'], row['target_id']) in subjects:
            anchors.setdefault((row['path'], row['document_revision']), []).append(row)
    notes = authored(s.workbench.entries(project))
    declared = [(note['id'], dependency) for note in notes
                for dependency in note['literary'].get('dependencies', [])]

    words = set()
    for op in changed:
        for value in (op['before'], op['after']):
            if isinstance(value, dict):
                for key in ('name', 'title'):
                    word = value.get(key)
                    if isinstance(word, str) and 2 <= len(word) <= 60:
                        words.add(word)
    affected, rows = {target_id, *(id for _, id in subjects)}, []
    for pos, record in enumerate(records, 1):
        chapter, source, body = record['chapter'], record['source'], record['body']
        proposal = record.get('proposal')
        row = {'chapter': pos, 'chapter_id': chapter.chapter_id, 'volume_id': chapter.volume_id,
               'display_number': chapter.display_number, 'title': chapter.title,
               'source': source, 'story_time': record.get('story_time'), 'evidence': [],
               'impact': 'UNKNOWN', 'action': 'UNCOMMITTED' if record.get('uncommitted') else 'PENDING',
               'original_proposal_id': proposal['proposal_id'] if proposal else None}
        evidence = row['evidence']
        if pos < target:
            row.update(action='PRESERVED_PREFIX', impact='UNRELATED')
        elif pos == target:
            row.update(action='REVIEW_TARGET', impact='REVISION')
            old_lines = set(body.splitlines())
            new_line = next((line for line in revision_body.splitlines() if line not in old_lines), '')
            evidence.append({'kind': 'AUTHOR_REVISION', 'domain': 'MANUSCRIPT',
                             **citation(revision_source, revision_body, new_line[:300])})
            for op in changed:
                file, pointer = op['file'], op['pointer']
                evidence.append({'kind': 'REMOVED_STATE_EVIDENCE', 'domain': domain(file, pointer),
                                 'file': file, 'pointer': pointer, **citation(source, body, op['evidence'])})
        else:
            for parent in (chapter.card or {}).get('depends_on', []):
                if parent in affected:
                    evidence.append({'kind': 'OUTLINE_DEPENDENCY', 'domain': 'CAUSALITY',
                                     'path': chapter.plan_path, 'dependency': parent, 'pointer': '/depends_on'})
            for note_id, dependency in declared:
                if dependency['after'] == chapter.chapter_id and dependency['before'] in affected:
                    evidence.append({'kind': 'LITERARY_DEPENDENCY', 'domain': 'CAUSALITY', 'record_id': note_id,
                                     'dependency': dependency['before'], 'relation_status': dependency['kind'],
                                     'quote': dependency['basis']})
            for link in links.get(chapter.chapter_id, {}).values():
                evidence.append({'kind': 'RECORDED_RELATION', 'domain': 'CAUSALITY', 'link_id': link['id'],
                                 'relation_status': link.get('status'), 'quote': link.get('evidence')})
            for anchor in anchors.get((source['path'], source['revision']), []) if source else ():
                quote = anchor['anchor']['exact']
                try:
                    exact = utf16_slice(body, anchor['start'], anchor['end'])
                except ConsoleError:
                    incomplete = True
                    continue
                if exact == quote:
                    evidence.append({'kind': 'MANUSCRIPT_ANCHOR', 'domain': 'MANUSCRIPT',
                                     **source, 'quote': quote, 'start': anchor['start'], 'end': anchor['end'],
                                     'target_id': anchor['target_id']})
            for word in sorted(words) if source else ():
                match = citation(source, body, word)
                if match:
                    evidence.append({'kind': 'MANUSCRIPT_MATCH', 'domain': 'MANUSCRIPT', **match})
            for op in proposal['extraction']['operations'] if proposal else ():
                if subject(op) in subjects:
                    evidence.append({'kind': 'STATE_REFERENCE', 'domain': domain(op['file'], op['pointer']),
                                     'file': op['file'], 'pointer': op['pointer'],
                                     **citation(source, body, op['evidence'])})
            if evidence:
                row['impact'] = 'POTENTIAL'
                affected.add(chapter.chapter_id)
        rows.append(row)
    return rows, incomplete


def forecast(w, state, records, rows, after):
    """Compare the next historical patches in sequence until a basis is unknown."""
    for index in range(after, len(records)):
        record, row = records[index], rows[index]
        try:
            state = w.apply_extraction(state, record['proposal']['extraction'], index + 1)
        except w.PatchConflict as error:
            op = error.operation
            conflict = {'kind': 'PATCH_CONFLICT', 'domain': domain(op['file'], op['pointer']),
                        'file': op['file'], 'pointer': op['pointer'], 'expected': op['before'],
                        'actual': error.actual, **citation(record['source'], record['body'], op['evidence'])}
            if conflict not in row['evidence']:
                row['evidence'].append(conflict)
            row['impact'] = 'CONFIRMED_CONFLICT'
            break
        except (KeyError, TypeError, ValueError, IndexError):
            if not any(e['kind'] == 'PATCH_UNVERIFIED' for e in row['evidence']):
                row['evidence'].append({'kind': 'PATCH_UNVERIFIED', 'domain': 'WORLD'})
            row['impact'] = 'POTENTIAL'
            break


def state_changes(before, after, limit=240):
    changes = []
    total = 0

    def walk(file, parts, old, new):
        nonlocal total
        if old == new:
            return
        if isinstance(old, dict) and isinstance(new, dict):
            for key in sorted(old.keys() | new.keys()):
                walk(file, [*parts, key], old.get(key), new.get(key))
            return
        total += 1
        if len(changes) < limit:
            pointer = '/' + '/'.join(parts)
            changes.append({'file': file, 'pointer': pointer, 'domain': domain(file, pointer),
                            'before': old, 'after': new})

    for file in sorted(before.keys() | after.keys()):
        if file != 'chapter-ledger.yaml':
            walk(file, [], before.get(file), after.get(file))
    return {'rows': changes, 'total': total, 'truncated': total > limit}
