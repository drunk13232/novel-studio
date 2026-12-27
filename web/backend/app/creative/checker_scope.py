"""Select Checker evidence from the same frozen version basis used by the State engine."""
import json
import re

from app.ai.controls import estimate
from app.errors import ConsoleError
from app.formal_manuscript import FormalManuscripts
from app.studio_tools import normalized


LEDGER = 'chapter-ledger.yaml'
TIMELINE = 'timeline.yaml'
CURRENT = 'current-story-state.yaml'
STATE_INLINE_LIMIT = 32000
COLLECTIONS = {
    'knowledge-state.yaml': ('facts', 'canonical_truth'),
    'items.yaml': ('items', 'name'),
    'foreshadowing.yaml': ('foreshadowing', 'title'),
    'plot-threads.yaml': ('threads', 'title'),
    'locations.yaml': ('locations', 'name'),
    'relationships.yaml': ('relationships', None),
    'factions.yaml': ('factions', 'name'),
}


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def missing(kind, identifiers):
    raise ConsoleError('本次审查需要的前置证据缺失，无法核对。请核对正式版本或章纲引用。', 409,
                       code='CHECKER_EVIDENCE_UNAVAILABLE', params={'kind': kind, **identifiers})


def matching_ids(rows, label_field, tokens, cues, preferred, domain):
    selected = set(rows).intersection(tokens | preferred)
    names = {}
    if label_field:
        for identity, row in rows.items():
            label = row.get(label_field)
            if isinstance(label, str) and len(label.strip()) >= 2 and label.strip().casefold() in cues:
                names.setdefault(label.strip().casefold(), []).append(identity)
    for label, identities in names.items():
        if len(identities) == 1:
            selected.add(identities[0])
        elif not selected.intersection(identities):
            raise ConsoleError('存在同名的前置记录，请在章纲中用稳定 ID 指定本次审查引用。', 409,
                               code='CHECKER_EVIDENCE_AMBIGUOUS',
                               params={'domain': domain, 'name': label, 'matches': len(identities),
                                       'candidate_ids': sorted(identities)[:12]})
    return selected


def plan_links(plan, name):
    links = plan.get(name) or {}
    return {identity for key, ids in links.items() if key not in {'introduce','open'}
            for identity in (ids or [])}


def fact_receipts(fact):
    return [*fact['known_by'], *fact['suspected_by'],
            *({'character_id': actor, **receipt} for actor, receipt in fact['false_beliefs'].items())]


def scoped_checker_input(engine, ws, index, data):
    packet = data['checker_view']
    state = packet['state']
    entries = state[LEDGER]['entries']
    plan = packet['plan']
    scope_text = packet['writer_output'] + '\n' + compact(plan)
    cues = scope_text.casefold()
    tokens = set(re.findall(r'[A-Za-z0-9_][A-Za-z0-9_-]*', scope_text))
    patch_events = set()
    for operation in (data.get('proposal') or {}).get('extraction', {}).get('operations', []):
        keys = operation['pointer'].split('/')
        if operation['file'] == TIMELINE and len(keys) > 2 and keys[1] == 'events' and keys[2].isdigit():
            patch_events.add(int(keys[2]))
        elif len(keys) > 2 and operation['file'] in COLLECTIONS:
            tokens.add(keys[2])
    cast = set(plan.get('characters') or [])
    cast.add((plan.get('pov') or {}).get('character'))
    for scene in plan.get('scenes') or []:
        cast.update(scene.get('characters') or [])
        cast.add(scene.get('pov'))
    cast.discard(None)
    characters = packet['characters']
    cast.update(matching_ids(characters, 'name', tokens, cues, cast, 'characters'))

    # This ledger is a pre-chapter basis. During history replay it contains
    # the versions chosen for that replay, including earlier rebuilt chapters.
    numbers = {entry['chapter']: entry for entry in entries}
    chapter_ids = {entry['publication']['chapter_id']: entry['chapter']
                   for entry in entries if entry.get('publication')}
    required = {}
    for identity in plan.get('depends_on') or []:
        number = chapter_ids.get(identity)
        if number is None:
            missing('chapter_dependency', {'chapter_id': identity})
        required.setdefault(number, {'reasons': set(), 'quotes': set()})['reasons'].add('PLAN_DEPENDENCY')
    dependency_numbers = set(required)

    selected = {}
    for filename, (collection, label) in COLLECTIONS.items():
        rows = state[filename][collection]
        link_name = {'foreshadowing': 'foreshadowing', 'threads': 'plot_threads'}.get(collection)
        declared = plan_links(plan, link_name) if link_name else set()
        absent = declared.difference(rows)
        if absent:
            missing(collection, {'ids': sorted(absent)})
        chosen = matching_ids(rows, label, tokens, cues, declared, collection)
        if collection == 'relationships':
            chosen.update(key for key, row in rows.items() if set(row['characters']).issubset(cast))
        if collection == 'facts':
            chosen.update(key for key, row in rows.items()
                          if any(receipt['character_id'] in cast and receipt['acquired_chapter'] in dependency_numbers
                                 for receipt in fact_receipts(row)))
        selected[filename] = chosen

    locations = selected['locations.yaml']
    locations.add(state[CURRENT]['location'].get('current'))
    item_ids = selected['items.yaml']
    for identity in item_ids:
        item = state['items.yaml']['items'][identity]
        cast.add(item.get('holder'))
        locations.add(item.get('location'))
    for key in selected['knowledge-state.yaml']:
        cast.update(receipt['character_id'] for receipt in fact_receipts(state['knowledge-state.yaml']['facts'][key]))
    cast.discard(None)
    locations.discard(None)

    events = state[TIMELINE]['events']
    linked_events = {
        receipt['source_event']
        for key in selected['knowledge-state.yaml']
        for receipt in fact_receipts(state['knowledge-state.yaml']['facts'][key])
    }
    selected_events = []
    for offset, event in enumerate(events):
        explicit = event['id'] in tokens or event['id'] in linked_events
        dependency_event = event['chapter'] in dependency_numbers and bool(set(event['characters']) & cast)
        if explicit or dependency_event or offset in patch_events:
            selected_events.append(offset)
            if event.get('location'):
                locations.add(event['location'])
            if explicit:
                requirement = required.setdefault(event['chapter'], {'reasons': set(), 'quotes': set()})
                requirement['reasons'].add('EVENT_OR_KNOWLEDGE_RECEIPT')
                if not event.get('evidence'):
                    missing('receipt_quote', {'event_id': event['id'], 'chapter': event['chapter']})
                requirement['quotes'].add(event['evidence'])

    for filename in ('foreshadowing.yaml', 'plot-threads.yaml'):
        collection = COLLECTIONS[filename][0]
        for identity in selected[filename]:
            row = state[filename][collection][identity]
            if row.get('introduced_chapter'):
                requirement = required.setdefault(row['introduced_chapter'], {'reasons': set(), 'quotes': set()})
                requirement['reasons'].add(collection.upper() + ':' + identity)

    evidence, evidence_refs = [], []
    formal = FormalManuscripts(ws, engine, entries) if required else None
    if formal:
        refs = {ref.chapter_id: ref for ref in formal.chapters(index)}
        for number, constraint in sorted(required.items()):
            publication = (numbers.get(number) or {}).get('publication')
            if not publication:
                missing('frozen_chapter', {'chapter': number})
            identity = publication['chapter_id']
            ref = formal.resolve(refs[identity], verify=False) if identity in refs else None
            if not ref or ref['source'] != 'STATE_COMMIT':
                missing('frozen_chapter', {'chapter': number, 'chapter_id': identity})
            try:
                body = normalized(formal.document(ref))
            except ConsoleError as error:
                raise ConsoleError('前置正式正文归档无法校验，审查未发送。', 409,
                                   code='CHECKER_EVIDENCE_UNAVAILABLE',
                                   params={'chapter': number, 'chapter_id': identity,
                                           'version_id': ref['version_id']}) from error
            excerpts = []
            for quote in sorted(constraint['quotes']):
                start = body.find(quote)
                if start < 0:
                    missing('unmatched_receipt_quote', {'chapter': number, 'chapter_id': identity,
                                                        'version_id': ref['version_id']})
                excerpts.append({'start': start, 'end': start + len(quote), 'text': quote, 'basis': 'RECEIPT_QUOTE'})
            if not excerpts or 'PLAN_DEPENDENCY' in constraint['reasons']:
                # The first and last paragraphs orient the review. Additional
                # evidence comes from exact anchored receipts, not long-body truncation.
                endpoints = {(0, min(400, len(body))), (max(0, len(body) - 600), len(body))}
                excerpts.extend({'start': start, 'end': end, 'text': body[start:end], 'basis': 'ORIENTATION'}
                                for start, end in sorted(endpoints) if start < end)
            evidence.append({'chapter': number, 'chapter_id': identity, 'path': ref['source_path'],
                             'version_id': ref['version_id'], 'body_sha256': ref['body_sha256'],
                             'body_characters': len(body), 'reasons': sorted(constraint['reasons']),
                             'excerpts': excerpts})
            evidence_refs.append(ref)

    state_characters = {filename: value for filename, value in state.items() if filename.startswith('characters/')}
    scoped = estimate(compact(state)) > STATE_INLINE_LIMIT
    coverage = {
        'mode': 'SCOPED_STATE' if scoped else 'COMPLETE_BASELINE',
        'current_body': 'COMPLETE',
        'prior_chapter_count': len(entries),
        'review_extent': 'CURRENT_CHAPTER_AND_SELECTED_PRIOR_EVIDENCE',
    }
    if not scoped:
        return {**data, 'checker_coverage': coverage, 'prior_manuscript_evidence': evidence}, evidence_refs

    scopes = {CURRENT: state[CURRENT]}
    for filename, (key, _) in COLLECTIONS.items():
        scopes[filename] = {key: {identity: row for identity, row in state[filename][key].items()
                                  if identity in selected[filename]}}
    scopes.update({filename: row for filename, row in state_characters.items() if row['id'] in cast})
    scopes[TIMELINE] = {'events': [events[i] for i in selected_events]}
    published = set(required) | {row['chapter'] for row in entries[-2:]}
    scopes[LEDGER] = {**state[LEDGER], 'entries': [row for row in entries if row['chapter'] in published]}
    coverage['rows'] = {
        key: {'included': len(scopes[filename][key]), 'total': len(state[filename][key])}
        for filename, (key, _) in COLLECTIONS.items()
    }
    coverage.update(ledger_chapters=sorted(published), timeline={'actual_length': len(events), 'original_indices': selected_events},
                    selected_characters=sorted(cast))
    prior = {**packet, 'state': scopes,
             'characters': {key: row for key, row in characters.items() if key in cast},
             'reader_knowledge': {key: row for key, row in packet['reader_knowledge'].items()
                                  if key in selected['knowledge-state.yaml']}}
    visible_sources = [row for row in data['sources'] if not row['path'].startswith('characters/')
                       or row['path'][len('characters/'):-5] in cast]
    return {**data, 'checker_view': prior, 'sources': visible_sources,
            'checker_coverage': coverage, 'prior_manuscript_evidence': evidence}, evidence_refs
