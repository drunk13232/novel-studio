# 作者如何实际使用 V0.1

在 Codex 打开 `novel-workspace` 作为工作目录；新技能已通过 app-server 实际 discovery 核验。当前聊天的开场 Skills 清单不会因落盘自动刷新，后续新回合/聊天在此目录获取新清单；必要时显式指定 Skill 名并读取对应 SKILL.md。

本阶段没有启动小说。下一阶段可授权：`使用 $novel-orchestrator，先做灵感与 Story Architect，只完成世界观前的设计，不写正文。` 作者提供题材、核心想法与边界后，NovelForge 入口 `web-novel-writing-skill` 读取真实阶段指令；不因一句状态查询启动采访。

## 从创建到写一章

1. `$novel-orchestrator`：Idea → Story Architect → World Bible。静态设定放 settings，已定规则写 canon-contract，秘密留作者层；不确定信息明确标待定。
2. 同入口 → Character Bible。为初始人物填 `templates/state/character.yaml`，以匹配 ID 保存到 state/characters；中央 knowledge-state 填真相和获得记录、同步角色投影。创作准备阶段可由作者授权建立初始快照；这不是从未通过 Final 的正文抽取记忆。
3. 同入口 → Master Outline → Volume Outline。按需 Screenwriting 专业建议，不另建第二控制器。
4. `$novel-chapter-pipeline`：用 outlines/chapter-template.yaml 建单章计划；Contract、Plot、Character 先审核。为 Writer 写安全 writer_view，设定时间/POV/地点，未知秘密不放禁写指令里。
5. `$novel-context-builder`：运行 context 命令组包，检查包完整且无泄密；新获知可用作者批准的单场 disclosure。缺项先补包，不让 Writer自行读作者全资料。
6. Pipeline 的 NovelForge Writer 只用包写作者授权的一章。生成带原文字节哈希的 claims sidecar，不能用计划“预期状态”充作已发生事实。
7. `$novel-contract-checker` → `$novel-continuity-checker` → `$novel-character-checker` → `$novel-plot-checker` → `$novel-style-reviewer`。检查只出报告；机器断言 + 全文语义审查分开。
8. `$novel-editor` 在 REVISE 按问题修订；语言不足才调用 Sepia refactor，整场重写须明确授权 recreate。保留事实/目标/关系/时间/揭示/POV；修订后五类最终审查重新做。
9. Pipeline 生成 Final witness，五个语义 PASS 的哈希绑定正文；有 HARD/STRONG 未解就不进入 Final。
10. `$novel-memory-keeper` 提取已发生事实并生成 proposed；`$novel-state-commit` 先核对事实抽取，再 validate-proposal，最后 commit。机械验证不能替代“抽取是否正确”的判断。
11. `$novel-status` 随时只读查看章/POV/时间地点、线索、伏笔、上次提交和待验证差异。

详细可执行命令、报告、operations 与恢复见 [workflow-v0.1.md](workflow-v0.1.md)。原上游 `/novel-*` 是 Skill 内的语义命令约定，不是新注册的系统斜杠工具；建议实际调用上述 `$novel-*` 项目入口。

## 在工作台改已提交的早章

1. 从正文面板把本章另存为修订稿，编辑并保存。在「更多写作工具」打开「章节定稿与状态闭环」，选择「预览历史修订影响」。
2. 展开受影响的章节，核对原文位置、章纲依赖和已有设定凭证。旧 Diff 的前值冲突有实际对照。正文关键词、文学关联和覆盖未知的章节仍由作者核对。
3. 为工作台给出的下一章选择原正式文本或已另存的修订稿，依次运行语义 Final、Memory 和 Diff 验证。确认每章结束故事时间及其时区。已核对的原 Diff 可随临时 State 重放，后续原文仍由作者编辑。
4. 查阅 State 差异，点击「核对并生效」和「确认整体生效」。在「成书与导出」可选择修订前或修订后的整书归档。此后如需撤回，回到本次修订的状态闭环。后续的正式 State 提交或作者文件改动会阻止直接撤回。

事务中断时，从书架作品卡片的「数据与备份」进入数据中心，核对待恢复事务，再点击「确认恢复事务」。恢复会还原当时完整的正式书稿与 State，已经完成的模型审查可继续使用。旧版记录缺少对应原文、Final、State 检查点或 Diff 时，先在数据中心把可信备份恢复为独立副本，核对章和版本后继续。包含可验证全链的备份可提供历史重放依据。

## 快速检查当前工程

```powershell
& .\scripts\novel.ps1 validate-state
& .\scripts\novel.ps1 status
& "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" .\tests\test_workflow.py
```

Python 使用已有捆绑运行时，不安装任何包。fixture 在临时目录运行，清理后不污染正式 State；fixture 的 Final 审查记录为模拟记录，只用于提交门禁测试，不能视为真实章节文学验收。

初始状态 title/POV/location/time 为空是正常的“尚未创建作品”，章号 0。validate-state 可通过，但 Context Builder 会拒绝缺角色、地点、时间或章节号的计划；请先完成作者授权的初始化。

不要修改 `.novelforge/` 或 docs/vendor 的第三方源码。需要修路由时改本地 Skills/docs。State Commit 不自动 Git 提交；作者以后明确要求版本提交时另行处理。
