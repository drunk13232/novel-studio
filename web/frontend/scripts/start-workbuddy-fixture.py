"""Run a disposable public-demo workspace for WorkBuddy protocol/UI acceptance."""
import argparse
import json
import os
import shutil
import sys
from pathlib import Path
from threading import Timer

ROOT = Path(__file__).resolve().parents[3]
parser = argparse.ArgumentParser()
parser.add_argument('directory', type=Path)
parser.add_argument('--port', type=int, required=True)
parser.add_argument('--resume', action='store_true')
parser.add_argument('--state', action='store_true')
args = parser.parse_args()
directory = args.directory.resolve()
if not directory.is_relative_to(ROOT / 'desktop/build') or not 1024 <= args.port <= 65535:
    parser.error('Use a private desktop/build fixture directory and a loopback port.')
workspace = directory / 'workspace'
profile = directory / 'app-data'
config_file = directory / 'config.json'
if args.resume:
    config = json.loads(config_file.read_text('utf8'))
    if config['fixture'] != 'public-demo-workbuddy':
        raise SystemExit('Not an owned fixture')
    if bool(config.get('state')) != args.state:
        raise SystemExit('Fixture scenario changed')
else:
    directory.mkdir(parents=True, exist_ok=False)
    shutil.copytree(ROOT / 'desktop/preview-template', workspace)
    project = next((workspace / 'projects').glob('novel_*')).name
    target = 'chapters/chapter-2/draft.md'
    quote = '岑宁说：“我记得潮汐门的位置。”🌊'
    body = quote + '\n\n第2章 海边的试写\n\n'
    body += '这是独立合成的中文长篇验证文本。潮汐门原文证据。\n' * 520
    file = workspace / 'projects' / project / target
    file.write_bytes(body.replace('\n', '\r\n').encode('utf-8-sig'))
    config = {'fixture': 'public-demo-workbuddy', 'project': project, 'path': target, 'quote': quote}
    if args.state:
        import yaml
        book = workspace / 'projects' / project
        event = '周栖把铜钥匙插进旧堤北门，门锁转开。'
        clue = '江予认出了缺了一角的铜钥匙。'
        knowledge = '江予看见北门开启，记住了这把钥匙能开北门。'
        belief = '江予猜测守门人藏在灯下。'
        body = f'🌊\n{clue}\n{event}\n{knowledge}\n{belief}\n'
        file.write_bytes(body.replace('\n', '\r\n').encode('utf-8-sig'))
        plan = yaml.safe_load(next((book / 'outlines/chapters').glob('chapter_*.yaml')).read_text('utf8'))
        actor = plan['pov']['character']
        location = plan['location']
        chapter2, chapter3 = 'chapter_' + '2' * 32, 'chapter_' + '3' * 32
        plan.update(id=chapter2, number=2, order=2, title='旧堤北门', status='DRAFTING',
                    story_time='2041-10-04T19:20:00+08:00', planning_level='DETAILED',
                    chapter_goal='查明钥匙能否打开北门',
                    knowledge_changes_expected=['江予在现场看到钥匙开启北门'],
                    notes='AUTHOR_ONLY_PAYOFF 灯下的真正来客')
        plan['scenes'] = [{'id': 'north-gate', 'order': 1, 'pov': actor, 'location': location,
                           'purpose': '试开北门', 'conflict': '钥匙缺角', 'beat': '北门开启'}]
        for row in [plan, {**plan, 'id': chapter3, 'number': 3, 'order': 3,
                           'status': 'PLANNED', 'title': '未写的第三章'}]:
            (book / 'outlines/chapters' / (row['id'] + '.yaml')).write_text(
                yaml.safe_dump(row, allow_unicode=True), 'utf8',
            )
        from copy import deepcopy
        sys.path.insert(0, str(ROOT / 'scripts'))
        from model import FORESHADOW
        foreshadow = {**deepcopy(FORESHADOW), 'title': '缺角铜钥匙', 'introduced_chapter': 1,
                      'setup': '北门可见旧钥匙孔', 'status': 'OPEN', 'visible_to_reader': True}
        (book / 'state/foreshadowing.yaml').write_text(
            yaml.safe_dump({'foreshadowing': {'FIXTURE_CLUE': foreshadow}}, allow_unicode=True), 'utf8',
        )
        second = 'novel_' + '7' * 32
        other = workspace / 'projects' / second
        shutil.copytree(book, other)
        manifest = yaml.safe_load((other / 'project.yaml').read_text('utf8'))
        manifest.update(id=second, title='独立演示作品')
        (other / 'project.yaml').write_text(yaml.safe_dump(manifest, allow_unicode=True), 'utf8')
        (other / target).write_text('第二部作品的独立正文。\n', 'utf8')
        config.update(state=True, other=second, actor=actor, chapter3=chapter3, location=location,
                      event=event, clue=clue, knowledge=knowledge, belief=belief)

os.environ.update(
    NOVEL_WORKSPACE=str(workspace), NOVEL_STUDIO_HOME=str(profile),
    NOVEL_STUDIO_DATA=str(profile / 'workspaces'), NOVEL_PORT=str(args.port), NOVEL_DEMO='1',
)
sys.path.insert(0, str(ROOT / 'web/backend'))
sys.path.insert(0, str(ROOT / 'scripts'))
from app.config import Settings
from app.library.storage import write
from app.main import create_app
from app.workbuddy.protocol import CONNECTION_FILE
import uvicorn

app = create_app(Settings(workspace=workspace, port=args.port, static_dir=ROOT / 'web/frontend/dist'))
if args.state:
    # Use deterministic text-model output only in this owned fixture. Production
    # TaskManager, evidence checks, diff validation and State commit run normally.
    from types import SimpleNamespace
    from app.creative import state_tasks
    from app.tasks.router import core_workflow
    from model import MEMORY_KEYS, EVENT, FACT

    class LocalReviewFixture:
        metadata = {'backend': 'TEST_FIXTURE', 'model': 'deterministic-state-output'}
        provider = SimpleNamespace(display_name='隔离测试')
        role = 'CHECKER'

        def start_task(self, prompt, emit, **kwargs):
            packet = json.loads(prompt.rsplit('\nINPUT:\n', 1)[1])
            if 'operation_targets' in packet:
                output = {'result': 'PASS', 'verified_operations': packet['operation_targets'],
                          'extraction_complete': True, 'findings': []}
            elif 'memory_categories' in packet:
                report = packet['author_reviewed_observations']
                expected = {'event': config['event'], 'clue': config['clue'], 'knowledge': config['knowledge']}
                received = {row['category']: row['quote'] for row in report['facts']}
                assert received == expected, 'Memory did not receive exactly the author-reviewed observations'
                assert all(row['decision'] == 'accept' for row in report['facts'])
                anchor = packet['author_state_time']['value']
                w = core_workflow(workspace)
                source = workspace / 'projects' / packet['project_id']
                state = w.load_state(source)
                actor = config['actor']
                event = {
                    **EVENT, 'id': 'WB_FIXTURE_EVENT', 'chapter': 2, 'story_time': anchor,
                    'location': config['location'], 'characters': [actor],
                    'summary': '北门开启', 'evidence': config['event'],
                }
                fact = {
                    **FACT, 'canonical_truth': '这把铜钥匙能打开旧堤北门', 'introduced_chapter': 2,
                    'known_by': [{'character_id': actor, 'acquired_chapter': 2, 'story_time': anchor,
                                  'source_event': 'WB_FIXTURE_EVENT'}],
                }

                def op(file, pointer, before, after, evidence):
                    return {'file': file, 'pointer': pointer, 'before_json': json.dumps(before),
                            'after_json': json.dumps(after), 'evidence': evidence}

                output = {key: [] for key in MEMORY_KEYS}
                output['events'] = [{'text': '北门开启', 'evidence': config['event']}]
                output['advanced_foreshadowing'] = [{'text': '认出缺角铜钥匙', 'evidence': config['clue']}]
                output['knowledge_changes'] = [{'text': '江予看见钥匙开门', 'evidence': config['knowledge']}]
                output['operations'] = [
                    op('timeline.yaml', '/events/' + str(len(state['timeline.yaml']['events'])), None, event, config['event']),
                    op('foreshadowing.yaml', '/foreshadowing/FIXTURE_CLUE/status', 'OPEN', 'DEVELOPING', config['clue']),
                    op('knowledge-state.yaml', '/facts/WB_FIXTURE_FACT', None, fact, config['knowledge']),
                    op('characters/' + actor + '.yaml', '/knowledge/knows/0', None, 'WB_FIXTURE_FACT', config['knowledge']),
                    op('current-story-state.yaml', '/project/story_date',
                       state['current-story-state.yaml']['project']['story_date'], anchor, config['event']),
                ]
            else:
                output = {'reviews': [
                    {'kind': kind, 'result': 'PASS', 'reviewed_rules': ['隔离合成稿的确定性测试输出'], 'findings': []}
                    for kind in ['contract', 'continuity', 'character', 'scene_plot', 'style']
                ]}
            return {'status': 'completed', 'output': json.dumps(output, ensure_ascii=False)}

        def close(self):
            pass

    state_tasks.adapter = lambda *args, **kwargs: LocalReviewFixture()
server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=args.port, log_level='warning', access_log=False))
config.update(url=f'http://127.0.0.1:{args.port}', workspace=str(workspace), profile=str(profile))
write(config_file, config)
descriptor = profile / CONNECTION_FILE
app.state.workbuddy.connection_directory = profile
write(descriptor, {'pid': os.getpid(), 'port': args.port, 'protocol': 1, 'capability': app.state.workbuddy.capability})

@app.post('/api/test-fixture-exit')
def stop():
    Timer(.1, lambda: setattr(server, 'should_exit', True)).start()
    return {'ok': True}

try:
    print('WORKBUDDY_FIXTURE_READY', flush=True)
    server.run()
finally:
    descriptor.unlink(missing_ok=True)
