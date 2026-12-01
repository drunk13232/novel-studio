# Novel Studio 外部协作

在 Windows 上打开 Novel Studio 个人启动入口，进入一部作品的正文页。点击顶栏 **外部协作 → 授权当前作品**。旧版顶栏的入口叫 **WorkBuddy**。重新打开同一作品时，应用会重新关联编辑窗口。换作品后，在新作品里明确授权。想结束访问时，点击 **撤销授权**。

## 在 Qoder 和 ZCode 中使用

在 Novel Studio 正文页打开 **外部协作 → 访问权限与连接**，下载 `novel-studio-mcp.json`。使用已有 2.25.10 桌面包时，也可以把下节示例的 `command` 和数据目录替换成本机绝对路径，再粘贴整份 JSON。

- **Qoder 桌面端**进入连接器，添加自定义 MCP，在 JSON 页粘贴配置。Qoder CLI 可从工作区根目录的 `.mcp.json` 加载配置，首次使用按客户端提示批准。参见 [Qoder 桌面连接器](https://docs.qoder.com/qoder/connectors)和 [Qoder CLI MCP 配置](https://docs.qoder.com/cli/mcp-reference)。
- **ZCode**进入 **设置 → MCP 服务器 → 新建 → JSON**，粘贴配置并选择工作区作用域。也可使用工作区的 `.zcode/config.json`，将同一个服务条目放入 `mcp.servers`。在页面信任该服务后新建对话，或在已开的任务中执行 `/reload`。参见 [ZCode MCP 配置](https://zcode.z.ai/cn/docs/mcp-services)。

保持 Novel Studio 和作品编辑页打开。先让外部客户端调用 `get_work_status` 核对作品与章节，再提交需要的改稿候选。候选会出现在同一个审阅面板。工具返回的内容由外部客户端所选的模型处理。

## 在 WorkBuddy 中使用

在 WorkBuddy 的 **专家 · 技能 · 连接器 → 连接器 → 自定义连接器 → 配置 MCP** 中，将下面的条目加到已有的 mcpServers 对象。command 填解压或安装后的 NovelStudio.exe，最后一个参数填 Novel Studio 的**个人数据目录**。安装目录、项目源代码目录和个人数据目录各有不同用途。

~~~json
{
  "mcpServers": {
    "novel-studio": {
      "type": "stdio",
      "command": "C:/Apps/NovelStudio/NovelStudio.exe",
      "args": ["--workbuddy-mcp", "--studio-data", "D:/NovelStudio Data"],
      "timeout": 30000
    }
  }
}
~~~

使用本地 WorkBuddy 对话。Novel Studio 窗口应保持打开。配置不需要 API Key，连接进程只访问本机 Novel Studio。返回给 WorkBuddy 的文本由你选用的模型处理。

## 在 DeepSeek Harness（dsh）里使用

1. 在 Novel Studio 的正文页打开 **外部协作 → 访问权限与连接 → 下载 dsh 连接配置**。
2. 保持 Novel Studio 打开，在同一个面板授权当前作品。在下载目录启动 dsh。

   ```powershell
   dsh --profile web --patch .\novel-studio-dsh.patch.yml
   ```

3. 在 dsh 输入「用 Novel Studio 工具查看当前作品和当前编辑章」。工具出现在 `mcp__novel_studio__` 命名空间。改稿提交后，在 Novel Studio 的同一个面板打开候选并审阅。

配置中的路径对应生成它的 Novel Studio 和个人数据目录。移动安装位置或更换数据目录后，重新下载配置。dsh 使用自己的模型连接处理工具取得的内容。可在 Novel Studio 的连接面板撤销作品授权。

参考 [DeepSeek Harness 的 CLI 参数](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.3/docs/cli-help.md) 与 [MCP 客户端配置](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.1-rc.3/packages/mcp/mcp-client/README.md)。

## 可以直接说

- 「用 Novel Studio 连接器读一下当前章节，说明读取的是哪个作品、哪一章、哪一个版本。告诉我有没有未保存的内容。」
- 「改一下 Novel Studio 当前选段的对白，让人物更克制，保留原意。把替换建议提交到 Novel Studio 待审。」
- 「检查选段里的潮钟与前文是否矛盾。给出原文和章号，人物知情范围按该章之前的已提交记录，证据不够就注明。」
- 「续写当前章末尾一小段，提交为续写候选。」
- 「列出这个作品的 WorkBuddy 候选，告诉我哪些待审、已采用或已拒绝。」

## 审阅与恢复

有新候选时，Novel Studio 的 WorkBuddy 按钮会显示提示。进入 **WorkBuddy → 改稿候选 → 打开审阅**，在已有差异界面选择接受或拒绝。接受后由 Novel Studio 保存。正式稿的接受操作生成手动修订副本。对可编辑稿，可在编辑器的 **历史** 里选择「作者接受局部 AI 候选」检查点，再选 **恢复为新版本**。撤销恢复也有独立检查点。

整章读取返回保存稿，并标明编辑器的未保存状态。读取选段或向当前有未保存修改的章提交候选时，先保存并重新读取。切到同一作品的另一章后，已读取的定位仍属于原章节。原章保存了新版本时，需重新读取。连接中断后可以按同一定位重试，重复请求返回原候选。重新打开应用后，已保存候选仍可审阅，旧定位需要重新读取。

长章用工具返回的 target 和 next_offset 续读。检索返回原句、章号、路径、位置和版本。草稿引用、已确认设定、已提交人物知识和候选分别标记。人物知情投影以所读章节前的已提交记录为限，章内变化以原文证据为准。

参考 WorkBuddy 官方 [MCP 配置说明](https://www.codebuddy.ai/docs/zh/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide) 与 [连接器传输类型](https://open.workbuddy.cn/docs/connector)。
