# AI 控制台 / AI Console — 2.25.5 Preview

把已有软件助手、受控 Action 与写作工具放在同一入口。没有新增模型规划引擎，也没有授予 AI 任意文件、Shell 或 SQL 权限。

## 使用

1. 在顶部点击 **AI 控制台**。进入作品后，面板会显示当前作品、章节及允许使用的资料范围。
2. 直接选择「查看作品状态」「查人物资料」「查世界设定」，或输入要求。确定的主题、字号、导航等快捷指令沿用本地 Action；一般指令使用所选模型。
3. 「校对当前章」使用已有本地校对并先显示确认；它产生报告，不改正文。「打开创作指挥台」打开既有写作工具，尚未批准资料时仍需作者检查范围。
4. 在「模型与权限」标签中选择已有 Codex 软件操作或支持工具调用的自定义模型，以及模型支持的参数。这里沿用当前登录与 Provider 配置。
5. 查看真实步骤、确认卡和结果。历史中可以重新打开已保存的报告，或把旧指令放回输入框修改；不会因此自动重跑。
6. 可随时停止当前任务或收起面板。未发送文字在当前应用会话内按作品和角色保留；已发送历史沿用原有本地持久化。未发送文字不承诺退出程序后恢复。

## 边界

- 本地快捷操作仍经过现有项目与权限校验。普通模型不具备工具能力时不会被当成已执行。
- 作者选定的模型参数传入评审任务；工具调用参数不能偷偷换模型。
- Writer 资料审批、Diff、Canon/State/Final 保护保持原流程。打开工具不等于批准资料或启动生成。
- 历史只新增保存有效报告标识，不复制整份工具数据。旧历史若没有报告指针，不能补造链接。
- AI 联网能力依赖当前登录和服务可用性。无 AI 时仍可手动写作、保存以及使用允许的本地操作。
- 本版没有新增依赖。验证状态以本次交付记录为准；浏览器交互不能替代原生输入法和 DPI 验收。

## English quick start

Open **AI Console** in the top bar, select a project, and use a task shortcut or enter an instruction. The current project/chapter and permitted context are visible. Existing model controls are under the Model & access tab. Exact local commands use the controlled Action route; other requests use the chosen provider. The console does not infer success from model prose: it presents operation receipts and approval requests.

Local proofreading requests confirmation and produces a report without rewriting the manuscript. Creative Director and revision candidates open the existing tools and retain context approval and author review. History can reopen a saved report or refill a request without rerunning it. Unsent drafts survive closing the panel within the current application session; sent history retains the existing local persistence and scope isolation.
