"""WorkBuddy tool contract. Only selection requests accept a project ID."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from app.creative.writing import Fact

CALL_PATH = '/api/workbuddy/call'
EDITOR_PATH = '/api/studio/workbuddy/editor'
CONNECTION_FILE = 'workbuddy-connection.json'
TARGET_TTL = 30 * 60
MAX_CALL_BYTES = 262144

Token = Annotated[str, Field(pattern=r'^[a-f0-9]{32}$')]
Project = Annotated[str, Field(pattern=r'^novel_[a-f0-9]{32}$')]
Revision = Annotated[str, Field(pattern=r'^[a-f0-9]{64}$')]
Chapter = Annotated[int, Field(ge=0, le=99999)]
Offset = Annotated[int, Field(ge=0, le=5_000_000)]
Limit = Annotated[int, Field(ge=1, le=12000)]


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Connect(Input):
    project: Project
    authorize: bool = False


class EditorState(Input):
    path: str = Field(max_length=240)
    revision: Revision
    dirty: bool
    saving: bool
    start: Offset
    end: Offset


class EditorReply(Input):
    editor: Token
    request: Token
    context: EditorState | None = None


class ReadChapter(Input):
    chapter: Chapter | None = None
    chapter_id: str | None = Field(default=None,pattern=r'^(?:chapter_[0-9a-f]{32}|manual_[0-9a-f]{24})$')
    target: Token | None = None
    offset: Offset = 0
    limit: Limit = 8000


class Evidence(Input):
    query: str = Field(min_length=1, max_length=120)
    character: str = Field(default='', max_length=100)
    target: Token | None = None


class Proposal(Input):
    target: Token
    replacement: str = Field(max_length=32000)
    note: str = Field(default='', max_length=1000)
    mode: Literal['replace', 'append'] = 'replace'


class ReadDraft(Input):
    id: Token
    offset: Offset = 0
    limit: Limit = 8000


class ListDrafts(Input):
    offset: Offset = 0
    limit: int = Field(default=20, ge=1, le=40)


class SelectProject(Input):
    project_id: Project | None = None
    request_id: Token | None = None

    @model_validator(mode='after')
    def one_selector(self):
        if bool(self.project_id) == bool(self.request_id):
            raise ValueError('Provide project_id to request a selection or request_id to check it.')
        return self


class ProjectDecision(Input):
    request_id: Token
    decision: Literal['approve', 'reject']


class ReadOutline(Input):
    chapter: Chapter | None = None
    chapter_id: Annotated[str, Field(pattern=r'^chapter_[a-f0-9]{32}$')] | None = None
    scene_id: str = Field(default='', max_length=64)
    audience: Literal['AUTHOR', 'WRITER'] = 'AUTHOR'
    context_id: Annotated[str, Field(pattern=r'^ctx_[a-f0-9]{32}$')] | None = None
    scene_offset: int = Field(default=0, ge=0, le=30)
    scene_limit: int = Field(default=6, ge=1, le=10)

    @model_validator(mode='after')
    def validate_source(self):
        if self.chapter_id and self.chapter is not None:
            raise ValueError('Use chapter or chapter_id, not both.')
        if self.context_id and self.audience != 'WRITER':
            raise ValueError('context_id applies to the Writer view.')
        if self.audience == 'WRITER' and (self.scene_offset or self.scene_limit != 6):
            raise ValueError('Writer view follows the approved context packet.')
        return self


class Observation(Fact):
    model_config = ConfigDict(extra='forbid', strict=True)
    start_utf16: Offset | None = None


class StateProposal(Input):
    target: Token
    observations: list[Observation] = Field(min_length=1, max_length=60)
    unknowns: list[Annotated[str, Field(max_length=500)]] = Field(default_factory=list, max_length=10)


class StateReceipt(Input):
    id: str = Field(pattern=r'^facts_[a-f0-9]{32}$')


class Call(Input):
    tool: str = Field(min_length=1, max_length=70)
    arguments: dict
    client: str = Field(default='', max_length=100)


TOOLS = {
    'connection_status': (
        Input, '检查本机 Novel Studio、作品授权及编辑窗口连接。',
    ),
    'read_chapter': (
        ReadChapter, '读取当前打开章节的已保存正文及状态。省略 chapter 表示当前打开的版本，'
        '使用 chapter_id 指定当前作品的章节。数字 chapter 为存储号。长章按 next_offset 和返回的 target 继续读取，保留同一修订。'
        '如作者要求续写，先完整阅读目标，再用 target 提交追加候选。',
    ),
    'read_selection': (
        Input, '读取编辑器里当前选段的已保存原文与精确位置。未保存时请作者先保存。'
        '改对白、改选段应先调用本工具，提交时原样使用返回的 target。',
    ),
    'find_story_evidence': (
        Evidence, '用精确词语在当前作品已保存前文和本章检索原文，返回章号、原句、位置和版本。'
        '分析已读取原文时，传入该原文的 target 以固定检索的章序，即使作者已经切章。'
        '可指定人物名称查已确认人物卡与匹配的已提交知识记录。待审设定、私密字段和候选不当作事实。',
    ),
    'propose_change': (
        Proposal, '把作者要求的改稿送到 Novel Studio 的 WorkBuddy 候选列表。'
        'replace 使用 read_selection 返回的 target，append 使用 read_chapter 返回的 target。'
        'replacement 只填拟采用的正文，note 简述理由。作者在原软件里决定是否保存。',
    ),
    'list_drafts': (
        ListDrafts, '分页查看当前授权作品的 WorkBuddy 改稿候选及审阅状态。候选内容不是正式正文。',
    ),
    'read_draft': (
        ReadDraft, '根据 WorkBuddy 候选回执读取原选段和候选稿，含作者已保存的候选内修改及状态。',
    ),
    'list_projects': (
        ListDrafts, '分页读取本机书架的作品名称和稳定 ID。用 select_project 请求作者打开并授权所选作品。',
    ),
    'select_project': (
        SelectProject, '用 project_id 请求作者在 Novel Studio 确认打开并授权作品。'
        '返回等待确认时，用返回的 request_id 查询同一请求，获批且编辑窗口关联后再读取作品。',
    ),
    'get_work_status': (
        Input, '对话开场、继续写作或回答进度前先调用。查看当前正在编辑的章节、最近一次 State 提交、'
        '正文与 State 待审数量、未回收伏笔。没有打开正文时可参照最新有保存稿的章节，明确说明来源。',
    ),
    'read_outline': (
        ReadOutline, '读取当前授权作品的指定章节卡、场景细纲和章前 POV 知情边界。可以读还未写正文的章节。'
        '作者审阅使用 AUTHOR，细纲属于计划。写正文使用 WRITER 和 NS 作者已确认的写作参考 context_id。'
        '用 chapter_id 跨卷定位。数字 chapter 为存储号，按 next_scene_offset 续读场景。',
    ),
    'propose_state_update': (
        StateProposal, '将本章有原文依据的状态观察送到 Novel Studio 待审。'
        'target 使用 read_chapter 返回的整章定位。正文事实用对应 category，伏笔用 clue，知情用 knowledge。'
        '为每项提供原文 quote、观察 text、认知分类 epistemic，按需提供稳定人物 ID、原文位置和不确定性。'
        '作者在 NS 中核对，送交 Memory Keeper 后再审阅 Proposed Diff 并确认 State Commit。',
    ),
    'get_state_proposal_status': (
        StateReceipt, '凭 propose_state_update 的 id 查看作者审阅、Final、Memory、Diff 验证或 State 提交进度。',
    ),
}
