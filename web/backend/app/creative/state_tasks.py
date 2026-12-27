"""Data-only stage adapter over existing Skills, TaskManager and state mechanics.
The model returns evidence-bound review/extraction data. Only the application
writes reports/proposals; State Commit stays in the original local engine.
"""
import json
from contextlib import nullcontext
from dataclasses import dataclass
from typing import Callable, Literal
from uuid import uuid4
from pydantic import Field,create_model
from app.chapter_identity import committed_addresses
from app.errors import ConsoleError
from app.models.requests import TaskRequest,TaskOptions
from app.projects.foundation import schema
from app.library.storage import checkpoint,digest,write,write_bytes,now,write_guard
from app.studio_tools import normalized
from app.workspace.service import text_document
from .writing import Strict
from .tasks import adapter,metadata
from .checker_scope import compact,scoped_checker_input

class Finding(Strict):
    source:Literal['BODY','INPUT']='BODY'
    priority:Literal['MUST FIX','SHOULD FIX','SUGGESTION','STYLE ONLY']
    message:str=Field(max_length=1000)
    evidence:str=Field(default='',max_length=1200)
class Semantic(Strict):
    kind:Literal['contract','continuity','character','scene_plot','style']
    result:Literal['PASS','FAIL','INCONCLUSIVE']
    reviewed_rules:list[str]=Field(min_length=1,max_length=12)
    findings:list[Finding]=Field(default_factory=list,max_length=12)
class Finals(Strict):reviews:list[Semantic]=Field(min_length=5,max_length=5)
class Evidence(Strict):
    text:str=Field(max_length=1200)
    evidence:str=Field(min_length=1,max_length=1600)
    basis:Literal['EXPLICIT','CLAIM','BELIEF','INFERENCE','PENDING']|None=None
    interpretation:str|None=Field(default=None,max_length=1200)
    reason:str|None=Field(default=None,max_length=1200)
class Operation(Strict):
    file:str=Field(max_length=200)
    pointer:str=Field(max_length=300)
    before_json:str=Field(max_length=22000)
    after_json:str=Field(max_length=22000)
    evidence:str=Field(min_length=1,max_length=1600)
    interpretation:str|None=Field(default=None,max_length=1200)
    reason:str|None=Field(default=None,max_length=1200)
class DiffReview(Strict):
    result:Literal['PASS','FAIL','INCONCLUSIVE']
    verified_operations:list[str]=Field(max_length=80)
    extraction_complete:bool
    findings:list[Finding]=Field(default_factory=list,max_length=15)

SKILLS={'final':['novel-contract-checker','novel-continuity-checker','novel-character-checker','novel-plot-checker','novel-style-reviewer'],
        'memory':['novel-memory-keeper'],'validate':['novel-state-commit']}

@dataclass(frozen=True)
class HistoricalReview:
    id: str
    baseline: dict
    version_id: str
    assert_current: Callable[[], None]
    on_result: Callable[[dict], None]


def prepare(s,p,path,revision,stage,proposal_id=None,writing_report=None,story_time='',*,controls=None,resolved=None,
            historical: HistoricalReview | None=None):
    from .state_bridge import source
    ws,chapter,w,identities=resolved or source(s,p,path,revision)
    root=ws.root
    baseline=historical.baseline if historical else None
    doc=(text_document(path,w.read_manuscript_snapshot(root,path,historical.version_id,revision),None,False)
         if historical else ws.content(path))
    slot=chapter.storage_number;card=chapter.card
    if doc['etag']!=revision:raise ConsoleError('正文已经变化，请刷新后重试',409)
    state=baseline if historical else w.load_state(root)
    addresses=committed_addresses(ws,state['chapter-ledger.yaml']['entries'])
    if slot in addresses.values():raise ConsoleError('本章已提交，不覆盖历史 Final / Memory，请使用独立修订流程',409)
    if not identities.prefix_matches(chapter,addresses):
        raise ConsoleError('阅读顺序改变了已提交章节的先后，请先处理历史状态影响',409)
    n=identities.sequence(chapter,addresses)
    prior_chapter=state['current-story-state.yaml']['project']['current_chapter']
    if n != prior_chapter + 1:
        raise ConsoleError(f'请先完成第 {n - 1} 章的 State 提交。',409)
    base=w.digest(state)
    if stage=='memory':
        try:anchor=w.timestamp(story_time)
        except (ValueError,TypeError):raise ConsoleError('Memory 需要作者明确填写带时区的本章结束状态时间；不会从大纲猜测',409) from None
        prior=state['current-story-state.yaml']['project'].get('story_date')
        if prior and anchor<w.timestamp(prior):raise ConsoleError('结束状态时间不能早于当前基线；回忆事件另行标时',409)
    from model import MEMORY_KEYS,SCHEMAS
    body=normalized(doc);plan_path=chapter.plan_path if card else None
    packet,sources=w.checker_inputs(ws.root,plan_path,body,state)
    from app.chapter_identity import chapter_catalog
    input_scope={'plan_path':plan_path,'sources':sources,
                 'catalog':chapter_catalog(chapter, identities.volumes)}
    data={'project_id':p,'chapter':n,'chapter_id':chapter.chapter_id,'volume_id':chapter.volume_id,
          'display_number':chapter.display_number,'source_path':path,'source_revision':revision,
          'checker_view':packet,**input_scope}
    report_prefix=f'reviews/chapter-{slot}/'
    receipt_prefix=report_prefix+('history-'+historical.id+'-' if historical else '')
    final_path=receipt_prefix+'final.yaml'
    if stage!='final':
        try:
            final=w.y.read(ws.resolve(final_path,allow_reviews=True))
            w.verify_final(root,final,baseline=baseline)
        except (ValueError,KeyError,OSError,TypeError,IndexError) as error:
            raise ConsoleError('请先完成当前版本的语义 Final：'+str(error),409) from None
        if (final['body_path']!=path or final['body_sha256']!=revision or final['chapter']!=n
                or final.get('chapter_id',chapter.chapter_id)!=chapter.chapter_id):
            raise ConsoleError('Final witness 不是当前版本或阅读位置',409)
        data['final']=final
    methods=[];proof=[]
    for key in SKILLS[stage]:
        f=s.registry.engine/'.agents/skills'/key/'SKILL.md'
        if not f.is_file():raise ConsoleError('缺少已有项目 Skill：'+key,409)
        blob=f.read_bytes();text=blob.decode('utf-8-sig');methods.append(key+'\n'+text);proof.append({'id':key,'sha256':digest(blob),'delivered_characters':len(text)})
    reviewed_observations = None
    if writing_report:
        reviewed_observations = json.loads(ws.content(writing_report, allow_reviews=True)['content'])
        data['author_reviewed_observations'] = reviewed_observations
    if stage=='final':
        output=Finals;instructions='Perform the five actual semantic reviews of this exact complete BODY against the supplied Checker view. Review contract, continuity/knowledge/POV, character, scene/plot and style separately. Return precisely one result per kind. Missing essential evidence is INCONCLUSIVE, not PASS. MUST FIX blocks. Optional style preferences do not force rewriting. Report genuine findings and concrete checked rules; do not manufacture PASS. No manuscript revision.'
    elif stage=='memory':
        data['author_state_time']={'value':story_time,'basis':'EXPLICIT_AUTHOR_END_STATE_ANCHOR_NOT_INFERRED_FROM_OUTLINE'}
        output=create_model('MemoryCandidates',__base__=Strict,**{k:(list[Evidence],Field(default_factory=list,max_length=40)) for k in MEMORY_KEYS},operations=(list[Operation],Field(max_length=80)))
        data['state_schemas']=SCHEMAS['$defs'];data['memory_categories']=MEMORY_KEYS
        instructions='Use the actual Memory Keeper method to extract consequential, complete state changes from semantic Final BODY only. Plans, scenarios and discussion are not facts. Attributed claims and beliefs never grant objective truth. Every category entry and operation needs exact BODY evidence. Only actual changes. Empty categories are valid. Output all categories. Operations use existing state filenames, simple JSON pointers, exact before-values and after-values serialized as JSON strings. No whole-document replacement. Append lists at index equal to their length; never copy a whole timeline to append one event. All new events have stable IDs, chapter and explicit timezone story_time. Do not infer calendar dates from the outline. Use the explicit author_state_time as the author-confirmed end/as-of anchor, not a claim of exact event timing. Preserve uncertainty of intra-chapter event times. Conservative acquired/view times must not grant knowledge before it is established. Advance current-story-state.yaml /project/story_date to that anchor when needed. No invented future meeting dates. New knowledge needs introduced_chapter, acquired_chapter, source_event, story_time and synchronized character knowledge projection. Update item holder/inventory consistently, actual location and physical condition, relationship and source-visible writer_view entries; replace superseded current views without manufacturing historical facts. PUBLIC/CHARACTER views need known_by, since_chapter, story_time. Preserve old unrelated facts. Do not modify Canon, existing canonical_truth, revision or current_chapter. Use schema-complete records. Do not claim future meetings already occurred. You generate only a Proposed candidate; author approval and separate semantic Diff review are still required.'
        instructions += (
            ' Check every reference against the resulting State before returning. '
            'current-story-state.yaml /location/current, timeline event.location, character status.location '
            'and item.location are locations.yaml /locations record keys, never display names or descriptive text. '
            'Reuse the existing key for the same place. For a newly established place, add one schema-complete '
            'location record first and reuse its exact key in every reference. If a location is unestablished '
            'and the field is nullable, preserve the known value or null as supported by the BODY. '
            'Likewise use existing character IDs, item keys, fact keys and event IDs in reference fields. '
            'When someone newly learns an existing fact, append the source-backed acquisition to that fact '
            'and synchronize the character projection; preserve the fact key and established canonical_truth. '
            'Copy exact BODY punctuation in nested timeline event evidence as well as in operation evidence. '
            'Keep observations distinct from inferred results. Preserve existing viewer-specific entries '
            'when another character acquires their own view. '
            'For each consequential artifact handoff or observation, read the whole local sentence and '
            'adjacent dialogue before naming the performer, object, location, current holder and witnesses. '
            'An attempt, a look or an offer alone is not a successful handoff or proof of knowledge. '
            'Track consequential quoted claims as CLAIM, subjective beliefs as BELIEF, inference as '
            'INFERENCE, and unresolved identity, timing or ownership as PENDING. State why any ambiguous '
            'pronoun, attachment or speaker assignment is supported. Where evidence is insufficient, '
            'describe the uncertainty and leave the corresponding objective after-value unchanged. '
            'Use stable event and fact IDs and only give receipts to established witnesses. '
            'For observations include basis, interpretation and reason. For operations include the '
            'interpretation and reason that make the exact quote support the after-value.'
        )
    else:
        value=w.y.read(ws.resolve('state/proposed/'+proposal_id+'.yaml'))
        witness=value['final']
        if (witness['body_path']!=path or witness['body_sha256']!=revision
                or (historical and witness.get('version_id')!=historical.version_id)):
            raise ConsoleError('候选的 Final 对应另一份正文',409)
        try:
            candidate_state=w.candidate(root,value,baseline=baseline)['current-story-state.yaml']
        except (ValueError,KeyError,IndexError,TypeError) as error:
            raise ConsoleError('候选的结构校验未通过：'+str(error)[:550],409,
                               code='STATE_CANDIDATE_NEEDS_CORRECTION') from None
        data['proposal']=value
        data['operation_targets']=[o['file']+o['pointer'] for o in value['extraction']['operations']]
        data['engine_managed_after_values']={
            'current-story-state.yaml/project/current_chapter':candidate_state['project']['current_chapter'],
            'current-story-state.yaml/revision':candidate_state['revision'],
        }
        instructions='Perform actual SEMANTIC_DIFF_REVIEW: compare every operation and all extraction categories with exact Final BODY, current State and character knowledge receipts. Check completeness of consequential changes, actual occurrence versus claim, plan or inference, synchronization, times and sources, inventory/holder consistency, preserving existing facts and Writer views. verified_operations must copy the exact supplied operation_targets strings, in original order, after actual review. No inserted spaces or separators. A character utterance alone does not require promotion to true character knowledge; preserve source UNKNOWN when acquisition is not established, while checking the claim and observable action are recorded. Preserve established injuries unless positive healing evidence replaces them. PASS only if every operation is correct and extraction_complete is true. Report missing or unsupported changes instead of approving automatically. Do not change the proposal or weaken rules.'
        instructions += (
            ' The State in checker_view is the pre-commit baseline. The engine advances current_chapter '
            'and revision itself to engine_managed_after_values; the proposed operations must leave them alone. '
            ' Interpret proposal.author_state_time as the author-confirmed chapter end. '
            'When the BODY leaves the exact time unknown, a story_time equal to this anchor can record '
            'a conservative latest-known time. For timeline events, the summary must preserve that uncertainty. '
            'For acquisitions and writer views, the anchor gates access at chapter end. Check that '
            'each acquisition is supported by the BODY and its source event, that no view is granted too '
            'early, and that summaries do not assert exact timing without evidence. '
            'Sharing the anchor is valid when these conditions are met. '
            'Check the BODY independently before reading the proposed interpretation. Compare the actor, '
            'actual affected artifact, final holder, time certainty and witnesses for each consequential '
            'transfer, claim, observation, refusal and reveal. Check the exact nearby subject and '
            'possessor. A quotation can be verbatim and still fail to support the proposed after-value. '
            'Identify each consequential omitted change by quoting the nearest exact BODY sentence. '
            'Use MUST FIX for incorrect introduced truth, wrong attribution, leaked knowledge, '
            'or an omitted consequential change needed by later chapters. '
            'The author can correct candidates without changing this manuscript. An author correction '
            'does not waive independent evidence or completeness checks.'
        )
        output=DiffReview
    model_data, evidence_refs = scoped_checker_input(s.registry.engine,ws,identities,data)
    if stage=='validate':
        # The supplied proposal already contains its exact Final witness.
        model_data.pop('final',None)
    model_input = compact(model_data)
    coverage = model_data['checker_coverage']
    prompt=(
        'Use only supplied project data and method source text. No tools, filesystem access, shell, '
        'scripts, network, subagents or State commits. Return schema JSON in Chinese. '
        'checker_view.writer_output is the full normalized BODY of the selected saved chapter at '
        'source_revision. It is the manuscript to review, including for historical revisions. '
        'The application checks the original byte hash separately. '
        'Use checker_coverage to report what was reviewed. The task covers the current chapter '
        'and selected prior evidence. Omitted history is neither disproved nor reviewed. '
        'When mode is SCOPED_STATE, timeline events keep original_indices in checker_coverage. '
        'Use actual_length for timeline appends and original indices for updates. '
        'The selected ledger entries identify prior versions; prior_chapter_count gives the actual count. '
        'For missing necessary evidence, return INCONCLUSIVE and identify the relevant record or chapter. '
        + instructions +
        ' Every finding evidence must be an exact contiguous quote with no ellipsis or paraphrase. '
        'Use source BODY for checker_view.writer_output quotations, INPUT for supplied State, Canon '
        'or plan quotations. Empty evidence is allowed only for an unanchored suggestion, never a '
        'factual conflict.\nMETHODS:\n'+'\n\n'.join(methods)+'\nINPUT:\n'+model_input
    )
    if len(prompt)>160000:
        raise ConsoleError('当前正文和所需审查证据超过输入上限，请缩小本次审查范围。',413,
                           code='CHECKER_SCOPE_TOO_LARGE',params={'characters':len(prompt),'limit':160000,
                           'prior_chapters':[row['chapter'] for row in model_data['prior_manuscript_evidence']]})
    archived = None
    if stage=='final':
        # The replay baseline remains complete, separate from the model projection.
        data['model_scope']={'coverage':coverage,'prior_manuscript_evidence':model_data['prior_manuscript_evidence'],
                             'input_sha256':digest(model_input.encode('utf-8')),'prompt_characters':len(prompt)}
        archived=compact(data).encode('utf-8')
        if len(archived)>w.MAX_CHECKER_ARCHIVE_BYTES:
            raise ConsoleError('完整历史基线超出可校验归档容量，未发送审查。',413,
                               code='CHECKER_ARCHIVE_TOO_LARGE')
    a=adapter(s.center,p,'fact_extract',prompt,role='CHECKER',controls=controls)
    def complete(raw):
        result=output.model_validate_json(raw).model_dump()
        ai={**metadata(a),'state_stage':stage}
        guard=write_guard(s.registry.engine) if historical else nullcontext()
        with guard,s.tools.lock,s.lock,ws._save_lock:
            current=s.tools.planning.identities(p)
            ref=current.resolve(chapter_id=chapter.chapter_id)
            if historical:
                historical.assert_current()
                w.read_manuscript_snapshot(root,path,historical.version_id,revision)
            elif (ws.content(path)['etag']!=revision or w.digest(w.load_state(root))!=base
                  or current.resolve(chapter_id=chapter.chapter_id,path=path)!=ref):
                raise ConsoleError('正文、章节身份或 State 在任务期间变化，结果未写入，请重新核对',409)
            if (w.changed_review_sources(root,input_scope)
                    or ref.public()!=chapter.public() or not current.prefix_matches(ref,addresses)):
                raise ConsoleError('正文、设定、章节身份或 State 在任务期间变化，结果未写入，请重新核对',409)
            for evidence_ref in evidence_refs:
                w.read_manuscript_snapshot(root,evidence_ref['source_path'],
                                           evidence_ref['version_id'],evidence_ref['body_sha256'])
            def done(data):
                if historical:
                    historical.on_result(data)
                return data

            reviewer='MODEL '+str(ai.get('backend','UNKNOWN'))+' / '+str(ai.get('observed_model') or 'UNREPORTED')
            if stage=='final':
                write(ws.resolve(receipt_prefix+'semantic-final-candidates.json',allow_reviews=True),{'result':result,'chapter_id':chapter.chapter_id,'source_revision':revision,'skill_proof':proof,'ai_metadata':ai,'at':now(),'status':'UNVERIFIED_UNTIL_EVIDENCE_CHECK'})
                if {r['kind'] for r in result['reviews']}!=set(w.REVIEW_KINDS):raise ConsoleError('未完整返回五类语义审查',422)
                reviews={};passed=True
                folder=report_prefix+'final-versions/'+uuid4().hex
                for r in result['reviews']:
                    valid=r['result']=='PASS' and not any(f['priority']=='MUST FIX' for f in r['findings']);passed=passed and valid
                    for f in r['findings']:
                        evidence_source=body if f['source']=='BODY' else model_input
                        if f['evidence'] and f['evidence'] not in evidence_source:raise ConsoleError('语义审查引用不存在的正文，结果未确认',422)
                    rel=f'{folder}/{r["kind"]}.yaml';reviews[r['kind']]=rel
                    w.y.write(ws.resolve(rel,allow_reviews=True),{**r,'result':'PASS' if valid else r['result'] if r['result']!='PASS' else 'FAIL','coverage':'SEMANTIC_REVIEW','reviewer':reviewer,'body_sha256':revision,'reviewed_rules':r['reviewed_rules'],'findings_resolved':valid,'skill_proof':proof,'ai_metadata':ai})
                if not passed:
                    if historical:
                        done({'stage':stage,'result':'FAIL','findings':[
                            {'kind':review['kind'],**finding}
                            for review in result['reviews'] for finding in review['findings']]})
                    raise ConsoleError('语义 Final 未通过；已保存实际分级报告，请先处理阻塞项',409)
                archived_body=({'id':historical.version_id,'sha256':revision} if historical else
                               checkpoint(root,path,'SEMANTIC_FINAL','正文通过五类语义审查'))
                if not archived_body or archived_body['sha256']!=revision:
                    raise ConsoleError('正文已变化，无法固定审查对应的版本',409)
                snapshot_path=f'{folder}/checker.json'
                snapshot=ws.resolve(snapshot_path,allow_reviews=True)
                write_bytes(snapshot,archived)
                inputs={**input_scope,'snapshot_path':snapshot_path,'snapshot_sha256':digest(archived),
                        'state_revision':state['current-story-state.yaml']['revision'],'prior_chapter':prior_chapter}
                witness=w.final_witness(root,path,n,reviews,chapter_id=chapter.chapter_id,
                                        version_id=archived_body['id'],inputs=inputs,baseline=baseline,
                                        archived_sha256=revision if historical else None)
                w.y.write(ws.resolve(final_path,allow_reviews=True),witness)
                return done({'stage':stage,'result':'PASS','witness':final_path,
                             'version_id':archived_body['id'],'skill_proof':proof,
                             'checker_coverage':coverage,'ai_metadata':ai})
            if stage=='memory':
                def decode(value):
                    try:return json.loads(value,parse_constant=lambda x:(_ for _ in ()).throw(ValueError('non-finite JSON')))
                    except (ValueError,TypeError):raise ConsoleError('Memory 候选包含无效 JSON 值，未生成 Diff',422) from None
                id=f'chapter-{slot}-'+uuid4().hex[:12]
                write(ws.resolve(f'reviews/chapter-{slot}/memory-candidate-{id}.json',allow_reviews=True),
                      {'result':result,'chapter_id':chapter.chapter_id,'source_revision':revision,
                       'skill_proof':proof,'ai_metadata':ai,'at':now()})
                observations={key:[{k:v for k,v in row.items() if v is not None} for row in result[key]]
                              for key in MEMORY_KEYS}
                observations['operations']=[
                    {**{k:o[k] for k in ('file','pointer','evidence','interpretation','reason') if o[k] is not None},
                     'before':decode(o['before_json']),'after':decode(o['after_json'])}
                    for o in result['operations']]
                extraction=w.extract(root,final,observations,baseline=baseline)
                v=w.propose(root,final,extraction,id,baseline=baseline)
                v['author_state_time']={'value':story_time,'basis':'EXPLICIT_AUTHOR_END_STATE_ANCHOR','source_revision':revision}
                if historical:
                    v['history_id']=historical.id
                if reviewed_observations:
                    v['observation_report_id'] = reviewed_observations['report_id']
                w.y.write(ws.resolve('state/proposed/'+id+'.yaml'),v)
                w.y.write(ws.resolve(f'reviews/chapter-{slot}/memory-{id}.yaml',allow_reviews=True),{**extraction,'chapter_id':chapter.chapter_id,'skill_proof':proof,'ai_metadata':ai})
                try:
                    w.candidate(root,v,baseline=baseline)
                except (ValueError,KeyError,IndexError,TypeError) as error:
                    message='已保留 Memory / Proposed，但结构校验未通过：'+str(error)[:520]
                    done({'stage':stage,'result':'NEEDS_CORRECTION','proposal_id':id,'findings':[
                        {'kind':'structure','source':'INPUT','priority':'MUST FIX','message':message,'evidence':''}]})
                    raise ConsoleError(message,409,code='STATE_CANDIDATE_NEEDS_CORRECTION',
                                       params={'proposal_id':id}) from None
                return done({'stage':stage,'result':'PROPOSED','proposal_id':id,'operations':len(observations['operations']),'skill_proof':proof,'ai_metadata':ai,'state_commit_required':True})
            if w.digest(w.y.read(ws.resolve('state/proposed/'+proposal_id+'.yaml')))!=w.digest(value):raise ConsoleError('Proposed 在审查期间变化，未确认旧版本',409)
            targets=[o['file']+o['pointer'] for o in value['extraction']['operations']]
            input_text=model_input
            invalid_quote=any(f['evidence'] and f['evidence'] not in (body if f['source']=='BODY' else input_text)
                              for f in result['findings'])
            ok=(result['result']=='PASS' and result['extraction_complete']
                and result['verified_operations']==targets
                and not any(f['priority']=='MUST FIX' for f in result['findings']) and not invalid_quote)
            rel='state/proposed/'+proposal_id+'.review.yaml'
            w.y.write(ws.resolve(rel),{**result,'result':'PASS' if ok else 'FAIL','coverage':'SEMANTIC_DIFF_REVIEW','reviewer':reviewer,'proposal_sha256':w.digest(value),'skill_proof':proof,'ai_metadata':ai})
            if not ok:
                if historical:
                    done({'stage':stage,'result':'FAIL','findings':[
                        {'kind':'diff',**finding} for finding in result['findings']
                        if not finding['evidence'] or finding['evidence'] in (body if finding['source']=='BODY' else input_text)]})
                raise ConsoleError('语义 Diff 审查未通过；保留候选与实际报告，未提交状态',409)
            receipt=w.validate_proposal(root,value,baseline=baseline)
            return done({'stage':stage,'result':receipt['result'],'proposal_id':proposal_id,'skill_proof':proof,'ai_metadata':ai})
    request=TaskRequest(type={'final':'final_check','memory':'memory_extract','validate':'state_validate'}[stage],chapter=slot,
                        chapter_id=chapter.chapter_id,options=TaskOptions(read_only=True,resume=False,timeout_seconds=600,ai_controls=controls))
    scope=('history-'+historical.id+'-' if historical else 'state-')+str(slot)+'-'+stage
    task=s.manager(p).prepared(request,prompt,True,scope,schema(output),complete,
                               adapter=a,ai_task='fact_extract',application_actions=True,target=path)
    task.private_text=True
    return task
