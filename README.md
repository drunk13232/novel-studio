# Novel Studio · 2.30.0 快速查章与分屏对照

**Alt+O 快速查章**。输入章名、卷名，或用 `3/12`、`第三卷第十二章` 指定卷和章。也可以在左侧目录直接搜索。结果包括折叠卷，清空搜索会回到原来的目录。快速查章窗口还可以筛选“已有正文”和“待写”。

**查前文时继续写**。按 ↑ ↓ 选章，按 Page Up 或 Page Down 翻页。按 **Ctrl+Enter** 在右侧只读对照，或按 **Enter** 打开章节。切章前仍会检查未保存的编辑。待写章会打开新建界面，确认前不会创建正文。

**右侧分屏**可以单独查找文字。对照当前稿时能看到未保存的修改。把主栏切到另一章后，右侧会重新读取原章已保存的内容。其他程序改过参考稿时，点击“刷新”读取磁盘上的版本。目录只查章节信息，要查正文可用 Ctrl+Shift+F。

**继续写作**会打开这本书上次保存的稿件，并回到最后一次输入的位置。写到一半翻去查资料，按 **Alt+J** 或点状态栏的「回到落笔处」。本章未保存的输入也可以跳回，跳转本身不会保存正文。普通启动仍保留原来的阅读位置。若稿件被其他程序改过，工作台会打开新内容并提示重新定位。

**Ctrl+Shift+F** 搜索已保存的正文，可限定卷或章节。结果显示全部命中数和稿件数，每页 8 处。选择「章节顺序」可以从头读到尾。点页码、输入数字后按回车即可跳页，也可以直接点首页或末页。

打开任一结果后，点「返回检索结果」旁的左右箭头逐处核对，跨章时会打开对应稿件。命中章标题时，原词会在标题栏标出。按 **Alt+←** 回到刚才的结果。前面章节的命中数量变化时，会按稿件版本和稿内序号找回这一处。

有未保存的修改时，前后跳转会暂停。保存后返回列表刷新。其他程序改过这份稿件时，旧位置会失效。查找编辑器里尚未保存的文字，可用 **Ctrl+F** 或 **Alt+G**。

按 **Ctrl+S** 后，左下角会显示保存状态。保存不再等待全书建索引。首次检索可能稍慢，之后只更新发生变化的内容。恢复副本清理失败时，仍请留意提示并检查副本。

在正文中按 **Alt+G**，或点状态栏的「段落导航」，输入段号或关键词。↑、↓ 和翻页键选择结果，Enter 跳转，Esc 取消。段号按当前正文中非空的行计算，未保存的改动也能定位。

遇到未保存的副本，先点「预览恢复副本」。如果本机和工作区有两份不同内容，可以在「对照两份副本」里查看差异。两份都需要时，请先复制另一份再确认选择。恢复到编辑器后，正文要手动保存。

遇到外部修改，依次点「查看磁盘版本」「对照编辑器」「逐处选择」。每处选一边，检查完整结果后再放入编辑器。磁盘文件在核对期间再次变化时，请重新读取。未经手动保存，核对结果不会写入磁盘正文。

前端开发可在 `web/frontend` 使用 Node.js 24 运行 `npm run check:writing` 和 `npm run build`。

## 2.26.1 写作恢复

选择“启动时打开上次作品”后，工作台优先打开当前章节，随后更新书架。长篇目录先显示章节编号和已有标题，再补齐其他草稿的标题与统计。正文工具栏的「专注写作」可以收起全局工具，按 Esc 或「退出专注」返回。

若个人设置读取失败，原文件会保留。请在书架重新读取设置，临时会话中请手动保存正文。发现恢复副本时，先预览，再选择恢复到编辑器或保留磁盘版本。恢复后请核对正文并手动保存。

## 2.25.14 正式书稿与历史修订

两卷可以分别保留自己的第 1 章。正文、场景与引用按稳定章 ID 定位。通过语义定稿、Memory、验证和作者确认的正文会进入正式书稿。早章修订可以先预览后续影响，再重放 State，并保留修订前后的书稿供 TXT 和 DOCX 导出。

两卷六章的确定性和真实 Codex 流程、Windows 隔离安装及重启已经实测。中文输入法、系统 DPI 和百万字规模仍待实测。见[使用说明](docs/authoring-guide.md)和[版本记录](CHANGELOG.md)。

## 2.25.10 Desktop Layout Preview

本地 Windows 预览版。小窗口写作时，低频操作收进工具栏菜单，参考区可移到正文下方，编辑器保留未保存的文字和撤销历史。从书架或工作台打开词间，可查写作资料、收藏文章和记录练习，关闭后返回原来的页面。

词间的内容来自引擎同级的 `novel-knowledge/index.html`，阅读记录保存在当前桌面工作区。打包版已用演示作品验证打开书架、恢复书稿、进入词间和返回正文。中文输入法、Windows 系统 DPI 和长时间写作体验仍待人工验收。见[词间使用说明](docs/writing-knowledge/README.md)和[版本记录](CHANGELOG.md)。

## 2.25.6 Workspace Freedom Preview

**本地 Preview / PARTIAL。** 本轮聚焦界面自由度：章节导航左右换位、参考区上下分栏、控制台左右停靠与浮层、可排序的常用入口，以及每部作品多套命名布局。沿用已有编辑器、受控操作和项目偏好。见 [布局与快捷入口](docs/experience-optimization/WORKSPACE-FREEDOM.md)。本轮未公开发布；原生点击、输入法与系统 DPI 不以浏览器检查代替。

## 2.25.2 Data Organization Usability Preview


**Preview / PARTIAL。** 本次更新资料整理功能与操作界面：集中保存和预览、按分类/资料逐项编辑、历史独立滚动、来源选择提示与按需 AI 设置。沿用既有确认和待审流程。见 [使用说明](docs/data-organization/README.md)。Windows 安装程序和便携包请见 [Releases](https://github.com/drunk13232/novel-studio/releases)。原生输入法、DPI 与第三方 AI 仍按实际验证边界标注。

## 2.25.1 Data Organization Quality Preview

本地质量修复版：修复未保存 JSON、对比表缺失提示、重复引用和失败重试状态；新增仅复制结构、历史搜索分页、来源筛选与可编辑补充说明。沿用既有资料格式与作者确认，不自动改正文或 Canon。见 [使用与边界](docs/data-organization/README.md)。本轮不自动公开发布。

## 2.25.0 AI Data Organization Preview

本地开发版 **Preview**：新增“世界设定 → AI 世界创作工作台 → 资料整理”。可让所选 AI 设计分类与字段，手动编辑数值表，预览后保存待审资料；对比表实时读取原字段。不会自动修改正文、Canon、State 或正式人物。使用方法、数据格式与验证边界见 [AI 资料整理](docs/data-organization/README.md)。本轮没有公开发布 2.25.0。

## 历史公开版本记录：2.24.31

当前公开更新将 2.24.29–2.24.31 合并交付为 **Preview / PARTIAL**。下载请见 [2.24.31 Preview](https://github.com/drunk13232/novel-studio/releases/tag/v2.24.31-preview)。下方各版说明保留最初本地交付时的验证边界；本次发布不代表新增远端 AI、中文输入法或 DPI 验收。

## 2.24.31

指挥台实用性 Preview：真实流程可视化、主要按钮前置、精确返工范围与上下文、明确放弃、只重试复核。报告保存不等于文学质量或正文采用。见[本轮交付边界](docs/creative-director/DELIVERY-2.24.31.md)。

## 2.24.30

可选使用现有 Codex 登录担任总导演，指定 API 的具体模型写作；生成候选后复用文学评审，按真实证据制定返工任务。作者可修改要求、确认固定范围后明确开始返工；调用与时间共享现有任务上限，不自动采用正文或 Canon。DeepSeek 官方调用待用户配置后验证；实际验收边界见[本版交付说明](docs/creative-director/DELIVERY-2.24.30.md)。

## 2.24.29

本地 Preview / PARTIAL。选区协写与文学评审提交本次固定的 AI 参数，指挥台等待两套配置就绪；本章工作直接衔接待办、修订、候选与有效证据。数据中心复用明确的缓存预览，历史重复项需要单独确认。相关本地检查已通过；远端 AI 与原生 GUI／中文输入法／DPI 不冒充本轮已验证。见 [交付证据](docs/workbench-experience/DELIVERY-2.24.29.md)。本版仅本地交付，不更新快捷方式或公开 GitHub。

## 2.24.28

本地 Preview / PARTIAL。关闭服务前先关闭任务入口，阻止迟到与排队任务在关闭后启动；单个中断/关闭失败不再跳过其他任务或服务，等待真实执行回执并完整保留错误。64 项不同的相关本地检查和两项真实回环保存/关闭检查通过；原 WinError 10054 仍未重现，未宣称修复。见 [2.24.28 说明](docs/workbench-experience/DELIVERY-2.24.28.md)。本版不自动发布或更新快捷方式。

2.24.28 后续已发布为 [Preview](https://github.com/drunk13232/novel-studio/releases/tag/v2.24.28-preview)。以下保留各历史交付当时的验证边界。

## 2.24.27

本地 Preview / PARTIAL。恢复副本清理核对实际副本版本，迟到回执只处理自己仍拥有的缓存；正文已确认保存时，副本清理超过 10 秒会结束等待并保留明确提示。被拒绝的重试继续保护先前未确认状态，工作区忙碌不冒充新的磁盘版本冲突。章节读取期间收起旧恢复操作，取消后仍可检查并恢复。26 个本轮隔离 headless 场景、15 项真实本地 API 检查和 56 条模拟传输断言通过；没有 AI 调用。见 [2.24.27 说明](docs/workbench-experience/DELIVERY-2.24.27.md)。本轮不发布、不改快捷方式。

2.24.27 后续已公开；各历史本地记录保留当时验证范围。

## 2.24.26

本地 Preview / PARTIAL。章节正文和恢复副本读取可取消，10 秒时限覆盖响应头与正文；失败时保留原有内容，不跳过恢复检查，也不重放保存。恢复工作区先确定最终目标，两项实际对照由 4 次读取降为 2 次，不据此夸称启动时间减半。39 项隔离 headless 检查通过，包括未保存文字、撤销/重做、启用仪式后的取消、保存与格式回归。见 [2.24.26 说明](docs/workbench-experience/DELIVERY-2.24.26.md)。本轮未发布或更新快捷方式。

## 2.24.25

本地 Preview / PARTIAL。保存结果不明后，作者成功重载不同磁盘版本时同步刷新真实码字进度；不补造字数或保存事件。未确认状态直接提供现有比较/重载入口，空磁盘文件可明确查看；比较读取支持关闭取消、失败重试和时限。28 个隔离 headless 场景通过。见 [2.24.25 说明](docs/workbench-experience/DELIVERY-2.24.25.md)。公开版仍为 2.24.23，未自动发布或更新快捷方式。

## 2.24.24

本地 Preview / PARTIAL。保存回执不明后的只读核对设置 10 秒时限，覆盖响应头和 JSON 响应体；超时停止此次浏览器读取，保留编辑与未确认状态，不取消或重放已提交的正文写入。18 个隔离 headless 场景通过。见 [2.24.24 说明](docs/workbench-experience/DELIVERY-2.24.24.md)。当前公开版仍为 2.24.23；本轮未自动发布或更新快捷方式。

## 历史公开版本：2.24.23 Preview

本次汇总 2.24.20～2.24.23 的选区 AI 取消、离开/退出与真实保存回执修复。安装程序、便携包与 SHA-256：[2.24.23 Release](https://github.com/drunk13232/novel-studio/releases/tag/v2.24.23-preview)。旧版保留供回退。

**Preview / PARTIAL**：47 个隔离 headless 场景验证保存、恢复及离开保护。原生桌面窗口、实体中文输入法、系统 DPI、语音、真实云端 AI 与长期使用未新增验收；退出桥替身不等于原生关窗。CI 结果以当前提交 Actions 和 Release 为准。

不明保存回执仅只读核对一次，不自动重发写入；恢复副本不替代持久备份。

## 2.24.23

本地 Preview / PARTIAL。区分正文保存和恢复副本处理；正文已确认写入时，不把清理副本失败显示成正文保存失败。回执不明时只读核对磁盘，不自动重发写入；不同或无法确认的版本保持编辑与离开保护，即使撤销回旧缓存也不会误判已保存。明确选择手动恢复副本可帮助比较，不更改自动恢复设置。见 [2.24.23 说明](docs/workbench-experience/DELIVERY-2.24.23.md)。未自动公开或接入快捷方式。

## 2.24.22

本地 Preview / PARTIAL。安全退出复用既有保存、恢复、偏好设置和桌面桥。返回写作、关闭或 Esc 会取消尚未交给桌面端的退出；迟到回执不再触发关窗接口。逐阶段显示真实状态与错误，桌面接管后明确不可撤回。桌面端退出准备防重复，备份后复查任务，关闭工作线程准备失败可重试。见 [2.24.22 说明](docs/workbench-experience/DELIVERY-2.24.22.md)。未自动公开或更新快捷方式。

## 2.24.21

本地 Preview / PARTIAL。“保存后离开”与“保留恢复副本后离开”现在具有独立的当前操作归属。点击继续编辑、关闭或 Esc 后，迟到的写入回执不能再次导航；内容、页面或操作已变化时会停止后续离开。弹窗显示实际保存状态、失败原因和明确重试，关闭恢复时说明不可用选项。见 [2.24.21 说明](docs/workbench-experience/DELIVERY-2.24.21.md)。本地版本未自动发布，公开下载以 [GitHub Releases](https://github.com/drunk13232/novel-studio/releases) 为准。

## 2.24.20

本地 Preview / PARTIAL。选区 AI 准备、队列发送及重试时重新检查原文与授权范围；助手与 Python 控制台复用已有会话和执行令牌，在真正创建任务前拒绝已取消、过期或不符的操作。已接受的子任务沿用原有归属与取消；不明回执先查历史，不自动重放。新增中文/英文状态和错误提示。见 [2.24.20 说明](docs/workbench-experience/DELIVERY-2.24.20.md)。公开下载仍以 [GitHub Releases](https://github.com/drunk13232/novel-studio/releases) 为准。

## 2.24.19

2.24.19 Preview。修复助手结果导航的异步输入保护：读取返回后重新核对当前页面、章节、较新操作和未保存修改；读取失败时停止后续候选或任务展示。明确重试清理自己的错误。沿用现有 Action 与作者确认。见 [2.24.19 说明](docs/workbench-experience/DELIVERY-2.24.19.md)。

安装程序、便携包和校验值见 [2.24.19 Releases](https://github.com/drunk13232/novel-studio/releases/tag/v2.24.19-preview)。

> **已公开 2.24.19 的验证边界与限制（后续本地修复见上文）：** 原生窗口、实体中文输入法、系统 DPI、语音与新真实模型验收仍未完成。选区 AI 的准备和取消仍存在已知迟到提交边界：助手回执超时或取消后，候选任务仍可能启动。请先检查任务记录再重试；付费模型建议暂避该选区入口，等待后续修复。采用仍须作者在既有 Diff 中确认。窗口内恢复副本不等于持久备份。

## 2.24.18

2.24.18 Preview。历史与外部候选入口统一读取归属，过时响应不覆盖新候选；等待期间的未保存输入会在载入前重新核对。提供实际读取状态、取消读取与失败后明确重试。沿用原有 Diff、版本与作者确认。见 [2.24.18 说明](docs/workbench-experience/DELIVERY-2.24.18.md)。

安装程序、便携包和校验值见 [2.24.18 Releases](https://github.com/drunk13232/novel-studio/releases/tag/v2.24.18-preview)。


## 2.24.17

本地迭代，合并至 2.24.18 Preview。修复多窗口载入后保留副本失去关闭保护的问题：可单独下载真正的本地副本，明确恢复或放弃后再继续。另一窗口已处理的候选保持只读，修订台同步保护。下载不等于项目暂存，副本仍是窗口内状态。见 [2.24.17 说明](docs/workbench-experience/DELIVERY-2.24.17.md)。

## 2.24.16

2.24.16 Preview。新候选不会继承上一轮说明或勾选；已处理历史可查看作者暂存的文字与说明。原文过期的只读历史保持所选版本，不再被另一版本暂存内容覆盖。既有原文与作者采用权限不变。安装程序与便携版见 [Releases](https://github.com/drunk13232/novel-studio/releases/tag/v2.24.16-preview)。见 [2.24.16 说明](docs/workbench-experience/DELIVERY-2.24.16.md)。

## 2.24.15

2.24.15 Preview 包含 2.24.14 的候选编辑改进，并修复关闭后迟到保存回执对新比较窗口的影响：取消的版本切换或关闭操作不会在重开后重演。作者已保存的原候选快照继续保留；正式采用与源版本保护不变。见 [2.24.15 说明](docs/workbench-experience/DELIVERY-2.24.15.md)。保持 Preview / PARTIAL，不把 headless 浏览器或 worker 检查当作原生窗口、实体输入法或真实模型验收。

## 2.24.14

本地迭代，已合并至 2.24.15 Preview。 修复候选比较中的勾选保留、独立版本恢复和持续输入：自动暂存不再打断候选与说明输入；明确暂存可记住所选版本。编辑后新增、扩大的或合并的修改需要作者重新核对。见 [2.24.14 说明](docs/workbench-experience/DELIVERY-2.24.14.md)。公开发行仍以 Releases 为准。

## 2.24.13

2.24.13 Preview 发布候选；包含 2.24.11–2.24.12 的本地可靠性修复。修复不同换行下的候选引用定位、保留到光标、局部重写与文学评分选区。作者在既有 Diff 明确采用候选时，保持原文件换行和 UTF-8 BOM，保留原始候选及接受前快照；已有混合换行来源仍受保护。见 [2.24.13 说明](docs/workbench-experience/DELIVERY-2.24.13.md)。本地检查与真实 AI、原生窗口、实体输入法及 DPI 验收分开。

## 2.24.12

本地迭代，合并至 2.24.13 Preview。AI 追加、重写、取消保留和重启恢复改变候选时，旧报告统一标为历史；缺失版本依据时明确显示无法核实。核实过的原文引用可以定位候选，正文或引用来源变化另行提示。补齐后台清理后的有效完成回执处理。见 [2.24.12 说明](docs/workbench-experience/DELIVERY-2.24.12.md)。原生桌面、实体中文输入法、DPI 与新远端 AI 验收仍未完成。

## 2.24.11

本地迭代，合并至 2.24.13 Preview。累计修复作者接管时的输入保留、任务状态刷新顺序、报告归属与读取重试；连接检查不再阻塞作者保存，探测异常后可再次检查。保留现有作者确认、项目隔离与候选流程。见 [2.24.11 说明](docs/workbench-experience/DELIVERY-2.24.11.md)。原生桌面、实体中文输入法、DPI 与新远端 AI 验收仍未完成。

## 2.24.10

本次修复现有创作指挥台的输入保留、保存回执与工作台切换：查看“我的流程”不丢失全书目标草稿；保存期间的新输入保留；离开、Diff 和 Python 交接受保护；关闭后迟到的回执不会重新弹出工作区。保留原有作者确认与候选流程。详见 [2.24.10 说明及验证边界](docs/workbench-experience/DELIVERY-2.24.10.md)。继续标记 Preview / PARTIAL；未把浏览器检查当作原生桌面、中文输入法或真实 AI 验收。

## 2.24.9

本轮强化现有创作指挥台：配套 Codex 运行时、真实正文交付与字数目标、同任务断点恢复、输入预算预检、场景接口和全书候选版本核对。所有写作仍是候选，采用由作者决定；字数不代表文学质量。本机试写使用隔离原创项目。使用与验证边界见[2.24.9 说明](docs/workbench-experience/DELIVERY-2.24.9.md)。以下 2.24.5–2.24.8 为历史本地迭代记录，其改进合并至本次 2.24.9 Preview 发布。窗口、输入法与 DPI 仍不以浏览器或 worker 检查代替原生验收。

## 2.24.8

本轮复用创作指挥台与 Writer，将单章创作、真实进度、停止、继续和 Diff 候选接入 MCP。模型阶段遵守请求超时；作者选择的候选可作为有版本与来源的续写参考，仍需检查并确认，不自动进入 Canon。助手历史保留安全的候选查看入口。真实试写在独立目录进行，正文与运行记录不进入公开包。继续标记 Preview / PARTIAL；原生桌面、实体输入法及完整文学质量未在本轮重新验收。 详见[工作流说明](docs/workbench-experience/DELIVERY-2.24.8.md)。

## 2.24.7

本地迭代，已包含在后续 Preview 发行版。本轮补齐已有待办、修订和灵感的编辑保护：保存回执迟到时保留继续输入的修改，并以回执版本为基线继续保存；等待期间撤销、关闭和离开受原门禁保护。简中/英文说明区分本次已保存提交与后续未保存编辑。见[使用说明](docs/workbench-experience/README.md)与[检查边界](docs/workbench-experience/DELIVERY-2.24.7.md)。

## 2.24.6

本地迭代，已包含在后续 Preview 发行版。本轮针对保存回执迟到的真实问题：正文保存与恢复绑定原章节作用域；提交待办、修订和灵感时保留等待期间的新输入；正常检查同一候选版本后继续自动暂存，原有人工暂停仍保留。继续沿用原保存与作者确认通道，不增加数据格式。见[使用说明](docs/workbench-experience/README.md)和[本轮检查边界](docs/workbench-experience/DELIVERY-2.24.6.md)。

## 2.24.5

本地迭代，已包含在后续 Preview 发行版。重点修复写作恢复：本章待办与修订输入在切换页签或收起工具后保留；候选读取失败可以重试，两窗口冲突可先对比再明确载入，并在当前比较窗口内恢复刚才的本地编辑。已采用/拒绝记录显示真实只读状态，拒绝后本章列表立即刷新。采用、版本校验与正文保护继续走原通道。详见[使用说明](docs/workbench-experience/README.md)和[本轮验证边界](docs/workbench-experience/DELIVERY-2.24.5.md)。

## 2.24.4

候选手工编辑和说明可按版本在项目内暂存，重启后继续；关闭比较仍保留候选，采用正文必须另行确认。正文侧栏的“本章工作”集中展示目标、待办、修订事项、候选与出处。现有 AI 控制显示计划模型、接收服务、支持的思考档位和资料范围；打开控件本身不调用模型。详见[使用说明](docs/workbench-experience/README.md)和[本轮验证边界](docs/workbench-experience/DELIVERY-2.24.4.md)。

## 2.24.3

正文工具接入现有可调侧栏，不再挤占正文上方的大块空间；创作指挥台可直接进入，资料审核后返回所选工具，但不会自动调用模型。未保存正文先走原保存通道，保存失败或等待期间的新输入不会被旧上下文覆盖。修订台区分关闭比较与拒绝建议，切换或关闭前保护尚未采用的手工编辑与修订说明。详见[工作台使用说明](docs/workbench-experience/README.md)与[本轮验证边界](docs/workbench-experience/DELIVERY-2.24.3.md)。

## 2.24.2

创作指挥台现在支持指定步骤单独执行、步骤独立模型与参数、复制步骤及独立候选尝试。Python 的真实输出可显式带回作者备注，显示候选版本过期提示，并可移除备注。所有执行继续经过现有上下文、权限、预算及 Diff 保护。详见[使用说明](docs/creative-director/README.md)和[本轮验证](docs/creative-director/DELIVERY-2.24.2.md)。


## 2.24.1

创作指挥台分为任务书、候选正文、结果与回执；规划和写作可分别保存具体模型与参数。已保存候选可以显式交给现有 Python Control 做本地只读分析，再返回同一条任务。载入脚本不会自动执行、调用 AI 或修改正文。见[控制台说明](docs/creative-director/README.md)与[验证边界](docs/creative-director/DELIVERY-2.24.1.md)。

## 2.24.0 本轮更新

既有创作指挥台与世界创作工作台新增“我的流程”：可编辑步骤、调整顺序、关闭步骤、选择具体模型与参数、限定资料范围并设置作者检查点。世界观与章节模板可保存、复制和 JSON 导入导出；运行记录保留版本、实际结果和取消后的部分候选。AI 可建议流程，但不会自动执行或采用设定与正文。详见[使用说明](docs/custom-workflows/README.md)和[验证边界](docs/custom-workflows/DELIVERY.md)。仍为 Preview；本地模拟接口通过不等于真实远端 AI 或原生桌面验收。

[![CI](https://github.com/drunk13232/novel-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/drunk13232/novel-studio/actions/workflows/ci.yml)

> 公开仓库：`drunk13232/novel-studio`。GitHub Actions 的实际状态请查看徽章与运行记录；本地验证、云端 CI、原生桌面和真实 AI 验收分别记录，不相互替代。

本地优先的个人AI小说创作工作台。手动写作不需要AI；作者掌握正文、设定和修订的最终决定权。

**当前状态：Preview / PARTIAL；本地开发预览，公开发行以 Releases 为准；完整验证边界与发行说明见 [Releases](https://github.com/drunk13232/novel-studio/releases)。许可证：Apache-2.0；Copyright 2026 drunk13232。** [English](README_EN.md)

## 功能与外部要求

|能力|实际已有范围|要求与边界|
|---|---|---|
|写作与安全修订|短篇、中篇、长篇、合集；CodeMirror 正文、Monaco Diff、多标签、分屏、自动保存与草稿保护。|本地 / Local|
|码字看板与年报|保存事件净增、删文负数、手动/AI来源分列；热力图、连续纪录、保存时段、目标和本地分享图。|本地；不是写作时长 / Local; not writing time|
|专注与开写仪式|可选番茄钟、打字机滚动、离线音效、开写清单、日目标和日记；久坐护眼提醒默认关闭。|本地；非阻断 / Local; non-blocking|
|跨章节查找替换|文本/大小写/全字/有超时的正则；逐条预览、专名提醒、显式确认、版本保护与批次回退。|本地；作者确认 / Local; author approval|
|人物、世界观与规则|人物、地点、势力、规则卡、百科、模板、来源引用和经过授权的 Writer 摘要。|本地；AI设计可选 / Local; optional AI design|
|时间线、关系与剧情矩阵|既有实体/事件关联、人物线和剧情线；计划与已提交事实明确分开。|本地 / Local|
|伏笔看板|计划、已埋设、部分/已回收、出处和逾期提醒；标记不改正文和 Canon。|本地 / Local|
|情绪/张力曲线|全书、人物和剧情线叠加，真实引文、作者修正、未知覆盖与低张力区段提示。|本地粗略信号；非文学评分 / Rough local signals; not literary scores|
|文学内核、评审与评分|文风/思想/伏笔/逻辑工作台，选区到全书的分阶段证据评分、历史对照和修订待办。|AI评价需所选模型 / AI evaluation needs a selected model|
|虚拟读者画像|项目内画像、多画像对照、冻结范围/预算、可验证引文和独立历史；无依据结果隐藏。|需要AI；模拟而非真实读者 / AI required; simulated, not real readers|
|文献与文风资料|本地导入、PDF/文档阅读、引用、书签、参考分屏和来源追溯。|作者自备合法资料 / Author-provided lawful sources|
|世界地图|本地底图或空白画布、地点标记、区域/路线、多地图、Bible绑定和备份。|不内置第三方地图 / No third-party maps bundled|
|世界逻辑实验室|Z3、NetworkX、SymPy/Pint、OR-Tools；冻结验收、反事实、来源和可导出报告。|基础求解本地；非社会预测 / Basic solving local; not social forecasting|
|AI协写与创作指挥台|上下文预览、具体模型与支持的参数、候选协写、Codex规划和所选Provider执行。|按需；不自动收费回退 / On demand; no automatic paid fallback|
|Codex与受控软件助手|复用登录、官方SDK、stdio MCP、Action Registry、执行回执和独立人工确认。|需外部安装/登录Codex；不是任意系统控制 / External authenticated Codex; not arbitrary system control|
|自定义API与本地模型|Chat Completions / Responses、流式、任务模型路由、系统密钥存储及用量记录。|需API或已运行本地服务 / Configured API or running local service|
|角色工作台与人物化界面|独立角色会话与既有受控助手；动态模型、运行时和声音按本机配置可用。|不分发私人角色模型、配音或Cubism Core / No private models, voices or Cubism Core distributed|
|章节平行版本|章节级草稿分支、Diff、显式正史切换、留痕与保护；默认统计和导出只认正史。|Final/提交保护仍生效 / Final/committed protection retained|
|印刷预览与成书|使用同一PDF排版结果预览/导出；开本、页码、字体和章节导航。|需本机Edge/Chrome及字体；部分格式需Pandoc / Local browser/fonts; some formats need Pandoc|
|朗读与音频导出|Windows SAPI本地声音、按章WAV、进度、取消和已完成章节续导。|需本机声音包；不保证音质 / Installed voices; quality varies|
|图片与外部视觉工具|素材、封面、ComfyUI工作流及可选可信Blender模板入口。|生成需自备外部服务/模型/软件 / Generation needs external services/models/software|
|插件、主题与语言|本地插件入口、既有主题及26种离线界面语言；新增高级界面主要简中/英文。|翻译/RTL和扩展能力仍为Preview / Translation/RTL and integrations remain Preview|
|备份与恢复|Manifest、哈希、SQLite索引、恢复为新项目；不把API密钥写入备份。|本地；换机重新填密钥 / Local; re-enter secrets on another machine|

## 使用与开发

Windows用户完整解压发行包，保留 `_internal` 与 EXE 同级；在首次引导选择独立数据目录或原创演示项目。不要把安装目录当成作品的唯一保存位置。AI不可用时仍可手动写作。

- [安装](INSTALL.md) · [独立开发与测试](docs/DEVELOPMENT.md) · [Windows构建](docs/WINDOWS-BUILD.md)
- [AI使用与权限](docs/AI.md) · [源码AI开发说明](desktop/developer-guide/AI-DEVELOPMENT.md)
- [更新记录](CHANGELOG.md) · [第三方声明](THIRD_PARTY_NOTICES.md)

实际版本由 `desktop/version.json` 与 `web/frontend/package.json` 共同记录。源码不包含开发依赖目录、真实作品、凭据或父仓库历史。外部Codex/Skills、ComfyUI、Pandoc、WebView2安装程序不在源码包中。部分功能需要用户自行配置；普通文本API不获得Codex文件权限。

## 验证边界与已知限制

历史2.22.2的局部验证（不代表当前版本已重新验收）：28项A/B后端隔离检查、3项共享评审回归、55项React组件断言；真实Data Center备份恢复和500章三线无界面图表检查通过。组件/推理夹具与真实服务结果分开标记。EXE命令行检查通过不等于原生窗口通过。

- 本次公开候选的独立安装、完整后端测试、构建与桌面验证，以[当前安装验证报告](docs/oss/INSTALL-VERIFICATION.md)为准；旧版记录不作为当前通过证据。
- 真实远端AI质量、所有服务商参数、物理中文输入法、Windows系统DPI组合与长期负载仍未全面验收。
- 情绪曲线是粗略局部信号；虚拟读者是模型模拟；引用匹配不证明文学判断正确。部分模型可能因未给证据而无可展示结论。
- 500章服务样本首次分析15.152秒、缓存分析6.884秒、缓存视图3.023秒；并非完整EXE速度、全书语义理解或同条件优化比例。
- 动态芳乃/蕾姆模型、Cubism运行时和私人声音不在公开包中；不宣称公开版已完成真实角色资产交付。
- PDF依赖本机浏览器/字体；音频依赖Windows声音包。特定样本通过不能覆盖所有PDF、排版问题或声音。
- 26种界面语言仍需母语审校，高级功能可能回退；作品不会被自动翻译。

## 展示、隐私与贡献

[截图来源及范围](docs/oss/SCREENSHOTS.md)。示例仅使用原创演示项目，截图是历史展示，不代表当前全部功能实测。

[贡献指南](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [当前发布审计](docs/oss/PREPUBLICATION.md)。不要向Issue/PR上传私人小说、API Key、登录配置或未脱敏日志。没有虚构用户量、下载量或社区影响。

## 许可

[Apache-2.0](LICENSE) · Copyright 2026 drunk13232。参见 [NOTICE](NOTICE)、[COPYRIGHT](COPYRIGHT) 和[第三方声明](THIRD_PARTY_NOTICES.md)。第三方组件保留各自许可；软件许可不会自动覆盖作者的小说、文献、图片或私人角色模型。
