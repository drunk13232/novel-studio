# AI Console interaction and visual polish — 2.25.5 Preview

## 使用 / Use

- 顶部打开「AI 控制台」后，直接输入要求。Esc 收起并返回原入口；输入法组合阶段的 Esc 保留给输入法。收起面板不会取消当前任务，停止仍使用明确的停止按钮。
- 当前任务、历史与续办、可用能力、模型与权限各自使用完整的滚动区域。方向键、Home、End 可切换标签；嵌套模型对话框先处理自己的 Esc。
- 「模型与权限」中的参数沿用原有 AIControls 和 Provider。切回任务不会清空设置。参数用于下一次请求，修改权限仍需原有保存操作。
- 宽屏且逻辑空间足够时，正文和控制台并排。小窗口或较大应用缩放时改用浮层；可展开宽视图或完全收起。布局使用逻辑方向属性支持 RTL，不修改 Windows DPI。
- 六个任务入口仍调用同一 Action Registry。结果状态、确认和报告来自真实回执。任务说明较短，原始结果保留在「执行详情」。
- 历史统一搜索指令与回复。搜索找到的较早记录可直接打开；运行中也能查看旧结果，并通过「查看当前任务」返回。旧记录不会因查看而重跑。
- 可用能力按实际注册目录筛选，可搜索用途或工具名；显示的权限等级不代替执行层校验。
- 确认卡显示目标、可撤销性和有效期。固定参数可展开核对，确认后仍只执行该操作。

Open **AI Console** in the top bar and type immediately. Escape closes the panel and restores focus without cancelling a task; composition events and nested dialogs retain their own Escape handling. Task, history, capability and model/access views each have a dedicated scroll surface. Arrow keys, Home and End switch tabs, respecting RTL direction.

Wide logical viewports place the console beside the writing area. Compact or enlarged layouts use a floating view; expand or close it as needed. The existing AIControls, Provider, task manager, Action Registry, approval system and history store remain authoritative. Looking at history never reruns it. You can open an older result while work continues, then return to the active task.

## Correctness and resource fixes

- Valid pending approval has priority over a finished or failed planner turn in the visible status.
- Creating a local action proposal completes proposal preparation; it is not an operation failure and does not mean the proposed action ran. The independent confirmation remains authoritative.
- Stopping idle speech is idempotent and does not initialize SAPI on an unopened service. Active speech retains its owner checks and worker command ordering.
- Serve the existing curated theme and offline sound directories in the production backend, using the same StaticFiles boundary as bundled frontend assets. No user-data directory is mounted.
- No new dependency, storage format, model gateway, global configuration or manuscript mutation was introduced.

## Evidence boundaries

Behavior is exercised against an isolated public demonstration workspace. The focused checks cover keyboard focus, nested dialogs, persisted model selection, real local action/approval/report flows, synthetic archived-history navigation, themes, RTL, application scaling and ordinary manuscript saving. Synthetic history and an isolated “Codex unavailable” response are test fixtures, not evidence of real model output.

A separate silent SAPI control check verifies that a foreign owner cannot stop paused audio and that idle stop is harmless. It does not constitute microphone, ASR or full spoken-dialogue acceptance. Native EXE startup and browser interaction are recorded separately in the versioned delivery report. No publication is performed by these checks.
