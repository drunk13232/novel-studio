"""Thin author UI bridge to the existing semantic Final / Memory Keeper / State engine.

No alternative state store, automatic fact mapping or model-authored commit. The
last step executes the reviewed, hash-bound proposal locally after a separate
explicit author confirmation; all original workflow gates are revalidated.
"""
import re
from typing import Literal
from pydantic import Field, JsonValue
from app.ai.controls import RequestControls
from app.chapter_identity import committed_addresses,committed_proposal
from app.errors import ConsoleError
from app.formal_manuscript import FormalManuscripts
from app.library.storage import write,now
from app.tasks.router import core_workflow
from .writing import Strict

class Source(Strict):
    path:str=Field(min_length=1,max_length=300)
    revision:str=Field(pattern=r'^[0-9a-f]{64}$')
class Stage(Source):
    story_time:str=Field(default='',max_length=80)
    stage:str=Field(pattern=r'^(final|memory|validate)$')
    proposal_id:str|None=Field(default=None,pattern=r'^[A-Za-z0-9_-]{1,100}$')
    ai_controls:RequestControls|None=None
class Commit(Source):
    proposal_id:str=Field(pattern=r'^[A-Za-z0-9_-]{1,100}$')
    proposal_sha256:str=Field(pattern=r'^[0-9a-f]{64}$')
    base_sha256:str=Field(pattern=r'^[0-9a-f]{64}$')
    confirm:bool=False


class CorrectedOperation(Strict):
    file:str=Field(min_length=1,max_length=200)
    pointer:str=Field(min_length=1,max_length=300)
    before:JsonValue
    after:JsonValue
    evidence:str=Field(min_length=1,max_length=1600)
    interpretation:str|None=Field(default=None,max_length=1200)
    reason:str|None=Field(default=None,max_length=1200)


class CorrectedObservation(Strict):
    text:str=Field(min_length=1,max_length=1200)
    evidence:str=Field(min_length=1,max_length=1600)
    basis:Literal['EXPLICIT','CLAIM','BELIEF','INFERENCE','PENDING']|None=None
    interpretation:str|None=Field(default=None,max_length=1200)
    reason:str|None=Field(default=None,max_length=1200)


class Correction(Source):
    proposal_id:str=Field(pattern=r'^[A-Za-z0-9_-]{1,100}$')
    proposal_sha256:str=Field(pattern=r'^[0-9a-f]{64}$')
    reason:str=Field(min_length=1,max_length=1600)
    operations:list[CorrectedOperation]=Field(max_length=80)
    observations:dict[str,list[CorrectedObservation]]|None=None

def source(s,p,path,revision,*,allow_single=False):
    ws=s.tools.writable(p)
    identities=None if path.startswith('chapters/story/') else s.tools.planning.identities(p)
    chapter=identities.resolve(path=path) if identities else None
    doc=ws.content(path) if chapter else s.tools.doc(p,path)
    if doc['etag']!=revision:raise ConsoleError('正文已变化，请保存并重新核对状态闭环',409)
    if not chapter and not allow_single:raise ConsoleError('正式状态闭环需要有章号的章节；单篇仍可保存事实候选',409)
    return ws,chapter,core_workflow(s.registry.engine),identities

def proposal(s,p,path,revision,id,*,resolved=None):
    ws,chapter,w,identities=resolved or source(s,p,path,revision)
    entries=w.load_state(ws.root)['chapter-ledger.yaml']['entries']
    addresses=committed_addresses(ws,entries)
    n=identities.sequence(chapter,addresses)
    if chapter.storage_number not in addresses.values() and not identities.prefix_matches(chapter,addresses):
        raise ConsoleError('阅读顺序改变了已提交章节的先后，请先处理历史状态影响',409)
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',id or ''):raise ConsoleError('请选择本章的 Proposed Diff',422)
    try:value=w.y.read(ws.resolve('state/proposed/'+id+'.yaml'))
    except (OSError,ValueError):raise ConsoleError('Proposed Diff 不存在或文件无效，请重新选择候选',409) from None
    final=value.get('final',{})
    if (value.get('proposal_id')!=id or final.get('chapter')!=n or final.get('body_path')!=path
            or final.get('body_sha256')!=revision or final.get('chapter_id',chapter.chapter_id)!=chapter.chapter_id):
        raise ConsoleError('Proposed Diff 与当前章节正文不匹配',409)
    return ws,chapter,w,value

def read_validation_receipt(ws,w,proposal_id):
    try:
        return w.y.read(ws.resolve('state/proposed/'+proposal_id+'.validation.yaml'))
    except FileNotFoundError:
        raise ValueError('尚未生成状态 Diff 校验凭证，请先校验状态 Diff。') from None

def proposal_index(s,p,ws,w):
    """Derived in-memory metadata only; the commit path always re-reads and validates."""
    with s.lock:
        caches=getattr(s,'_state_proposal_index',{})
        key=str(ws.root.resolve());old=caches.get(key,{});current={}
        for f in (ws.root/'state/proposed').glob('*.yaml'):
            if f.name.endswith(('.review.yaml','.validation.yaml')):continue
            try:
                f=ws.resolve('state/proposed/'+f.name)
                stat=f.stat();stamp=(stat.st_mtime_ns,stat.st_size)
                cached=old.get(f.name)
                if cached and cached[0]==stamp:meta=cached[1]
                else:
                    v=w.y.read(f);final=v.get('final',{}) if isinstance(v,dict) else {}
                    id=v.get('proposal_id','') if isinstance(v,dict) else ''
                    meta=None
                    if isinstance(final,dict) and isinstance(id,str) and re.fullmatch(r'[A-Za-z0-9_-]{1,100}',id) and f.stem==id and v.get('project_id',p)==p:
                        meta={'id':id,'chapter':final.get('chapter'),'path':final.get('body_path'),'sha':w.digest(v),
                              'source_revision':final.get('body_sha256'),'observation_report_id':v.get('observation_report_id'),
                              'history_id':v.get('history_id'),
                              'corrects':(v.get('author_correction') or {}).get('parent_proposal_sha256')}
                current[f.name]=(stamp,meta)
            except (ValueError,OSError,KeyError,TypeError):continue
        caches.pop(key,None);caches[key]=current
        while len(caches)>4:caches.pop(next(iter(caches)))
        s._state_proposal_index=caches
        return [v for _,v in current.values() if v]


def proposal_details(ws,w,value):
    from model import MEMORY_KEYS
    extraction=value.get('extraction') or {}
    result={'operations':extraction.get('operations',[]),
            'observations':{key:extraction.get(key,[]) for key in MEMORY_KEYS},
            'author_correction':value.get('author_correction')}
    file=ws.resolve('state/proposed/'+value['proposal_id']+'.review.yaml')
    if file.is_file():
        try:
            review=w.y.read(file)
            if review.get('proposal_sha256')==w.digest(value):
                result['review']={key:review.get(key) for key in ('result','findings')}
        except (OSError,ValueError,TypeError,AttributeError):
            pass
    return result


def corrected_proposal(ws,chapter,w,parent,request,*,baseline=None):
    """Create a candidate revision against the same frozen body, State and Final."""
    from model import MEMORY_KEYS
    actual=w.digest(parent)
    final=parent['final']
    if (parent['proposal_id']!=request.proposal_id or actual!=request.proposal_sha256
            or final['body_path']!=request.path or final['body_sha256']!=request.revision
            or final.get('chapter_id',chapter.chapter_id)!=chapter.chapter_id):
        raise ConsoleError('候选或正文已变化，请刷新后重新核对',409)
    reason=request.reason.strip()
    if not reason:
        raise ConsoleError('请填写纠正理由',422)
    observations={key:parent['extraction'][key] for key in MEMORY_KEYS}
    if request.observations is not None:
        if set(request.observations)!=set(MEMORY_KEYS) or any(len(rows)>40 for rows in request.observations.values()):
            raise ConsoleError('请保留全部事实分类，每类最多 40 项',422)
        observations={key:[row.model_dump(exclude_none=True) for row in rows]
                      for key,rows in request.observations.items()}
    observations['operations']=[
        row.model_dump(exclude_none=True)|{'before':row.before,'after':row.after}
        for row in request.operations
    ]
    state=baseline if baseline is not None else w.load_state(ws.root)
    if w.digest(state)!=parent['base_sha256']:
        raise ConsoleError('候选的正式 State 基线已变化，请重新审查',409)
    try:
        w.verify_final(ws.root,final,baseline=baseline)
    except (OSError,ValueError,TypeError,KeyError,IndexError) as error:
        raise ConsoleError('候选的 Final 已失效：'+str(error)[:380],409) from None
    try:
        extraction=w.extract(ws.root,final,observations,baseline=baseline)
        source={'parent_proposal_id':parent['proposal_id'],'parent_proposal_sha256':actual,'reason':reason}
        id=f"chapter-{chapter.storage_number}-author-{w.digest([source,extraction])[:24]}"
        value={**parent,'proposal_id':id,'extraction':extraction,'author_correction':source}
        w.candidate(ws.root,value,baseline=baseline)
    except (OSError,ValueError,TypeError,KeyError,IndexError) as error:
        raise ConsoleError('纠正未保存，请检查原句和候选变更：'+str(error)[:520],422) from None
    file=ws.resolve('state/proposed/'+id+'.yaml')
    if file.is_file():
        if w.y.read(file)!=value:
            raise ConsoleError('纠正候选的版本不一致，请刷新',409)
    else:
        w.y.write(file,value)
    return {'proposal_id':id,'proposal_sha256':w.digest(value)}


def correct(s,p,request):
    ws=s.tools.writable(p)
    with s.tools.lock,s.lock,ws._save_lock:
        ws,chapter,w,parent=proposal(s,p,request.path,request.revision,request.proposal_id)
        if parent.get('history_id'):
            raise ConsoleError('请在对应的历史修订工作内纠正候选',409)
        return corrected_proposal(ws,chapter,w,parent,request)

def saved_final(ws,w,chapter,committed):
    if not committed:
        file=ws.resolve(f'reviews/chapter-{chapter.storage_number}/final.yaml',allow_reviews=True)
        return w.y.read(file) if file.is_file() else None
    proposal=committed_proposal(ws,committed)
    if not proposal:
        if committed.get('publication'):
            raise ValueError('正式提交所绑定的 Proposed Diff 缺失或校验失败')
        return None
    witness=proposal['final']
    publication=committed.get('publication')
    if publication and (publication['final_sha256']!=w.digest(witness)
                        or publication['base_sha256']!=proposal['base_sha256']
                        or publication['version_id']!=witness.get('version_id')
                        or publication['source_path']!=witness['body_path']):
        raise ValueError('历史 Final 与正式台账不一致')
    return witness


def final_status(ws,w,chapter,n,path,revision,committed):
    final={'present':False,'valid':False,'historical_status':'UNKNOWN' if committed else 'UNCOMMITTED',
           'current_status':'UNKNOWN','changed_sources':[]}
    if not chapter:
        return final
    try:
        witness=saved_final(ws,w,chapter,committed)
        if not witness:
            return final
        final.update(present=True,body_path=witness['body_path'],body_sha256=witness['body_sha256'],
                     version_id=witness.get('version_id'))
        if witness['chapter']!=n or witness.get('chapter_id',chapter.chapter_id)!=chapter.chapter_id:
            raise ValueError('Final witness 不是当前章节或阅读位置')
        if committed:
            w.verify_final(ws.root,witness,historical=True)
            final['historical_status']='VERIFIED'
        if witness['body_path']!=path or witness['body_sha256']!=revision:
            final.update(current_status='BODY_CHANGED',reason='Final 对应另一个正文版本')
            return final
        if witness.get('inputs') is not None:
            changed=w.changed_review_sources(ws.root,witness['inputs'])
            if changed:
                final.update(current_status='REVIEW_REQUIRED',changed_sources=changed,reason='本次审查使用的设定或章纲已更新')
                return final
        if not committed:
            w.verify_final(ws.root,witness)
        final.update(valid=True,current_status='UNKNOWN' if committed and not witness.get('inputs') else 'CURRENT')
    except (ConsoleError,ValueError,KeyError,OSError,TypeError,IndexError) as error:
        final.update(current_status='INVALID',reason=str(error)[:400])
        if committed and final['historical_status']!='VERIFIED':
            final['historical_status']='DAMAGED'
    return final


def read_final_evidence(s,p,path,revision):
    ws,chapter,w,identities=source(s,p,path,revision)
    entries=w.load_state(ws.root)['chapter-ledger.yaml']['entries']
    committed=FormalManuscripts(ws,s.registry.engine,entries).entry(chapter)
    sequence=identities.sequence(chapter,committed_addresses(ws,entries))
    try:
        witness=saved_final(ws,w,chapter,committed)
        if witness is None:
            raise ConsoleError('当前章节没有可读取的 Final 回执',404)
        if witness['chapter']!=sequence or witness.get('chapter_id',chapter.chapter_id)!=chapter.chapter_id:
            raise ValueError('Final 回执与章节身份不匹配')
        archive=w.verify_final(ws.root,witness,historical=True)
    except (ValueError,KeyError,OSError,TypeError,IndexError) as error:
        raise ConsoleError('Final 历史凭证校验失败：'+str(error)[:300],409) from error
    current=final_status(ws,w,chapter,sequence,path,revision,committed)
    return {'project_id':p,'chapter_id':chapter.chapter_id,
            'historical':{'witness':witness,**archive,
                          'context_coverage':'RECORDED' if archive['checker_input'] is not None else 'UNKNOWN'},
            'current':current}


def status(s,p,path,revision,page=0,page_size=20,filter='all',snapshot='',report_id=''):
    if filter not in {'all','pending','committed'} or not 0<=page<=100000 or not 1<=page_size<=50:raise ConsoleError('候选分页参数无效',422)
    ws,chapter,w,identities=source(s,p,path,revision,allow_single=True)
    try:
        state=w.load_state(ws.root)
    except ValueError as error:
        if (ws.root/'state/.commit.lock').exists() or (ws.root/'state/proposed/transaction.json').exists():
            raise ConsoleError('有未完成的 State 事务。请先核对并恢复事务。',409,code='STATE_TRANSACTION_PENDING') from error
        raise
    entries=state['chapter-ledger.yaml']['entries'];rows=[]
    addresses=committed_addresses(ws,entries)
    slot=chapter.storage_number if chapter else 0
    n=identities.sequence(chapter,addresses) if chapter else 0
    manuscripts=FormalManuscripts(ws,s.registry.engine,entries)
    committed_entry=manuscripts.entry(chapter) if chapter else None
    already_committed=committed_entry is not None
    formal=manuscripts.resolve(chapter) if chapter else None
    final=final_status(ws,w,chapter,n,path,revision,committed_entry)
    committed_by={(e['proposal_id'],e['proposal_sha256']):e for e in entries}
    candidates=[]
    proposals=proposal_index(s,p,ws,w)
    corrected={meta['corrects'] for meta in proposals if meta['path']==path and not meta['history_id']}
    history_id=None
    for meta in proposals:
        if not chapter or meta['path']!=path:continue
        committed=committed_by.get((meta['id'],meta['sha']))
        if meta.get('history_id'):
            if not committed:
                continue
            if committed==committed_entry and meta['source_revision']==revision:
                history_id=meta['history_id']
        if filter=='pending' and committed or filter=='committed' and not committed:continue
        candidates.append({**meta,'committed':committed})
    candidates.sort(key=lambda r:r['id'])
    if report_id and not snapshot:
        index = next((i for i, row in enumerate(candidates) if row['observation_report_id'] == report_id), None)
        if index is not None:
            page = index // page_size
    token=w.digest([(r['id'],r['sha'],bool(r['committed'])) for r in candidates])
    if snapshot and snapshot!=token:raise ConsoleError('候选列表已变化，请刷新后重新分页',409)
    total=len(candidates)
    for meta in candidates[page*page_size:(page+1)*page_size]:
        id=meta['id'];sha=meta['sha'];committed=meta['committed']
        v=w.y.read(ws.resolve('state/proposed/'+id+'.yaml'))
        if w.digest(v)!=sha:raise ConsoleError('候选已变化，请刷新列表',409)
        row={'id':id,'proposal_sha256':sha,'base_sha256':v.get('base_sha256'),**proposal_details(ws,w,v),'committed':committed,'valid':False,'source_current':v['final'].get('body_sha256')==revision,'author_state_time':v.get('author_state_time'),'observation_report_id':meta['observation_report_id'],'superseded':sha in corrected}
        if row['superseded'] and not committed:
            row['reason']='作者已经保存了较新的纠正候选'
        elif not committed:
            try:
                if meta['chapter']!=n or not identities.prefix_matches(chapter,addresses):
                    raise ValueError('阅读顺序或其状态前序变化，请重新发起正式审查')
                updated=w.candidate(ws.root,v)
                receipt=read_validation_receipt(ws,w,id)
                if receipt!=w.validation_receipt(ws.root,v,updated):raise ValueError('Validation receipt 缺失或过期')
                row['valid']=True
            except (ValueError,KeyError,OSError,TypeError,IndexError) as e:row['reason']=str(e)[:400]
        rows.append(row)
    reports = s.fact_reports(p, path)
    recent = reports[:30]
    if report_id and not any(r['id'] == report_id for r in recent):
        recent.extend(r for r in reports[30:] if r['id'] == report_id)
    report_options = [
        {'id': r['id'], 'created_at': r['created_at'], 'status': r['status'],
         'source_current': r['source_revision'] == revision,
         'source': (r.get('origin') or {}).get('source', 'NOVEL_STUDIO'),
         'count': len(r['facts'])}
        for r in recent
    ]
    manuscript_status='DRAFT'
    if already_committed and formal:
        manuscript_status=('STATE_CONFLICT' if formal['source']=='STATE_CONFLICT' else
                           'FORMAL' if formal['source_path']==path and formal.get('body_sha256')==revision else 'REVISION')
    elif any(row['valid'] and not row['committed'] for row in rows):
        manuscript_status='READY_TO_COMMIT'
    elif final['valid']:
        manuscript_status='REVIEWED'
    return {'project_id':p,'path':path,'revision':revision,'chapter':n,
            'chapter_id':chapter.chapter_id if chapter else None,'storage_number':slot,
            'formal_version':formal,'manuscript_status':manuscript_status,'history_id':history_id,
            'display_number':chapter.display_number if chapter else 0,'chapter_committed':already_committed,
            'current_chapter':state['current-story-state.yaml']['project']['current_chapter'],'current_story_time':state['current-story-state.yaml']['project'].get('story_date'),'final':final,'proposals':rows,'fact_reports':report_options,'pagination':{'page':page,'page_size':page_size,'total':total,'has_more':(page+1)*page_size<total,'filter':filter,'snapshot':token},'state_sha256':w.digest(state),'semantic_review_required':True,'tasks':[t.public() for t in list(s.manager(p).tasks.values()) if t.request.chapter==slot and t.request.type in {'final_check','memory_extract','state_validate'} and t.target == path and not t.scope.startswith('history-')][-8:]}

def start(s,p,b):
    resolved=source(s,p,b.path,b.revision)
    if b.stage=='validate':
        proposal(s,p,b.path,b.revision,b.proposal_id,resolved=resolved)
    from .state_tasks import prepare
    return prepare(s,p,b.path,b.revision,b.stage,b.proposal_id,story_time=b.story_time,
                   controls=b.ai_controls,resolved=resolved).public()


def commit(s,p,b):
    if not b.confirm:raise ConsoleError('State Commit 必须独立、明确确认当前 Diff',409)
    ws=s.tools.writable(p)
    with s.tools.lock,s.lock,ws._save_lock:
        ws,chapter,w,v=proposal(s,p,b.path,b.revision,b.proposal_id)
        if w.digest(v)!=b.proposal_sha256 or v['base_sha256']!=b.base_sha256:raise ConsoleError('确认对象已变化，请重新查看 Diff',409)
        if any(meta['corrects']==b.proposal_sha256 and not meta['history_id']
               for meta in proposal_index(s,p,ws,w)):
            raise ConsoleError('作者已纠正此候选，请审核最新候选后提交',409)
        try:
            receipt=read_validation_receipt(ws,w,b.proposal_id)
            result=w.commit(ws.root,v,receipt)
        except (ValueError,KeyError,OSError,TypeError,IndexError) as e:raise ConsoleError('State Commit 未执行或已回滚：'+str(e),409) from None
        acknowledgement=ws.resolve(f'reviews/chapter-{chapter.storage_number}/author-state-commit-{b.proposal_id}.json',allow_reviews=True)
        if not acknowledgement.is_file():
            try:
                write(acknowledgement,{'at':now(),'project_id':p,'chapter':v['final']['chapter'],'chapter_id':chapter.chapter_id,'storage_number':chapter.storage_number,'proposal_id':b.proposal_id,'proposal_sha256':b.proposal_sha256,'base_sha256':b.base_sha256,'confirmation':'EXPLICIT_AUTHOR_CONFIRMATION','result':result})
            except OSError:
                result={**result,'receipt_warning':'State 台账已提交，补充确认文件写入失败，可重试补记'}
        return {**result,'workflow':status(s,p,b.path,b.revision)}

def install_routes(router,s):
    @router.get('/state-workflow')
    def get(p:str,path:str,revision:str,page:int=0,page_size:int=20,filter:str='all',snapshot:str='',report_id:str=''):return status(s,p,path,revision,page,page_size,filter,snapshot,report_id)
    @router.get('/state-workflow/final-evidence')
    def get_final_evidence(p:str,path:str,revision:str):return read_final_evidence(s,p,path,revision)
    @router.post('/state-workflow/stage')
    async def stage(p:str,b:Stage):return start(s,p,b)
    @router.post('/state-workflow/commit')
    def confirm_commit(p:str,b:Commit):return commit(s,p,b)
    @router.post('/state-workflow/correction')
    def revise_proposal(p:str,b:Correction):return correct(s,p,b)
    from .historical_revision import install_history_routes
    install_history_routes(router,s)
